import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { salesWorkbenchRouter } from './salesWorkbenchRoutes';
import { costingRouter } from './costingRoutes';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { COSTING_RUN_REFUSED_MESSAGE, LINE_COSTING_REFUSED_MESSAGE } from '../domain/lineCostingAccess';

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

  // Review round 2: a stored costing snapshot on each line, costing runs (one per record and one not tied to an
  // inquiry) and a quotation per record, for the Sales drawer, /api/costing and /api/quotations/:id/costing.
  const material = `LCA-${stamp}`;
  const SNAPSHOT = {
    totals: { totalCost: 1234.5, layerTotals: [{ layer: 'Conductor', cost: 900 }] },
    materialBreakdown: [{ rawMaterialCode: 'CU-01', consumption: 12.5, price: 8.1 }],
    layers: [{ layer: 'Conductor' }],
    costSheet: { result: { totalCost: 1234.5 }, assumedDrumPlan: true, warnings: ['No drum price for EWD800-9; packing was treated as 0.'] },
  };
  const calculations: Record<'sales' | 'customer', string> = { sales: '', customer: '' };
  const runs: Record<'sales' | 'customer' | 'untied', string> = { sales: '', customer: '', untied: '' };
  const quotations: Record<'sales' | 'customer', string> = { sales: '', customer: '' };

  async function costed(key: 'sales' | 'customer', q: { id: string; lineId: string }) {
    const prisma = getPrisma()!;
    const calc = await prisma.costingCalculation.create({
      data: { calculationNumber: `CC-${stamp}-${key}`, costingDate: new Date(), inquiryId: q.id, inquiryLineId: q.lineId, materialNumber: material, status: 'LOCKED', outputSnapshot: SNAPSHOT },
    });
    calculations[key] = calc.id;
    await prisma.commercialInquiryLine.update({ where: { id: q.lineId }, data: { costingCalculationId: calc.id } });
    const run = await prisma.costingRun.create({
      data: { costingRunNumber: `CR-${stamp}-${key}`, materialNumber: material, materialCost: 41, inquiryLineId: q.lineId, costingDate: new Date() },
    });
    runs[key] = run.id;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: q.id } });
    const quotation = await prisma.commercialQuotation.create({
      data: { quotationNumber: `QUO-${stamp}-${key}`, inquiryId: q.id, customerId: row.customerId, customerName: row.customerName, versionNo: 1 },
    });
    quotations[key] = quotation.id;
  }

  before(async () => {
    salesQuotation = await inquiry(1, true);
    customerInquiry = await inquiry(2, false);
    const prisma = getPrisma()!;
    await prisma.cableMaster.create({ data: { materialNumber: material, itemCode: 'x', customerCode: 'y', diameter: 20, weight: 500, description: `LCA cable ${stamp}` } });
    await costed('sales', salesQuotation);
    await costed('customer', customerInquiry);
    runs.untied = (
      await prisma.costingRun.create({ data: { costingRunNumber: `CR-${stamp}-untied`, materialNumber: material, materialCost: 41, costingDate: new Date() } })
    ).id;
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
    app.use('/api/sales-workbench', salesWorkbenchRouter);
    app.use('/api/costing', costingRouter);
    app.use('/api/quotations', quotationsRouter);
    listening = await listen(app);
  });

  after(async () => {
    await new Promise<void>((resolve) => listening.server.close(() => resolve()));
    const prisma = getPrisma()!;
    await prisma.commercialQuotation.deleteMany({ where: { quotationNumber: { startsWith: `QUO-${stamp}` } } });
    await prisma.costingRun.deleteMany({ where: { costingRunNumber: { startsWith: `CR-${stamp}` } } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    await prisma.costingCalculation.deleteMany({ where: { calculationNumber: { startsWith: `CC-${stamp}` } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: material } });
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
      // The line carries the stored costing of this suite: they read it, breakdown included.
      const body = (await res.json()) as { status: string; breakdown: { totals?: { totalCost?: number } } | null };
      assert.deepEqual([body.status, body.breakdown?.totals?.totalCost], ['READY', 1234.5], who.role);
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

  type DrawerLine = {
    costing: { label: string | null; preview: Record<string, unknown> | null; breakdownWithheld?: boolean; assumedDrumPlan?: boolean; unpricedDrums?: string[] } | null;
  };
  const drawerLines = async (id: string, who: RequestActor) => {
    const res = await call('GET', `/api/sales-workbench/${id}`, who);
    assert.equal(res.status, 200, `${who.role} ${id}`);
    return ((await res.json()) as { detail: { lines: DrawerLine[] } }).detail.lines;
  };

  it('GET /api/sales-workbench/:id: the representative gets the costing label and the drum flags only on a Sales quotation (no breakdown)', async () => {
    const [line] = await drawerLines(salesQuotation.id, people.rep);
    // Offer readiness needs the drum facts (standard drum assumed, drum codes with no price); no cost figure comes with them.
    assert.deepEqual(line.costing, { label: 'Costing Approved', preview: null, breakdownWithheld: true, assumedDrumPlan: true, unpricedDrums: ['EWD800-9'] });
    assert.doesNotMatch(JSON.stringify(line), /materialBreakdown|CU-01|costSheet|totalCost|layerTotals|1234|8\.1|"price"|warnings/);
  });

  it('GET /api/sales-workbench/:id: the Sales manager, and the representative on a record Sales did not make, get the totals and no material (owner, 23 Dec 2026)', async () => {
    const [managerLine] = await drawerLines(salesQuotation.id, people.manager);
    assert.ok(managerLine.costing?.preview && 'costSheet' in managerLine.costing.preview);
    assert.match(JSON.stringify(managerLine), /1234\.5/);
    assert.equal(managerLine.costing?.breakdownWithheld, undefined);
    const [customerLine] = await drawerLines(customerInquiry.id, people.rep);
    assert.ok(customerLine.costing?.preview && 'costSheet' in customerLine.costing.preview);
    for (const line of [managerLine, customerLine]) assert.doesNotMatch(JSON.stringify(line), /materialBreakdown|CU-01|layerTotals|"layers"/);
  });

  it('GET /api/costing/:id: the representative is refused a Sales quotation run and a run not tied to an inquiry, and reads the other', async () => {
    const sales = await call('GET', `/api/costing/${runs.sales}`, people.rep);
    assert.equal(sales.status, 403);
    assert.equal(((await sales.json()) as { error: string }).error, LINE_COSTING_REFUSED_MESSAGE);
    const untied = await call('GET', `/api/costing/${runs.untied}`, people.rep);
    assert.equal(untied.status, 403);
    assert.equal(((await untied.json()) as { error: string }).error, COSTING_RUN_REFUSED_MESSAGE);
    assert.equal((await call('GET', `/api/costing/${runs.customer}`, people.rep)).status, 200);
    for (const who of [people.manager, people.costing]) {
      for (const id of [runs.sales, runs.untied]) assert.equal((await call('GET', `/api/costing/${id}`, who)).status, 200, `${who.role} ${id}`);
    }
  });

  it('GET /api/costing?materialNumber=: the representative lists only the run of the record Sales did not make', async () => {
    const list = async (who: RequestActor) =>
      ((await (await call('GET', `/api/costing?materialNumber=${encodeURIComponent(material)}`, who)).json()) as { costingRuns: Array<{ id: string }> }).costingRuns
        .map((r) => r.id)
        .sort();
    assert.deepEqual(await list(people.rep), [runs.customer]);
    assert.deepEqual(await list(people.manager), [runs.sales, runs.customer, runs.untied].sort());
  });

  it('GET /api/quotations/:id/costing and the V2 costing run lineage refuse the representative on a Sales quotation only', async () => {
    const quotation = await call('GET', `/api/quotations/${quotations.sales}/costing`, people.rep);
    assert.equal(quotation.status, 403);
    assert.equal(((await quotation.json()) as { error: string }).error, LINE_COSTING_REFUSED_MESSAGE);
    for (const who of [people.manager, people.costing]) {
      const body = (await (await call('GET', `/api/quotations/${quotations.sales}/costing`, who)).json().catch(() => ({}))) as { error?: string };
      assert.notEqual(body.error, LINE_COSTING_REFUSED_MESSAGE, who.role);
    }
    const repOther = (await (await call('GET', `/api/quotations/${quotations.customer}/costing`, people.rep)).json().catch(() => ({}))) as { error?: string };
    assert.notEqual(repOther.error, LINE_COSTING_REFUSED_MESSAGE);

    const lineage = (q: { id: string; lineId: string }, calc: string) => `/api/v2/inquiries/${q.id}/lines/${q.lineId}/costing-runs/${calc}/lineage`;
    const refused = await call('GET', lineage(salesQuotation, calculations.sales), people.rep);
    assert.equal(refused.status, 403);
    assert.equal(((await refused.json()) as { error: string }).error, LINE_COSTING_REFUSED_MESSAGE);
    const managerBody = (await (await call('GET', lineage(salesQuotation, calculations.sales), people.manager)).json().catch(() => ({}))) as { error?: string };
    assert.notEqual(managerBody.error, LINE_COSTING_REFUSED_MESSAGE);
    const repOtherLineage = (await (await call('GET', lineage(customerInquiry, calculations.customer), people.rep)).json().catch(() => ({}))) as { error?: string };
    assert.notEqual(repOtherLineage.error, LINE_COSTING_REFUSED_MESSAGE);
  });
});
