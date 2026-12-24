import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { costingAdminRouter } from './costingAdminRoutes';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { attachCommercialApprovalRoutes, commercialCommitmentsRouter } from './commercialCommitmentRoutes';
import { attachQuotationPricingRoutes } from './commercialPricingRoutes';
import { ensureIdentitySeed } from './identityService';
import { salesOrderReleaseRouter } from './salesOrderReleaseRoutes';
import { releaseCapabilities } from './salesOrderReleaseService';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG } from '../domain/permissionCatalog';
import { assertCanMutateCommercialFulfillment, assertCanMutateV2Quotation, assertCanWriteCommercialRecords, canWriteCommercialRecords } from './rbac';
import { DomainError } from '../platform/errors/domainError';

dotenv.config();

/**
 * Block 1 review, finding 2: a page a role's menu hides (src/domain/internalNavPolicy.ts) is not served by its API
 * either. Each role calls the hidden page's main API and gets 403; the roles whose menu shows it get through.
 * Actors carry their role's catalog permissions, as a signed-in user does.
 */
function codesFor(role: string): string[] {
  const def = INITIAL_ROLES.find((r) => r.code === role)!;
  return PERMISSION_CATALOG.filter((p) => def.permissionFilter?.(p) ?? false).map((p) => `${p.module}:${p.resource}:${p.action}`);
}

function actorFor(role: string, extraCodes: string[] = []): RequestActor {
  return {
    id: `u-hidden-${role.toLowerCase()}`,
    name: `Hidden ${role}`,
    email: `hidden-${role.toLowerCase()}@test.local`,
    userType: 'internal',
    roles: [role],
    permissionCodes: [...new Set([...codesFor(role), ...extraCodes])],
  };
}

/** The Finance manager's commercial rights before the catalog was narrowed: databases seeded earlier still hold them. */
const OLD_FINANCE_MANAGER_COMMERCIAL = PERMISSION_CATALOG.filter((p) => p.module === 'COMMERCIAL').map((p) => `${p.module}:${p.resource}:${p.action}`);

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

describe('Hidden pages are not served by their APIs either', () => {
  let base = '';
  let server: http.Server;

  const call = async (actor: RequestActor, path: string, init: RequestInit = {}) => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${signTestToken(actor)}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
    await res.text();
    return res.status;
  };

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/costing', costingAdminRouter);
    app.use('/api/inquiries', inquiriesRouter);
    await attachQuotationPricingRoutes(quotationsRouter);
    attachCommercialApprovalRoutes(quotationsRouter);
    app.use('/api/quotations', quotationsRouter);
    app.use('/api/commercial-commitments', commercialCommitmentsRouter);
    app.use('/api/order-release', salesOrderReleaseRouter);
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await disconnectPrisma();
  });

  const AUDIT_HIDDEN = [
    'SALES_REPRESENTATIVE',
    'SALES_MANAGER',
    'PROCUREMENT_USER',
    'PROCUREMENT_MANAGER',
    'PLANNING_USER',
    'FINANCE_USER',
    'FINANCE_MANAGER',
    'REPORT_VIEWER',
    'TECHNICAL_OFFICE_ENGINEER',
    'TECHNICAL_OFFICE_MANAGER',
  ];
  for (const role of AUDIT_HIDDEN) {
    it(`Audit Trail: ${role} gets 403`, async () => {
      assert.equal(await call(actorFor(role), '/api/order-release/audit?pageSize=1'), 403);
    });
  }

  for (const role of ['AUDITOR', 'COSTING_USER', 'COSTING_MANAGER']) {
    it(`Audit Trail: ${role} (menu shows it) is not refused`, async () => {
      // The read itself needs a database; without one the answer is a server error, never 403.
      assert.notEqual(await call(actorFor(role, ['ADMIN:SECURITY:VIEW', 'REPORT:REPORT:VIEW']), '/api/order-release/audit?pageSize=1'), 403);
    });
  }

  const COSTING_CONFIG_HIDDEN = [
    'SALES_REPRESENTATIVE',
    'SALES_MANAGER',
    'PROCUREMENT_USER',
    'PROCUREMENT_MANAGER',
    'PLANNING_USER',
    'FINANCE_USER',
    'FINANCE_MANAGER',
    'REPORT_VIEWER',
    'AUDITOR',
    'TECHNICAL_OFFICE_MANAGER',
  ];
  for (const role of COSTING_CONFIG_HIDDEN) {
    it(`Costing Configuration: ${role} gets 403`, async () => {
      assert.equal(await call(actorFor(role), '/api/admin/costing/formulas'), 403);
    });
  }

  it('Costing Configuration: the Sales manager is refused even holding every costing VIEW right', async () => {
    const viewAll = PERMISSION_CATALOG.filter((p) => p.module === 'COSTING' && p.action === 'VIEW').map((p) => `${p.module}:${p.resource}:${p.action}`);
    assert.equal(await call(actorFor('SALES_MANAGER', viewAll), '/api/admin/costing/formulas'), 403);
  });

  for (const role of ['COSTING_USER', 'COSTING_MANAGER']) {
    it(`Costing Configuration: ${role} is not refused`, async () => {
      assert.notEqual(await call(actorFor(role), '/api/admin/costing/formulas'), 403);
    });
  }

  it('the yes-or-no commercial write rule and its 403 check agree for every role, a customer and an administrator (round 3)', () => {
    const throws = (actor: RequestActor) => {
      try {
        assertCanWriteCommercialRecords(actor);
        return false;
      } catch (err) {
        assert.ok(err instanceof DomainError);
        return true;
      }
    };
    const actors: RequestActor[] = [
      ...INITIAL_ROLES.map((r) => actorFor(r.code)),
      { id: 'u-cust', name: 'Customer', email: 'c@test.local', userType: 'customer', roles: [] },
      { id: 'u-legacy', name: 'Legacy', email: 'l@test.local', userType: 'internal', roles: [], role: 'FINANCE_MANAGER' },
    ];
    for (const actor of actors) assert.equal(canWriteCommercialRecords(actor), !throws(actor), `${actor.roles?.[0] ?? actor.role ?? actor.userType}`);
    assert.equal(canWriteCommercialRecords(actorFor('FINANCE_MANAGER')), false);
    assert.equal(canWriteCommercialRecords(actorFor('SALES_REPRESENTATIVE')), true);
    assert.equal(canWriteCommercialRecords(actorFor('SYSTEM_ADMINISTRATOR')), true);
    assert.equal(canWriteCommercialRecords(actors[actors.length - 2]), true, 'customers are checked by their own rules');
    assert.equal(canWriteCommercialRecords(actors[actors.length - 1]), false, 'the single role field counts too');
  });

  it('Finance manager: the catalog keeps commercial records read-only', () => {
    const codes = codesFor('FINANCE_MANAGER').filter((c) => c.startsWith('COMMERCIAL:'));
    assert.ok(codes.includes('COMMERCIAL:QUOTATION:VIEW'));
    assert.ok(codes.includes('COMMERCIAL:INQUIRY:VIEW'));
    assert.ok(codes.every((c) => c.endsWith(':VIEW') || c.endsWith(':EXPORT')), codes.join(', '));
  });

  it('Finance manager (even with the old full commercial rights) cannot create or change quotations by API', async () => {
    const finance = actorFor('FINANCE_MANAGER', OLD_FINANCE_MANAGER_COMMERCIAL);
    assert.equal(await call(finance, '/api/inquiries', { method: 'POST', body: JSON.stringify({ customerName: 'X' }) }), 403);
    assert.equal(await call(finance, '/api/inquiries/any-id', { method: 'PATCH', body: JSON.stringify({ notes: 'x' }) }), 403);
    assert.equal(await call(finance, '/api/inquiries/any-id/lines', { method: 'POST', body: JSON.stringify({}) }), 403);
    assert.equal(await call(finance, '/api/quotations', { method: 'POST', body: JSON.stringify({}) }), 403);
    assert.throws(() => assertCanMutateCommercialFulfillment(finance), DomainError);
    assert.throws(() => assertCanMutateV2Quotation(finance), DomainError);
  });

  it('Finance manager (even with the old full commercial rights) cannot create commitments, approve, price or release a PO', async () => {
    const finance = actorFor('FINANCE_MANAGER', OLD_FINANCE_MANAGER_COMMERCIAL);
    const post = (path: string) => call(finance, path, { method: 'POST', body: JSON.stringify({}) });
    assert.equal(await post('/api/commercial-commitments'), 403);
    assert.equal(await post('/api/quotations/any-id/commitments'), 403);
    assert.equal(await post('/api/quotations/any-id/approve-commercial'), 403);
    assert.equal(await post('/api/quotations/any-id/approve-and-release'), 403);
    assert.equal(await post('/api/quotations/any-id/price'), 403);
    assert.equal(await post('/api/quotations/any-id/submit-for-approval'), 403);
    assert.equal(await post('/api/order-release/any-id/validate-po'), 403);
    assert.equal(await call(finance, '/api/order-release/any-id/po', { method: 'PUT', body: JSON.stringify({}) }), 403);
    assert.equal(releaseCapabilities(finance).po, false);
    // Finance keeps its own step and the read.
    assert.equal(releaseCapabilities(finance).finance, true);
    assert.equal(releaseCapabilities(finance).view, true);
  });

  it('Sales still creates commitments, approves and records the PO (not refused by role)', async () => {
    const manager = actorFor('SALES_MANAGER');
    assert.equal(releaseCapabilities(manager).po, true);
    assert.notEqual(await call(manager, '/api/commercial-commitments', { method: 'POST', body: JSON.stringify({}) }), 403);
    assert.notEqual(await call(manager, '/api/quotations/any-id/approve-commercial', { method: 'POST', body: JSON.stringify({}) }), 403);
  });

  it(
    'the seed removes the Finance manager\'s stale commercial write grants on an existing database, and nothing else',
    { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' },
    async () => {
      const prisma = getPrisma()!;
      await ensureIdentitySeed();
      const [finance, sales] = await Promise.all([
        prisma.role.findUniqueOrThrow({ where: { code: 'FINANCE_MANAGER' } }),
        prisma.role.findUniqueOrThrow({ where: { code: 'SALES_MANAGER' } }),
      ]);
      const writes = await prisma.permission.findMany({ where: { module: 'COMMERCIAL', action: { in: ['CREATE', 'UPDATE', 'APPROVE'] } } });
      assert.ok(writes.length > 0);
      // As a database seeded before the catalog was narrowed holds them.
      await prisma.rolePermission.createMany({ data: writes.map((p) => ({ roleId: finance.id, permissionId: p.id })), skipDuplicates: true });
      await ensureIdentitySeed();
      const financeCommercial = await prisma.rolePermission.findMany({
        where: { roleId: finance.id, permission: { module: 'COMMERCIAL' } },
        select: { permission: { select: { action: true } } },
      });
      assert.ok(financeCommercial.length > 0, 'Finance keeps its commercial view and export');
      assert.ok(financeCommercial.every((r) => ['VIEW', 'EXPORT'].includes(r.permission.action)), financeCommercial.map((r) => r.permission.action).join(', '));
      const financeOther = await prisma.rolePermission.count({ where: { roleId: finance.id, permission: { module: 'FINANCE' } } });
      assert.ok(financeOther > 0, 'Finance keeps its own module');
      const salesWrites = await prisma.rolePermission.count({ where: { roleId: sales.id, permissionId: { in: writes.map((p) => p.id) } } });
      assert.ok(salesWrites > 0, 'Sales keeps its commercial write grants');
    }
  );

  it('Finance manager still reads quotations (Sales Orders and Order Release need it)', async () => {
    const finance = actorFor('FINANCE_MANAGER');
    assert.notEqual(await call(finance, '/api/inquiries'), 403);
  });

  it('Sales keeps creating and changing quotations', () => {
    assert.doesNotThrow(() => assertCanMutateV2Quotation(actorFor('SALES_REPRESENTATIVE')));
    assert.doesNotThrow(() => assertCanMutateCommercialFulfillment(actorFor('SALES_MANAGER')));
  });
});
