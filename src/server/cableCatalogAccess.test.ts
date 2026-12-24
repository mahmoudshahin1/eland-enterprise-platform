import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { JWT_AUDIENCE, JWT_ISSUER, JWT_SECRET, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { cableVisibleTo } from '../domain/cableVisibility';
import type { TechnicalOfficeVisibility } from '../domain/orgStructure';
import { DomainError, issue } from '../platform/errors/domainError';
import { customerCompanyGateDenial, type CustomerScope } from './customerScope';
import { customerCatalogScopeFor } from './customerCatalogScope';
import { cableSearchWhere, type CableSearchQuery } from './masterDataRepository';
import { cableAuthorityRouter, technicalOfficeRouter } from './cableAuthorityRoutes';
import {
  approvedCustomCablesAccess,
  approvedCustomCablesWhere,
  createApprovedCustomCablesHandler,
} from './approvedCustomCablesRoute';
import { createCableSearchHandler, customerCableSearchScope, customerCatalogPermissionDenial } from './cableSearchRoute';

/**
 * Q2: sign-in and permission checks on the approved custom cables list, and the customer catalog visibility rules
 * on the legacy cable search. Pure: the routes run with mocked data access (no database).
 */

/** A staff actor as the server hydrates it: the role catalog's permission codes and the legacy flags derived from them. */
function hydrated(id: string, role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def, `${role} is in the role catalog`);
  const codes = def.permissionFilter
    ? PERMISSION_CATALOG.filter((p) => def.permissionFilter!(p)).map((p) => `${p.module}:${p.resource}:${p.action}`)
    : PERMISSION_CATALOG.map((p) => `${p.module}:${p.resource}:${p.action}`);
  return {
    id,
    email: `${id}@test.local`,
    name: id,
    userType: 'internal',
    customerScopeStatus: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

const customerOne: RequestActor = { id: 'u-c1', email: 'c1@test.local', userType: 'customer', customerScopeStatus: 'resolved', customerId: 'm-1', customerCode: 'C-1', customerMasterIds: ['m-1'], customerScopeKeys: ['u-c1', 'c1@test.local', 'm-1', 'C-1'] };
const customerTen: RequestActor = { id: 'u-c10', email: 'c10@test.local', userType: 'customer', customerScopeStatus: 'resolved', customerId: 'm-10', customerCode: 'C-10', customerMasterIds: ['m-10'], customerScopeKeys: ['u-c10', 'c10@test.local', 'm-10', 'C-10'] };
const ambiguous: RequestActor = { id: 'u-multi', email: 'multi@test.local', userType: 'customer', customerScopeStatus: 'ambiguous', customerMasterIds: [], customerScopeKeys: [] };
const unassigned: RequestActor = { id: 'u-none', email: 'none@test.local', userType: 'customer', customerScopeStatus: 'none', customerMasterIds: [], customerScopeKeys: [] };
const noCompanyId: RequestActor = { id: 'u-bare', email: 'bare@test.local', userType: 'customer' };
/** A user of company C-1 whose portal permissions do not include CUSTOMER_PORTAL:CATALOG:VIEW. */
const customerNoCatalog: RequestActor = { id: 'u-c1-nocat', email: 'c1-nocat@test.local', userType: 'customer', customerScopeStatus: 'resolved', customerId: 'm-1', customerCode: 'C-1', customerMasterIds: ['m-1'], customerScopeKeys: ['u-c1-nocat', 'c1-nocat@test.local', 'm-1', 'C-1'] };

const actors: Record<string, RequestActor> = {
  customerOne,
  customerTen,
  ambiguous,
  unassigned,
  noCompanyId,
  customerNoCatalog,
  toEngineer: hydrated('u-eng', 'TECHNICAL_OFFICE_ENGINEER'),
  toManager: hydrated('u-tom', 'TECHNICAL_OFFICE_MANAGER'),
  admin: hydrated('u-admin', 'SYSTEM_ADMINISTRATOR'),
  salesManager: hydrated('u-sm', 'SALES_MANAGER'),
  salesRep: hydrated('u-sr', 'SALES_REPRESENTATIVE'),
  costing: hydrated('u-cost', 'COSTING_USER'),
  finance: hydrated('u-fin', 'FINANCE_USER'),
  // A token whose role is Sales and that carries no permission codes or flags (not hydrated).
  bareSales: { id: 'u-bare-sales', email: 'bare-sales@test.local', userType: 'internal', role: 'SALES_MANAGER', roles: ['SALES_MANAGER'] },
};

const resolveActor = async (authorization: string | undefined) => actors[String(authorization || '').replace('Bearer ', '')] ?? {};

/** Mock of assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:CATALOG:VIEW'): staff pass, customers need the code. */
const withoutCatalogView = new Set(['u-c1-nocat']);
const permissionChecks: string[] = [];
const assertCatalogPermission = async (actor: RequestActor) => {
  permissionChecks.push(actor.id || '');
  if (actor.userType !== 'customer') return;
  if (withoutCatalogView.has(actor.id || '')) throw issue('FORBIDDEN', 'Customer portal permission required: CUSTOMER_PORTAL:CATALOG:VIEW');
};

function sendError(res: express.Response, err: unknown) {
  if (err instanceof DomainError) {
    const forbidden = err.code === 'UNAUTHORIZED' || (err.code === 'FORBIDDEN' && Boolean(err.details?.customerScopeStatus));
    return res.status(forbidden ? 403 : 400).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: 'failed', code: 'VALIDATION_FAILED' });
}

async function listen(app: express.Express): Promise<{ server: Server; base: string }> {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const visibilityOf = (actor: RequestActor): TechnicalOfficeVisibility => {
  const roles = actor.roles || [];
  if (roles.includes('SYSTEM_ADMINISTRATOR') || roles.includes('TECHNICAL_OFFICE_MANAGER')) return { kind: 'unrestricted' };
  return { kind: 'own', userId: actor.id || '' };
};

describe('approved custom cables: who may read the list (pure decision)', () => {
  it('Technical Office engineer, manager and administrator may read it', () => {
    for (const name of ['toEngineer', 'toManager', 'admin']) {
      assert.deepEqual(approvedCustomCablesAccess(actors[name]), { kind: 'staff' }, name);
    }
  });

  it('staff without Technical Office rights are refused (Sales, Costing, Finance, and a bare Sales token)', () => {
    for (const name of ['salesManager', 'salesRep', 'costing', 'finance', 'bareSales']) {
      assert.throws(
        () => approvedCustomCablesAccess(actors[name]),
        (e: unknown) => e instanceof DomainError && e.code === 'UNAUTHORIZED',
        name
      );
    }
  });

  it('a customer reads its own company only, and a customer without a company id is refused', () => {
    assert.deepEqual(approvedCustomCablesAccess(customerOne), { kind: 'customer', customerId: 'm-1' });
    assert.throws(
      () => approvedCustomCablesAccess(noCompanyId),
      (e: unknown) => e instanceof DomainError && e.code === 'FORBIDDEN' && e.details?.customerScopeStatus === 'none'
    );
  });

  it('the filter: a customer never takes ?customerId; staff keep their Technical Office scope and may narrow it', () => {
    assert.deepEqual(approvedCustomCablesWhere({ kind: 'customer', customerId: 'm-1' }, { customerId: 'm-10' }, null), { customerId: 'm-1' });
    assert.deepEqual(approvedCustomCablesWhere({ kind: 'staff' }, {}, { kind: 'own', userId: 'u-eng' }), {
      technicalOfficeRequest: { assignedToUserId: 'u-eng' },
    });
    assert.deepEqual(approvedCustomCablesWhere({ kind: 'staff' }, { customerId: 'm-10' }, { kind: 'unrestricted' }), {
      customerId: 'm-10',
      technicalOfficeRequest: {},
    });
    assert.deepEqual(approvedCustomCablesWhere({ kind: 'staff' }, { customerId: ['m-1', 'm-10'] }, { kind: 'unrestricted' }), {
      technicalOfficeRequest: {},
    }, 'a repeated customerId is not a filter value');
    assert.throws(() => approvedCustomCablesWhere({ kind: 'staff' }, {}, null), (e: unknown) => e instanceof DomainError);
  });
});

describe('GET /approved-custom-cables (handler, mocked data access)', () => {
  const calls: Array<Record<string, any>> = [];
  let prismaAvailable = true;
  const prismaMock = {
    approvedCustomCable: {
      findMany: async (args: Record<string, any>) => {
        calls.push(args);
        return [{ id: 'acc-1', customerId: args.where.customerId ?? 'm-1' }];
      },
    },
  };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.get(
      '/api/technical-office/approved-custom-cables',
      createApprovedCustomCablesHandler({
        resolveActor,
        assertCatalogPermission,
        companyGateDenial: customerCompanyGateDenial,
        resolveVisibility: async (actor) => visibilityOf(actor),
        getPrisma: () => (prismaAvailable ? (prismaMock as never) : null),
        sendError,
      })
    );
    ({ server, base } = await listen(app));
  });

  after(() => {
    server.close();
  });

  const get = (path: string, token?: string) =>
    fetch(`${base}/api/technical-office/approved-custom-cables${path}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});

  it('anonymous: 401 and nothing is read', async () => {
    calls.length = 0;
    for (const path of ['', '?customerId=m-10']) {
      const res = await get(path);
      assert.equal(res.status, 401);
      const body = (await res.json()) as { code: string; cables?: unknown };
      assert.equal(body.code, 'UNAUTHORIZED');
      assert.equal(body.cables, undefined);
    }
    const unknownToken = await get('', 'not-a-user');
    assert.equal(unknownToken.status, 401);
    assert.equal(calls.length, 0);
  });

  it('staff without Technical Office rights: 403 and nothing is read, also with ?customerId=', async () => {
    calls.length = 0;
    for (const name of ['salesManager', 'salesRep', 'costing', 'finance', 'bareSales']) {
      for (const path of ['', '?customerId=m-10']) {
        const res = await get(path, name);
        assert.equal(res.status, 403, `${name} ${path}`);
        const body = (await res.json()) as { cables?: unknown };
        assert.equal(body.cables, undefined);
      }
    }
    assert.equal(calls.length, 0);
  });

  it('staff without Technical Office rights are refused even when no database is configured', async () => {
    prismaAvailable = false;
    try {
      assert.equal((await get('', 'salesManager')).status, 403);
      assert.equal((await get('', 'anonymous-token')).status, 401);
      const allowed = await get('', 'toEngineer');
      assert.equal(allowed.status, 200);
      assert.deepEqual(await allowed.json(), { cables: [] });
    } finally {
      prismaAvailable = true;
    }
  });

  it('a Technical Office engineer reads its own work only; ?customerId= narrows it', async () => {
    calls.length = 0;
    const res = await get('', 'toEngineer');
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { cables: unknown[] }).cables.length, 1);
    assert.deepEqual(calls[0].where, { technicalOfficeRequest: { assignedToUserId: 'u-eng' } });
    await get('?customerId=m-10', 'toEngineer');
    assert.deepEqual(calls[1].where, { customerId: 'm-10', technicalOfficeRequest: { assignedToUserId: 'u-eng' } });
  });

  it('the Technical Office manager and the administrator read every company and may filter one', async () => {
    calls.length = 0;
    for (const name of ['toManager', 'admin']) {
      assert.equal((await get('?customerId=m-10', name)).status, 200, name);
    }
    for (const call of calls) assert.deepEqual(call.where, { customerId: 'm-10', technicalOfficeRequest: {} });
  });

  it('a customer gets its own company only; ?customerId= of another company is ignored', async () => {
    calls.length = 0;
    for (const path of ['', '?customerId=m-10']) {
      const res = await get(path, 'customerOne');
      assert.equal(res.status, 200, path);
    }
    assert.equal(calls.length, 2);
    for (const call of calls) assert.deepEqual(call.where, { customerId: 'm-1' });
  });

  it('a customer is checked for CUSTOMER_PORTAL:CATALOG:VIEW; staff are not', async () => {
    permissionChecks.length = 0;
    assert.equal((await get('', 'customerOne')).status, 200);
    assert.equal((await get('', 'toEngineer')).status, 200);
    assert.deepEqual(permissionChecks, ['u-c1']);
  });

  it('a customer without CUSTOMER_PORTAL:CATALOG:VIEW: 403 FORBIDDEN and nothing is read', async () => {
    calls.length = 0;
    for (const path of ['', '?customerId=m-1', '?customerId=m-10']) {
      const res = await get(path, 'customerNoCatalog');
      assert.equal(res.status, 403, path);
      const body = (await res.json()) as { code: string; cables?: unknown };
      assert.equal(body.code, 'FORBIDDEN');
      assert.equal(body.cables, undefined);
    }
    assert.equal(calls.length, 0);
  });

  it('a customer with no, several or no established company gets 403 and nothing is read', async () => {
    calls.length = 0;
    for (const name of ['ambiguous', 'unassigned', 'noCompanyId']) {
      const res = await get('?customerId=m-10', name);
      assert.equal(res.status, 403, name);
      assert.equal(((await res.json()) as { code: string }).code, 'FORBIDDEN');
    }
    assert.equal(calls.length, 0);
  });
});

describe('GET /api/cables/search (handler, customer catalog visibility)', () => {
  /** Cable Master rows: GLOBAL cables and the CUSTOMER_ONLY cables of companies C-1 (m-1) and C-10 (m-10). */
  const rows = [
    { materialNumber: 'G-1', customerCode: 'C-1-GLOBAL', visibilityScope: 'GLOBAL', ownerCustomerId: null, assignedTo: ['m-1'] },
    { materialNumber: 'G-3', customerCode: 'C-1-UNASSIGNED', visibilityScope: 'GLOBAL', ownerCustomerId: null, assignedTo: [] },
    { materialNumber: 'G-2', customerCode: 'STD-0001', visibilityScope: 'GLOBAL', ownerCustomerId: null, assignedTo: [] },
    { materialNumber: 'O-1', customerCode: 'C-1', visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'm-1', assignedTo: ['m-1'] },
    { materialNumber: 'O-10', customerCode: 'C-10', visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'm-10', assignedTo: ['m-10'] },
  ];
  /** In-memory search with the route's query semantics: code text contains (case-insensitive), visibility, policy. */
  const search = (query: CableSearchQuery) => {
    const code = query.customerCode?.trim().toLowerCase();
    const ids = query.customerMasterIds ?? null;
    return rows.filter(
      (row) =>
        (!code || row.customerCode.toLowerCase().includes(code)) &&
        cableVisibleTo(row, ids) &&
        (!query.assignedOnlyCustomerIds?.length || row.assignedTo.some((id) => query.assignedOnlyCustomerIds!.includes(id)))
    );
  };
  const queries: CableSearchQuery[] = [];
  const policies: Record<string, string> = { 'm-1': 'OPEN', 'm-10': 'OPEN' };
  const scopes: Record<string, CustomerScope> = {
    'u-c1': { matchKeys: ['u-c1', 'm-1', 'C-1'], masterIds: ['m-1'], primaryCode: 'C-1', primaryMasterId: 'm-1' },
    'u-c10': { matchKeys: ['u-c10', 'm-10', 'C-10'], masterIds: ['m-10'], primaryCode: 'C-10', primaryMasterId: 'm-10' },
    'u-bare': { matchKeys: ['u-bare', 'bare@test.local'], masterIds: [], primaryCode: undefined },
    // The customer without CUSTOMER_PORTAL:CATALOG:VIEW has a resolved company, so only the permission check refuses it.
    'u-c1-nocat': { matchKeys: ['u-c1-nocat', 'm-1', 'C-1'], masterIds: ['m-1'], primaryCode: 'C-1', primaryMasterId: 'm-1' },
  };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.get(
      '/api/cables/search',
      createCableSearchHandler({
        resolveActor,
        assertCatalogPermission,
        resolveCustomerScope: async (actor) => scopes[actor.id || ''] ?? { matchKeys: [], masterIds: [] },
        catalogScopeFor: (ids) => customerCatalogScopeFor(ids, async (customerIds) => customerIds.map((id) => ({ catalogPolicy: policies[id] ?? 'OPEN' }))),
        searchCables: async (query) => {
          queries.push(query);
          const cables = search(query);
          return { total: cables.length, page: 1, pageSize: 25, cables };
        },
        sendError,
      })
    );
    ({ server, base } = await listen(app));
  });

  after(() => {
    server.close();
  });

  const get = async (path: string, token?: string) => {
    const res = await fetch(`${base}/api/cables/search${path}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    const body = (await res.json()) as { cables?: Array<{ materialNumber: string }>; customerScopeApplied?: string | null; code?: string; error?: string };
    return { status: res.status, body, materials: (body.cables || []).map((c) => c.materialNumber).sort() };
  };

  it('anonymous: 401 and nothing is searched', async () => {
    queries.length = 0;
    const res = await get('?customerCode=C-10');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'UNAUTHORIZED');
    assert.equal(queries.length, 0);
  });

  it('customer C-1 never sees the CUSTOMER_ONLY cable of C-10, although "C-10" contains "C-1"', async () => {
    const res = await get('', 'customerOne');
    assert.equal(res.status, 200);
    assert.deepEqual(res.materials, ['G-1', 'G-3', 'O-1'], 'its own cable and the GLOBAL cables whose code matches');
    assert.equal(res.body.customerScopeApplied, 'C-1');
    const query = queries.at(-1)!;
    assert.deepEqual(query.customerMasterIds, ['m-1']);
    assert.equal(query.excludeTestCables, true);
  });

  it('a customer cannot widen the search with ?customerCode= of another company', async () => {
    for (const path of ['?customerCode=C-10', '?customerCode=C', '?customerCode=']) {
      const res = await get(path, 'customerOne');
      assert.equal(res.status, 200, path);
      assert.equal(res.materials.includes('O-10'), false, path);
      assert.equal(queries.at(-1)!.customerCode, 'C-1', `${path}: the code is the signed-in company's`);
    }
    const free = await get('?q=C-10', 'customerOne');
    assert.equal(free.materials.includes('O-10'), false, 'a free-text match is still held to visibility');
  });

  it('customer C-10 sees its own cable and the GLOBAL cables its code matches, never C-1\'s', async () => {
    const res = await get('?customerCode=C-1', 'customerTen');
    assert.equal(res.status, 200);
    assert.deepEqual(res.materials, ['O-10']);
    assert.deepEqual(queries.at(-1)!.customerMasterIds, ['m-10']);
  });

  it('the real where-builder carries the visibility rule for the customer query', () => {
    const where = cableSearchWhere(queries.at(-1)!) as { AND: Array<Record<string, unknown>> };
    assert.ok(
      where.AND.some((clause) => JSON.stringify(clause) === JSON.stringify({
        OR: [{ visibilityScope: 'GLOBAL' }, { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: { in: ['m-10'] } }],
      })),
      'GLOBAL + own CUSTOMER_ONLY by company id'
    );
  });

  it('ASSIGNED_ONLY catalog policy: only assigned cables, as in the v2 catalog search', async () => {
    policies['m-1'] = 'ASSIGNED_ONLY';
    try {
      const res = await get('', 'customerOne');
      assert.equal(res.status, 200);
      assert.deepEqual(queries.at(-1)!.assignedOnlyCustomerIds, ['m-1']);
      assert.deepEqual(res.materials, ['G-1', 'O-1'], 'the unassigned GLOBAL cable G-3 is hidden');
      const where = cableSearchWhere(queries.at(-1)!) as { AND: Array<Record<string, unknown>> };
      assert.ok(where.AND.some((clause) => 'customerAssignments' in clause), 'assignment filter in the real where-builder');
    } finally {
      policies['m-1'] = 'OPEN';
    }
    await get('', 'customerOne');
    assert.equal(queries.at(-1)!.assignedOnlyCustomerIds, null, 'OPEN policy: no assignment filter');
  });

  it('a customer is checked for CUSTOMER_PORTAL:CATALOG:VIEW before its scope is resolved; staff are not', async () => {
    permissionChecks.length = 0;
    assert.equal((await get('', 'customerOne')).status, 200);
    assert.equal((await get('', 'salesManager')).status, 200);
    assert.deepEqual(permissionChecks, ['u-c1']);
  });

  it('a customer without CUSTOMER_PORTAL:CATALOG:VIEW: 403 FORBIDDEN and nothing is searched', async () => {
    queries.length = 0;
    for (const path of ['', '?customerCode=C-1', '?q=G']) {
      const res = await get(path, 'customerNoCatalog');
      assert.equal(res.status, 403, path);
      assert.equal(res.body.code, 'FORBIDDEN', path);
      assert.equal(res.body.cables, undefined, path);
      assert.match(res.body.error ?? '', /CUSTOMER_PORTAL:CATALOG:VIEW/, path);
    }
    assert.equal(queries.length, 0);
  });

  it('a customer with no, several or no established company gets 403 and nothing is searched', async () => {
    queries.length = 0;
    for (const name of ['ambiguous', 'unassigned', 'noCompanyId']) {
      const res = await get('?customerCode=C-10', name);
      assert.equal(res.status, 403, name);
      assert.equal(res.body.code, 'FORBIDDEN', name);
    }
    assert.equal(queries.length, 0);
  });

  it('staff are unchanged: whole Cable Master, ?customerCode= text match, no visibility restriction', async () => {
    const res = await get('?customerCode=C-1', 'salesManager');
    assert.equal(res.status, 200);
    assert.deepEqual(res.materials, ['G-1', 'G-3', 'O-1', 'O-10']);
    const query = queries.at(-1)!;
    assert.equal(query.customerMasterIds, null);
    assert.equal(query.assignedOnlyCustomerIds, null);
    assert.equal(query.excludeTestCables, false);
    assert.equal(res.body.customerScopeApplied, null);
    const clauses = (cableSearchWhere(query) as { AND: unknown[] }).AND;
    assert.equal(clauses.some((c) => JSON.stringify(c).includes('visibilityScope')), false);
  });
});

describe('customerCableSearchScope (fails closed)', () => {
  const deps = (scope: CustomerScope) => ({
    resolveCustomerScope: async () => scope,
    catalogScopeFor: (ids: string[]) => customerCatalogScopeFor(ids, async () => []),
  });
  const forbidden = (reason: string) => (e: unknown) =>
    e instanceof DomainError && e.code === 'FORBIDDEN' && e.details?.customerScopeStatus === reason;

  it('two company ids are ambiguous; no company id or no code is none', async () => {
    await assert.rejects(customerCableSearchScope(customerOne, deps({ matchKeys: ['x'], masterIds: ['m-1', 'm-10'], primaryCode: 'C-1' })), forbidden('ambiguous'));
    await assert.rejects(customerCableSearchScope(customerOne, deps({ matchKeys: ['x'], masterIds: [], primaryCode: 'C-1' })), forbidden('none'));
    await assert.rejects(customerCableSearchScope(customerOne, deps({ matchKeys: ['x'], masterIds: ['m-1'], primaryCode: ' ' })), forbidden('none'));
  });

  it('one company: its id and code', async () => {
    assert.deepEqual(await customerCableSearchScope(customerOne, deps({ matchKeys: ['x'], masterIds: ['m-1', 'm-1'], primaryCode: 'C-1' })), {
      customerCode: 'C-1',
      customerMasterIds: ['m-1'],
      assignedOnlyCustomerIds: null,
    });
  });
});

describe('customerCatalogPermissionDenial', () => {
  it('returns the FORBIDDEN refusal, null when allowed, and rethrows any other error', async () => {
    const refusal = await customerCatalogPermissionDenial(assertCatalogPermission, customerNoCatalog);
    assert.ok(refusal instanceof DomainError && refusal.code === 'FORBIDDEN');
    assert.equal(await customerCatalogPermissionDenial(assertCatalogPermission, customerOne), null);
    await assert.rejects(
      customerCatalogPermissionDenial(async () => {
        throw new Error('database down');
      }, customerOne),
      /database down/
    );
  });
});

describe('customerCatalogScopeFor (catalog policy)', () => {
  const lookupOf = (policies: Record<string, string | null>) => {
    const asked: string[][] = [];
    const lookup = async (ids: string[]) => {
      asked.push(ids);
      return ids.filter((id) => id in policies).map((id) => ({ catalogPolicy: policies[id] }));
    };
    return { lookup, asked };
  };

  it('every ACTIVE company ASSIGNED_ONLY: the assignment filter applies', async () => {
    const { lookup } = lookupOf({ 'm-1': 'ASSIGNED_ONLY', 'm-10': 'ASSIGNED_ONLY' });
    assert.deepEqual(await customerCatalogScopeFor(['m-1', 'm-10'], lookup), { customerMasterIds: ['m-1', 'm-10'], assignedOnlyCustomerIds: ['m-1', 'm-10'] });
  });

  it('mixed policies (one OPEN, one ASSIGNED_ONLY): no assignment filter', async () => {
    const { lookup } = lookupOf({ 'm-1': 'OPEN', 'm-10': 'ASSIGNED_ONLY' });
    assert.deepEqual(await customerCatalogScopeFor(['m-1', 'm-10'], lookup), { customerMasterIds: ['m-1', 'm-10'], assignedOnlyCustomerIds: null });
    const nullPolicy = lookupOf({ 'm-1': null, 'm-10': 'ASSIGNED_ONLY' });
    assert.equal((await customerCatalogScopeFor(['m-1', 'm-10'], nullPolicy.lookup)).assignedOnlyCustomerIds, null, 'a company with no policy counts as open');
  });

  it('no ACTIVE company (the lookup returns nothing): no assignment filter, visibility by company id still applies', async () => {
    const { lookup, asked } = lookupOf({});
    assert.deepEqual(await customerCatalogScopeFor(['m-1'], lookup), { customerMasterIds: ['m-1'], assignedOnlyCustomerIds: null });
    assert.deepEqual(asked, [['m-1']]);
  });

  it('no company ids: GLOBAL only, the lookup is not called', async () => {
    const { lookup, asked } = lookupOf({ 'm-1': 'ASSIGNED_ONLY' });
    assert.deepEqual(await customerCatalogScopeFor([], lookup), { customerMasterIds: [], assignedOnlyCustomerIds: null });
    assert.equal(asked.length, 0);
  });
});

describe('real routers wired (signed tokens, no database)', { skip: Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED) && 'runs without a database only' }, () => {
  const token = (claims: Record<string, unknown>) => jwt.sign(claims, JWT_SECRET, { expiresIn: '5m', issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
  const tokens = {
    sales: token({ sub: 'u-sales', email: 'sales@test.local', userType: 'internal', role: 'SALES_MANAGER', roles: ['SALES_MANAGER'] }),
    engineer: token({ sub: 'u-eng', email: 'eng@test.local', userType: 'internal', role: 'TECHNICAL_OFFICE_ENGINEER' }),
    twoClaims: token({ sub: 'u-two', email: 'two@test.local', userType: 'customer', customerId: 'm-1', customerMasterIds: ['m-1', 'm-10'] }),
    oneCompany: token({ sub: 'u-one', email: 'one@test.local', userType: 'customer', customerId: 'm-1', customerCode: 'C-1', customerMasterIds: ['m-1'] }),
  };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use('/api/cables', cableAuthorityRouter);
    app.use('/api/technical-office', technicalOfficeRouter);
    ({ server, base } = await listen(app));
  });

  after(() => {
    server.close();
  });

  const get = (path: string, bearer?: string) => fetch(`${base}${path}`, bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : {});

  it('approved custom cables: anonymous 401, Sales 403, Technical Office engineer 200', async () => {
    assert.equal((await get('/api/technical-office/approved-custom-cables')).status, 401);
    assert.equal((await get('/api/technical-office/approved-custom-cables?customerId=m-10')).status, 401);
    assert.equal((await get('/api/technical-office/approved-custom-cables?customerId=m-10', tokens.sales)).status, 403);
    const engineer = await get('/api/technical-office/approved-custom-cables', tokens.engineer);
    assert.equal(engineer.status, 200);
    assert.deepEqual(await engineer.json(), { cables: [] });
  });

  it('cable search: anonymous 401, a customer naming two companies 403', async () => {
    assert.equal((await get('/api/cables/search?customerCode=C-10')).status, 401);
    assert.equal((await get('/api/cables/search?customerCode=C-10', tokens.twoClaims)).status, 403);
  });

  it('a customer whose portal permissions cannot be read (no database) is refused with 403 FORBIDDEN on both routes', async () => {
    for (const path of ['/api/cables/search', '/api/technical-office/approved-custom-cables']) {
      const res = await get(path, tokens.oneCompany);
      assert.equal(res.status, 403, path);
      assert.equal(((await res.json()) as { code: string }).code, 'FORBIDDEN', path);
    }
  });
});
