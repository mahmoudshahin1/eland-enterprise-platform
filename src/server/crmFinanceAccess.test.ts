import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { crmModuleRouter } from './crmModuleRoutes';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG } from '../domain/permissionCatalog';
import { assertCanViewFinanceData, canEnterFinanceData } from './rbac';

dotenv.config();

/**
 * Clean-install finding: the Finance user could not load its own customer finance figures (GET /api/crm/finance
 * answered 403 "not authorized to manage commercial inquiries"). Finance reads and enters the figures; Sales
 * reads them (credit status on opportunities) but cannot enter them; roles with neither are refused.
 */
function codesFor(role: string): string[] {
  const def = INITIAL_ROLES.find((r) => r.code === role)!;
  return PERMISSION_CATALOG.filter((p) => def.permissionFilter?.(p) ?? false).map((p) => `${p.module}:${p.resource}:${p.action}`);
}

function actorFor(role: string): RequestActor {
  return {
    id: `u-fin-${role.toLowerCase()}`,
    name: `Finance access ${role}`,
    email: `fin-${role.toLowerCase()}@test.local`,
    userType: 'internal',
    roles: [role],
    permissionCodes: codesFor(role),
  };
}

describe('Customer finance figures: who reads and who enters them', () => {
  it('rbac: Finance user and manager read and enter; Sales reads only; Planning and TO engineers neither', () => {
    for (const role of ['FINANCE_USER', 'FINANCE_MANAGER']) {
      assert.doesNotThrow(() => assertCanViewFinanceData(actorFor(role)), role);
      assert.equal(canEnterFinanceData(actorFor(role)), true, role);
    }
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
      assert.doesNotThrow(() => assertCanViewFinanceData(actorFor(role)), role);
      assert.equal(canEnterFinanceData(actorFor(role)), false, role);
    }
    for (const role of ['PLANNING_USER', 'TECHNICAL_OFFICE_ENGINEER', 'PROCUREMENT_USER']) {
      assert.throws(() => assertCanViewFinanceData(actorFor(role)), role);
      assert.equal(canEnterFinanceData(actorFor(role)), false, role);
    }
    const customer: RequestActor = { id: 'c1', name: 'Customer', userType: 'customer', roles: ['CUSTOMER_USER'], permissionCodes: ['FINANCE:COLLECTION:VIEW'] };
    assert.throws(() => assertCanViewFinanceData(customer));
    assert.equal(canEnterFinanceData(customer), false);
  });

  describe('over HTTP', { skip: getPrisma() ? false : 'PostgreSQL is not configured' }, () => {
    let base = '';
    let server: http.Server;

    const call = async (actor: RequestActor, path: string, init: RequestInit = {}) => {
      const res = await fetch(`${base}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${signTestToken(actor)}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };

    before(async () => {
      const app = express();
      app.use(express.json());
      app.use('/api/crm', crmModuleRouter);
      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
          resolve();
        });
      });
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await disconnectPrisma();
    });

    // A dry-run upload checks the rows and saves nothing.
    const dryRun = { method: 'POST', body: JSON.stringify({ rows: [{ 'Customer code': 'NO-SUCH-CUSTOMER' }], dryRun: true }) };

    it('the Finance user loads the figures and a customer history, and may check an upload', async () => {
      const finance = actorFor('FINANCE_USER');
      const list = await call(finance, '/api/crm/finance');
      assert.equal(list.status, 200, JSON.stringify(list.body));
      assert.ok(Array.isArray(list.body.customers));
      assert.equal((await call(finance, '/api/crm/finance/no-such-customer')).status, 200);
      const check = await call(finance, '/api/crm/finance/import', dryRun);
      assert.equal(check.status, 200, JSON.stringify(check.body));
      assert.equal(check.body.saved, 0);
    });

    it('the Finance manager still reads and checks uploads', async () => {
      const manager = actorFor('FINANCE_MANAGER');
      assert.equal((await call(manager, '/api/crm/finance')).status, 200);
      assert.equal((await call(manager, '/api/crm/finance/import', dryRun)).status, 200);
    });

    it('Sales reads the figures but cannot enter or upload them', async () => {
      const sales = actorFor('SALES_REPRESENTATIVE');
      assert.equal((await call(sales, '/api/crm/finance')).status, 200);
      assert.equal((await call(sales, '/api/crm/finance/import', dryRun)).status, 403);
      assert.equal((await call(sales, '/api/crm/finance', { method: 'POST', body: JSON.stringify({ customerCode: 'X' }) })).status, 403);
    });

    it('roles with neither right are refused', async () => {
      assert.equal((await call(actorFor('PLANNING_USER'), '/api/crm/finance')).status, 403);
      assert.equal((await call(actorFor('TECHNICAL_OFFICE_ENGINEER'), '/api/crm/finance')).status, 403);
      // The Finance user's new read right does not open the rest of the CRM.
      assert.equal((await call(actorFor('FINANCE_USER'), '/api/crm/leads')).status, 403);
    });
  });
});
