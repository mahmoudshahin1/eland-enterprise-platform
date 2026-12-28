import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { JWT_AUDIENCE, JWT_ISSUER, JWT_SECRET, type RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { mapErrorToHttp } from './httpErrorMapper';
import {
  activeLinkCountDenial,
  customerOwnershipKeys,
  isCustomerScopeForbidden,
  requireSingleCustomerScope,
} from './customerScopeGuard';
import { customerCompanyGateDenial, customerScopeGateDenial, resolveCustomerScope } from './customerScope';
import { technicalOfficeRouter } from './cableAuthorityRoutes';
import { createTechnicalClarificationRouter, type TechnicalClarificationRouteDeps } from './technicalClarificationRoutes';
import { DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES } from './customerPortalPermissions';
import { inquiryListWhere } from './commercialRepository';
import { createTdsRouter } from './tds/tdsRoutes';
import { prismaTdsServiceDeps } from './tds/tdsServiceDeps';
import type { TdsCableRow, TdsServiceDeps } from './tds/tdsService';

// The people of this suite exist in no database: without one, the scope comes from their claims (db.ts reads these on first use).
delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;

/**
 * P4: the second guard. A customer actor gets exactly one company or a FORBIDDEN error (HTTP 403); an empty scope is
 * never turned into an unfiltered query. Staff keep their behaviour. Runs without a database (DATABASE_URL unset).
 */

const ambiguous: RequestActor = { id: 'u-multi', email: 'multi@test.local', userType: 'customer', customerScopeStatus: 'ambiguous', customerMasterIds: [], customerScopeKeys: [] };
const unassigned: RequestActor = { id: 'u-none', email: 'none@test.local', userType: 'customer', customerScopeStatus: 'none', customerMasterIds: [], customerScopeKeys: [] };
const single: RequestActor = { id: 'u-one', email: 'one@test.local', userType: 'customer', customerScopeStatus: 'resolved', customerId: 'm-a', customerCode: 'C-A', customerMasterIds: ['m-a'], customerScopeKeys: ['u-one', 'one@test.local', 'm-a', 'C-A'] };
const staff: RequestActor = { id: 'u-staff', email: 'staff@test.local', userType: 'internal', customerScopeStatus: 'internal', role: 'SALES_MANAGER', customerMasterIds: [], customerScopeKeys: [] };

function assertForbidden(err: unknown, reason: 'none' | 'ambiguous'): true {
  assert.ok(err instanceof DomainError, 'a DomainError');
  assert.equal(err.code, 'FORBIDDEN');
  assert.equal(err.details?.customerScopeStatus, reason);
  assert.equal(isCustomerScopeForbidden(err), true);
  assert.equal(mapErrorToHttp(err).status, 403, 'mapped to HTTP 403');
  return true;
}

describe('customer scope guard (pure)', () => {
  it('an ambiguous (2+ companies) customer is denied with 403', () => {
    assert.throws(() => requireSingleCustomerScope(ambiguous, { matchKeys: ['u-multi'], masterIds: [] }), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('a customer with no company is denied with 403', () => {
    assert.throws(() => requireSingleCustomerScope(unassigned, { matchKeys: ['u-none'], masterIds: [] }), (e) => assertForbidden(e, 'none'));
  });

  it('a customer whose resolved scope names two companies is denied, even without a status', () => {
    const jwtOnly: RequestActor = { id: 'u-jwt', userType: 'customer' };
    assert.throws(() => requireSingleCustomerScope(jwtOnly, { matchKeys: ['u-jwt'], masterIds: ['m-a', 'm-b'] }), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('a customer with an empty resolved scope is denied, never left unfiltered', () => {
    const jwtOnly: RequestActor = { userType: 'customer' };
    assert.throws(() => requireSingleCustomerScope(jwtOnly, { matchKeys: [], masterIds: [] }), (e) => assertForbidden(e, 'none'));
  });

  it('active link counts: 0 (including inactive-only links) and 2+ are denied, exactly 1 is allowed', () => {
    const links = [{ status: 'INACTIVE' }, { status: 'INACTIVE' }];
    assert.equal(activeLinkCountDenial(links.filter((l) => l.status === 'ACTIVE').length), 'none', 'inactive-only links');
    assert.equal(activeLinkCountDenial(0), 'none');
    assert.equal(activeLinkCountDenial(2), 'ambiguous');
    assert.equal(activeLinkCountDenial(3), 'ambiguous');
    assert.equal(activeLinkCountDenial(1), null);
  });

  it('a single-company customer keeps its scope unchanged', () => {
    const scope = { matchKeys: ['u-one', 'm-a', 'C-A'], masterIds: ['m-a'], primaryMasterId: 'm-a' };
    assert.equal(requireSingleCustomerScope(single, scope), scope);
  });

  it('staff are unchanged: no customer scope is required', () => {
    const empty = { matchKeys: [], masterIds: [] };
    assert.equal(requireSingleCustomerScope(staff, empty), empty);
    const many = { matchKeys: ['a'], masterIds: ['m-a', 'm-b'] };
    assert.equal(requireSingleCustomerScope(staff, many), many);
  });

  it('where-builder keys: no customer filter asked for gives null; asked for but empty is denied', () => {
    assert.equal(customerOwnershipKeys(undefined), null);
    assert.equal(customerOwnershipKeys({}), null);
    assert.throws(() => customerOwnershipKeys({ customerIds: [], customerMasterIds: [] }), (e) => assertForbidden(e, 'none'));
    assert.throws(() => customerOwnershipKeys({ customerIds: [''] }), (e) => assertForbidden(e, 'none'));
    assert.throws(() => customerOwnershipKeys({}, { customerActor: true }), (e) => assertForbidden(e, 'none'));
    assert.deepEqual(customerOwnershipKeys({ customerIds: ['k'], customerMasterIds: ['m-a'] }), { customerIds: ['k'], customerMasterIds: ['m-a'] });
  });
});

describe('resolveCustomerScope (second guard, no database)', () => {
  it('rejects an ambiguous customer with FORBIDDEN instead of returning an empty or claims scope', async () => {
    await assert.rejects(resolveCustomerScope(ambiguous), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('rejects a customer with no company with FORBIDDEN', async () => {
    await assert.rejects(resolveCustomerScope(unassigned), (e) => assertForbidden(e, 'none'));
  });

  it('rejects a customer whose claims name two companies', async () => {
    await assert.rejects(resolveCustomerScope({ id: 'u-two', userType: 'customer', customerMasterIds: ['m-a', 'm-b'] }), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('a single-company customer resolves to that company only', async () => {
    const scope = await resolveCustomerScope(single);
    assert.deepEqual(scope.masterIds, ['m-a']);
    assert.equal(scope.primaryMasterId, 'm-a');
    assert.equal(scope.primaryCode, 'C-A');
    assert.ok(scope.matchKeys.includes('m-a'));
    assert.ok(!scope.matchKeys.includes('m-b'));
  });

  it('staff resolve as before', async () => {
    const scope = await resolveCustomerScope(staff);
    assert.deepEqual(scope.masterIds, []);
    assert.ok(scope.matchKeys.includes('u-staff'));
  });
});

describe('inquiryListWhere (where-builder fails closed)', () => {
  it('an empty customer filter is denied instead of listing every customer', () => {
    assert.throws(() => inquiryListWhere({ customerIds: [], customerMasterIds: [] }), (e) => assertForbidden(e, 'none'));
  });

  it('a one-company filter keeps only that company', () => {
    assert.deepEqual(inquiryListWhere({ customerIds: ['C-A'], customerMasterIds: ['m-a'] }), {
      AND: [{ OR: [{ customerId: { in: ['C-A'] } }, { customerMasterId: { in: ['m-a'] } }] }],
    });
  });

  it('staff filters are unchanged', () => {
    assert.deepEqual(inquiryListWhere({ customerId: 'C-A' }), { AND: [{ customerId: 'C-A' }] });
    assert.deepEqual(inquiryListWhere({}), {});
  });
});

describe('TDS route through the real scope resolver', () => {
  const cable: TdsCableRow = {
    materialNumber: '10009487', description: 'Cu / XLPE / PVC 0.6/1 kV 1X16 mm2', family: 'UGC', voltage: '0.6/1 kV',
    conductor: 'Copper', conductorSize: '16', cores: '1', insulation: 'XLPE', screen: null, armour: null, sheath: 'PVC',
    sheathColour: 'Black', standard: 'IEC 60502-1', diameter: 12.4, weight: 310, approvalStatus: 'APPROVED', status: 'ACTIVE',
    visibilityScope: 'GLOBAL', ownerCustomerId: null,
  };
  const service: TdsServiceDeps = {
    findCable: async (m) => (m === cable.materialNumber ? cable : null),
    hasApprovedMapping: async () => false,
    resolveScope: prismaTdsServiceDeps.resolveScope,
    materialOnCustomerInquiry: async () => false,
  };
  const actors: Record<string, RequestActor> = { ambiguous, unassigned, single, staff };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use('/api/cables', createTdsRouter({
      resolveActor: async (authorization) => actors[String(authorization || '').replace('Bearer ', '')] ?? {},
      service,
      renderPdf: async () => ({ buffer: Buffer.from('%PDF-1.3 test'), pageCount: 1 }),
    }));
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cables`;
  });

  after(() => { server.close(); });

  const get = (token: string) => fetch(`${base}/10009487/tds`, { headers: { Authorization: `Bearer ${token}` } });

  it('an ambiguous customer gets 403', async () => {
    const res = await get('ambiguous');
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code: string }).code, 'FORBIDDEN');
  });

  it('a customer with no company gets 403', async () => {
    assert.equal((await get('unassigned')).status, 403);
  });

  it('a single-company customer and staff still read the catalog sheet', async () => {
    assert.equal((await get('single')).status, 200);
    assert.equal((await get('staff')).status, 200);
  });
});

describe('customerScopeGateDenial: claims naming several companies', () => {
  it('a customer whose company ids name two companies is ambiguous even with a resolved status', async () => {
    const err = await customerScopeGateDenial({ ...single, customerMasterIds: ['m-a', 'm-b'] });
    assertForbidden(err, 'ambiguous');
  });

  it('a single-company customer and staff with several ids pass', async () => {
    assert.equal(await customerScopeGateDenial(single), null);
    assert.equal(await customerScopeGateDenial({ ...single, customerMasterIds: ['m-a', 'm-a', ''] }), null);
    assert.equal(await customerScopeGateDenial({ ...staff, customerMasterIds: ['m-a', 'm-b'] }), null);
  });
});

describe('clarification threads route (customer scope, mocked prisma)', () => {
  type Call = { op: string; args: any };
  const calls: Call[] = [];
  const record = (op: string, result: unknown) => async (args: any) => {
    calls.push({ op, args });
    return result;
  };
  const prismaMock = {
    technicalClarificationThread: {
      findMany: record('thread.findMany', []),
      create: record('thread.create', { id: 't-1' }),
      findUnique: record('thread.findUnique', { id: 't-1', visibility: 'CUSTOMER', customerId: 'm-a' }),
      update: record('thread.update', { id: 't-1' }),
    },
    technicalClarificationMessage: { create: record('message.create', { id: 'msg-1' }) },
  };
  const actors: Record<string, RequestActor> = {
    ambiguous,
    unassigned,
    single,
    // Q1: staff need the inquiry permissions on the clarification threads (Sales holds them).
    staff: { ...staff, roles: ['SALES_MANAGER'], permissionCodes: ['COMMERCIAL:INQUIRY:VIEW', 'COMMERCIAL:INQUIRY:UPDATE'] },
    // Signed in as a customer but no company id was established (for example a token without a hydrated account).
    noCompanyId: { id: 'u-bare', email: 'bare@test.local', userType: 'customer' },
    // Claims naming two companies, with no status.
    twoClaims: { id: 'u-two', email: 'two@test.local', userType: 'customer', customerMasterIds: ['m-a', 'm-b'], customerId: 'm-a' },
  };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/commercial/clarifications', createTechnicalClarificationRouter({
      resolveActor: async (authorization) => actors[String(authorization || '').replace('Bearer ', '')] ?? {},
      getPrisma: () => prismaMock as unknown as ReturnType<TechnicalClarificationRouteDeps['getPrisma']>,
      // Q1: customers also need the portal inquiry permissions; these customers hold the default set.
      customerPortalPermissions: async (actor) => (actor.userType === 'customer' ? [...DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES] : []),
      // The Sales scope runs on the real database in salesScopeBothRouteSets.db.test.ts.
      salesScope: { needsScope: () => false, denialForInquiry: async () => null, threadWhere: async () => null },
    }));
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/commercial/clarifications`;
  });

  after(() => { server.close(); });

  const call = (path: string, token: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  const post = (path: string, token: string, body: unknown) => call(path, token, { method: 'POST', body: JSON.stringify(body) });

  async function expectForbidden(res: Response, reason: 'none' | 'ambiguous') {
    assert.equal(res.status, 403);
    const body = (await res.json()) as { code: string; error: string };
    assert.equal(body.code, 'FORBIDDEN');
    assert.match(body.error, reason === 'ambiguous' ? /more than one customer company/ : /no active customer assignment/);
  }

  for (const [token, reason] of [
    ['ambiguous', 'ambiguous'],
    ['twoClaims', 'ambiguous'],
    ['unassigned', 'none'],
    ['noCompanyId', 'none'],
  ] as const) {
    it(`GET /threads: ${token} customer gets 403 and no thread is read`, async () => {
      calls.length = 0;
      await expectForbidden(await call('/threads', token), reason);
      await expectForbidden(await call('/threads?inquiryId=i-1', token), reason);
      assert.deepEqual(calls, []);
    });

    it(`POST /threads and /threads/:id/messages: ${token} customer gets 403 and nothing is written`, async () => {
      calls.length = 0;
      await expectForbidden(await post('/threads', token, { topic: 'Sizing', message: 'Please confirm' }), reason);
      await expectForbidden(await post('/threads/t-1/messages', token, { content: 'Hello' }), reason);
      assert.deepEqual(calls, []);
    });
  }

  it('GET /threads: a single-company customer always lists its own company only', async () => {
    calls.length = 0;
    assert.equal((await call('/threads', 'single')).status, 200);
    assert.equal((await call('/threads?quotationId=q-1', 'single')).status, 200);
    const wheres = calls.filter((c) => c.op === 'thread.findMany').map((c) => c.args.where);
    assert.equal(wheres.length, 2);
    for (const where of wheres) {
      assert.equal(where.customerId, 'm-a');
      assert.equal(where.visibility, 'CUSTOMER');
    }
    assert.equal(wheres[1].quotationId, 'q-1');
  });

  it('POST: a single-company customer still opens a thread on its company and posts a message', async () => {
    calls.length = 0;
    assert.equal((await post('/threads', 'single', { topic: 'Sizing' })).status, 201);
    assert.equal(calls.find((c) => c.op === 'thread.create')?.args.data.customerId, 'm-a');
    assert.equal((await post('/threads/t-1/messages', 'single', { content: 'Hello' })).status, 201);
    assert.ok(calls.some((c) => c.op === 'message.create'));
  });

  it('staff with the inquiry permissions: no customer filter is added to the thread list', async () => {
    calls.length = 0;
    assert.equal((await call('/threads?inquiryId=i-1', 'staff')).status, 200);
    const where = calls.find((c) => c.op === 'thread.findMany')?.args.where;
    // Q1: a Technical Office request's conversation is served by the request pages, not this list.
    assert.deepEqual(where, { inquiryId: 'i-1', visibility: 'CUSTOMER', technicalOfficeRequestId: null });
    assert.equal((await post('/threads/t-1/messages', 'staff', { content: 'Reply' })).status, 201);
  });
});

describe('customerCompanyGateDenial (customer must have exactly one established company)', () => {
  const reasonOf = (err: DomainError | null) => err?.details?.customerScopeStatus;

  it('denies a customer with no company, several companies, two company claims or no company id', async () => {
    assert.equal(reasonOf(await customerCompanyGateDenial(unassigned)), 'none');
    assert.equal(reasonOf(await customerCompanyGateDenial(ambiguous)), 'ambiguous');
    assert.equal(reasonOf(await customerCompanyGateDenial({ id: 'u-two', userType: 'customer', customerId: 'm-a', customerMasterIds: ['m-a', 'm-b'] })), 'ambiguous');
    assert.equal(reasonOf(await customerCompanyGateDenial({ id: 'u-bare', userType: 'customer' })), 'none');
    for (const actor of [unassigned, ambiguous, { id: 'u-bare', userType: 'customer' }]) {
      const denied = await customerCompanyGateDenial(actor);
      assert.ok(denied);
      assertForbidden(denied, reasonOf(denied) as 'none' | 'ambiguous');
    }
  });

  it('lets a single-company customer and staff through (null)', async () => {
    assert.equal(await customerCompanyGateDenial(single), null);
    assert.equal(await customerCompanyGateDenial(staff), null);
    assert.equal(await customerCompanyGateDenial({ ...staff, customerId: undefined, customerMasterIds: ['m-a', 'm-b'] }), null);
  });
});

describe('Technical Office approved custom cables and request filing (customer scope, real router, no database)', { skip: Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED) && 'runs without a database only' }, () => {
  // Tokens are signed as the app signs them; this block is skipped when a database is configured, so the claims are used as signed (no hydration).
  const token = (claims: Record<string, unknown>) =>
    jwt.sign(claims, JWT_SECRET, { expiresIn: '5m', issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
  const tokens = {
    noCompanyId: token({ sub: 'u-bare', email: 'bare@test.local', userType: 'customer' }),
    twoClaims: token({ sub: 'u-two', email: 'two@test.local', userType: 'customer', customerId: 'm-a', customerMasterIds: ['m-a', 'm-b'] }),
    single: token({ sub: 'u-one', email: 'one@test.local', userType: 'customer', customerId: 'm-a', customerCode: 'C-A', customerMasterIds: ['m-a'] }),
    staff: token({ sub: 'u-staff', email: 'staff@test.local', userType: 'internal', role: 'TECHNICAL_OFFICE_ENGINEER' }),
  };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/technical-office', technicalOfficeRouter);
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/technical-office`;
  });

  after(() => { server.close(); });

  const call = (path: string, bearer: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${bearer}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });

  for (const [name, reason] of [
    ['noCompanyId', 'none'],
    ['twoClaims', 'ambiguous'],
  ] as const) {
    it(`GET /approved-custom-cables: ${name} customer gets 403, also with ?customerId=`, async () => {
      for (const path of ['/approved-custom-cables', '/approved-custom-cables?customerId=m-b']) {
        const res = await call(path, tokens[name]);
        assert.equal(res.status, 403, path);
        const body = (await res.json()) as { code: string; error: string; cables?: unknown };
        assert.equal(body.code, 'FORBIDDEN');
        assert.match(body.error, reason === 'ambiguous' ? /more than one customer company/ : /no active customer assignment/);
        assert.equal(body.cables, undefined);
      }
    });

    it(`POST /requests: ${name} customer gets 403 and no request is filed`, async () => {
      const res = await call('/requests', tokens[name], { method: 'POST', body: JSON.stringify({ customerId: 'm-b', reason: 'Scope check' }) });
      assert.equal(res.status, 403);
      const body = (await res.json()) as { code: string; error: string; request?: unknown };
      assert.equal(body.code, 'FORBIDDEN');
      assert.match(body.error, reason === 'ambiguous' ? /more than one customer company/ : /no active customer assignment/);
      assert.equal(body.request, undefined);
    });
  }

  it('GET /approved-custom-cables: a single-company customer and staff are not denied by the guard', async () => {
    const staff = await call('/approved-custom-cables', tokens.staff);
    assert.equal(staff.status, 200);
    assert.deepEqual((await staff.json()) as unknown, { cables: [] }, 'staff: no database, empty list');
    // Q2: past the company gate a customer also needs CUSTOMER_PORTAL:CATALOG:VIEW; with no database its portal
    // permissions cannot be read, so it is refused (fails closed) by the permission check, not by the company gate.
    const single = await call('/approved-custom-cables', tokens.single);
    assert.equal(single.status, 403);
    const body = (await single.json()) as { code: string; error: string; cables?: unknown };
    assert.equal(body.code, 'FORBIDDEN');
    assert.match(body.error, /CUSTOMER_PORTAL:CATALOG:VIEW/);
    assert.equal(body.cables, undefined);
  });

  it('POST /requests: a single-company customer and staff pass the guard (no FORBIDDEN)', async () => {
    for (const name of ['single', 'staff'] as const) {
      // An inquiry id that cannot exist: with a database the route stops at the inquiry lookup (no request,
      // no event, no notification is written); without one it stops at the database check.
      const res = await call('/requests', tokens[name], { method: 'POST', body: JSON.stringify({ reason: 'Scope check', inquiryId: 'p4-no-such-inquiry' }) });
      const body = (await res.json()) as { code?: string };
      assert.notEqual(res.status, 403, `${name}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
      assert.notEqual(body.code, 'FORBIDDEN', `${name}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
    }
  });
});
