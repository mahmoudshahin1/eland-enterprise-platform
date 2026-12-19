import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { inquiriesRouter } from './commercialRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { LINE_COSTING_REFUSED_MESSAGE } from '../domain/lineCostingAccess';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, base: `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}` });
    });
  });
}

/** A signed test actor (no UserAccount row: the claims stay as signed) with the role catalog's permissions. */
function actorFor(key: string, role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def?.permissionFilter, `${role} is in the role catalog`);
  const codes = PERMISSION_CATALOG.filter(def.permissionFilter).map(permissionCode);
  return {
    id: `u-lca-${key}`,
    name: `LCA ${key}`,
    email: `lca-${key}@energya.com`,
    userType: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

/**
 * R5 review: the line cost breakdown endpoints refuse a Sales representative on a quotation Sales made (the same rule
 * as the inquiry tab list, which hides the Costing workbench from them). Sales managers, Costing, the Technical Office
 * manager and administrators keep what they had; a record Sales did not make is unchanged for the representative.
 */
describe('Line costing endpoints: a Sales representative is refused on a Sales quotation (R5 review)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LCA${Date.now().toString(36)}`;
  const people = {
    rep: actorFor('rep', 'SALES_REPRESENTATIVE'),
    manager: actorFor('smgr', 'SALES_MANAGER'),
    costing: actorFor('cost', 'COSTING_USER'),
  };
  let salesQuotation = { id: '', lineId: '' };
  let customerInquiry = { id: '', lineId: '' };
  let listening: { server: http.Server; base: string };

  async function inquiry(seq: number, salesMade: boolean) {
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        status: 'DRAFT',
        incoterms: 'FOB',
        createdBy: people.rep.name,
        commercialMetadata: salesMade
          ? { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: number }
          : { inquiryProcessCode: 'STANDARD_WORKFLOW' },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
      include: { lines: true },
    });
    return { id: row.id, lineId: row.lines[0].id };
  }

  before(async () => {
    salesQuotation = await inquiry(1, true);
    customerInquiry = await inquiry(2, false);
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
    listening = await listen(app);
  });

  after(async () => {
    await new Promise<void>((resolve) => listening.server.close(() => resolve()));
    await getPrisma()!.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    await disconnectPrisma();
  });

  const call = (method: 'GET' | 'POST', path: string, who: RequestActor) =>
    fetch(`${listening.base}${path}`, { method, headers: { Authorization: `Bearer ${signTestToken(who)}`, 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });

  const lineCosting = (q: { id: string; lineId: string }) => `/api/inquiries/${q.id}/lines/${q.lineId}/costing`;

  it('GET line costing: 403 for a Sales representative on a Sales quotation, with a plain message', async () => {
    const res = await call('GET', lineCosting(salesQuotation), people.rep);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: string; code: string };
    assert.deepEqual([body.code, body.error], ['UNAUTHORIZED', LINE_COSTING_REFUSED_MESSAGE]);
  });

  it('GET line costing: a Sales manager and Costing still read it; the representative still reads it on a record Sales did not make', async () => {
    for (const who of [people.manager, people.costing]) {
      const res = await call('GET', lineCosting(salesQuotation), who);
      assert.equal(res.status, 200, who.role);
      assert.equal(((await res.json()) as { status: string }).status, 'NOT_CALCULATED');
    }
    assert.equal((await call('GET', lineCosting(customerInquiry), people.rep)).status, 200);
  });

  it('the sibling endpoints that return line breakdowns refuse the representative too (line and inquiry calculate, V2 costing runs)', async () => {
    const paths: Array<['GET' | 'POST', string]> = [
      ['POST', `/api/inquiries/${salesQuotation.id}/lines/${salesQuotation.lineId}/calculate-cost`],
      ['POST', `/api/inquiries/${salesQuotation.id}/calculate-cost`],
      ['GET', `/api/v2/inquiries/${salesQuotation.id}/lines/${salesQuotation.lineId}/costing-runs/current`],
      ['POST', `/api/v2/inquiries/${salesQuotation.id}/lines/${salesQuotation.lineId}/costing-runs/preview`],
      ['POST', `/api/v2/inquiries/${salesQuotation.id}/lines/${salesQuotation.lineId}/costing-runs/calculate`],
    ];
    for (const [method, path] of paths) {
      const res = await call(method, path, people.rep);
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(((await res.json()) as { error: string }).error, LINE_COSTING_REFUSED_MESSAGE, path);
      // The Sales manager is not refused by this rule (the endpoint answers whatever it answered before).
      const manager = await call(method, path, people.manager);
      const managerBody = (await manager.json().catch(() => ({}))) as { error?: string };
      assert.notEqual(managerBody.error, LINE_COSTING_REFUSED_MESSAGE, `${method} ${path} (manager)`);
    }
  });
});
