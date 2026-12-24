import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { inquiriesRouter } from './commercialRoutes';
import { costingRouter } from './costingRoutes';
import { masterDataRouter } from './masterDataRoutes';
import { salesWorkbenchRouter } from './salesWorkbenchRoutes';
import { signTestToken, type RequestActor } from './auth';
import { drumSchedule, cleanupCostableMasters, seedCostableMasters, type CostableMasters } from './costingDoneTestFixture';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Who gets a cable's materials from the routes that calculate, from costing readiness, from the Sales request drawer and from the cable's files.
 * The materials carry a stamp in their code and their name, so "no material" is one search over the whole answer.
 */
describe('A cable\'s materials reach only their readers', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `BA${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const MATERIAL = new RegExp(`RM-[A-Z]+-${up}|(Conductor core|PVC insulation|PVC sheath) ${stamp}|materialBreakdown|layerTotals|consumptionPerKm|kgPerKm|"rules"|"tiers?"|"tierAdj"`, 'i');
  let masters: CostableMasters;
  let customerMasterId = '';
  let request = { id: '', lineId: '' };
  let salesQuotation = { id: '', lineId: '' };
  let base = '';
  let server: http.Server;
  const files: Record<string, string> = {};

  const actorFor = (role: string, extra: Partial<RequestActor> = {}): RequestActor => {
    const def = INITIAL_ROLES.find((r) => r.code === role);
    assert.ok(def, `${role} is in the role catalog`);
    const codes = PERMISSION_CATALOG.filter(def.permissionFilter ?? (() => true)).map(permissionCode);
    return {
      id: `u-${stamp}-${role}`, name: `${role} ${stamp}`, email: `${role.toLowerCase()}-${stamp}@energya.com`, userType: 'internal', role, roles: [role],
      permissionCodes: codes, permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>, ...extra,
    } as RequestActor;
  };
  const customer = () => actorFor('CUSTOMER_USER', { userType: 'customer', customerId: customerMasterId, customerIds: [customerMasterId], customerMasterId, customerMasterIds: [customerMasterId] } as Partial<RequestActor>);

  const call = async (method: 'GET' | 'POST', path: string, who: RequestActor | null) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...(who ? { Authorization: `Bearer ${signTestToken(who)}` } : {}), 'Content-Type': 'application/json' },
      body: method === 'POST' ? '{}' : undefined,
    });
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };

  const inquiry = async (seq: number, metadata: Record<string, unknown>) => {
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, inquiryGroupKey: number, customerId: customerMasterId, customerMasterId, customerName: `Customer ${stamp}`, projectName: number, currency: 'USD', status: 'DRAFT', incoterms: 'EXW',
        createdBy: 'test', commercialMetadata: metadata as object, salesReceivedAt: new Date(),
        lines: {
          create: [{
            lineNumber: 1, materialNumber: masters.material, cableDescription: 'NYY 4x70', requestedLengthMeters: 1000, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED', drumType: masters.drums.large,
            drumSchedule: drumSchedule([{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }]) as object,
          }],
        },
      },
      include: { lines: true },
    });
    return { id: row.id, lineId: row.lines[0].id };
  };

  before(async () => {
    const prisma = getPrisma()!;
    masters = await seedCostableMasters(stamp);
    customerMasterId = (await prisma.customer.create({ data: { code: `C-${stamp}`, name: `Customer ${stamp}`, status: 'ACTIVE' } })).id;
    request = await inquiry(1, { inquiryProcessCode: 'STANDARD_WORKFLOW' });
    salesQuotation = await inquiry(2, { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' });
    for (const kind of ['TECHNICAL_OFFER', 'COSTING_TECHNICAL_SHEET']) {
      files[kind] = (await prisma.cableMasterAttachment.create({ data: { materialNumber: masters.material, kind, fileName: `${kind}.pdf`, mimeType: 'application/pdf', byteSize: 8, content: Buffer.from(`%PDF ${kind}`) } })).id;
    }
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/costing', costingRouter);
    app.use('/api/master', masterDataRouter);
    app.use('/api/sales-workbench', salesWorkbenchRouter);
    await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const prisma = getPrisma()!;
    const ids = [request.id, salesQuotation.id];
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: { in: ids } }, data: { costingCalculationId: null, costingRunId: null } });
    await prisma.costingRun.deleteMany({ where: { inquiryLineId: { in: [request.lineId, salesQuotation.lineId] } } });
    await prisma.costingCalculation.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.cableMasterAttachment.deleteMany({ where: { materialNumber: masters.material } });
    await prisma.customer.deleteMany({ where: { id: customerMasterId } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  const calculate = (q: { id: string; lineId: string }) => [`/api/inquiries/${q.id}/calculate-cost`, `/api/inquiries/${q.id}/lines/${q.lineId}/calculate-cost`];

  it('calculate-cost: the customer gets the status of their line, and no material, cost or margin', async () => {
    for (const path of calculate(request)) {
      const res = await call('POST', path, customer());
      assert.equal(res.status, 200, `${path} ${res.text.slice(0, 300)}`);
      assert.doesNotMatch(res.text, MATERIAL, path);
      assert.doesNotMatch(res.text, /costSheet|"margin|materialCost|totalCost|manufacturingTotal|calculationId/, path);
      const result = res.json.lines?.[0]?.result ?? res.json.result;
      assert.equal(result.status, 'READY');
    }
    const [whole] = calculate(request);
    const row = (await call('POST', whole, customer())).json.lines[0];
    assert.deepEqual([row.status, row.code, row.persisted], ['READY', 'READY', true], 'what the customer page counts is as before');
  });

  it('calculate-cost and GET line costing: Sales gets the totals and no material', async () => {
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
      for (const [method, path] of [...calculate(request).map((p) => ['POST', p] as const), ['GET', `/api/inquiries/${request.id}/lines/${request.lineId}/costing`] as const]) {
        const res = await call(method, path, actorFor(role));
        assert.equal(res.status, 200, `${role} ${path} ${res.text.slice(0, 200)}`);
        assert.doesNotMatch(res.text, MATERIAL, `${role} ${path}`);
        assert.match(res.text, /"materialCost":"[1-9]/, `${role} ${path} keeps the total`);
      }
    }
  });

  it('GET line costing: the customer gets the status and their own line, and no material, cost or stored input', async () => {
    const res = await call('GET', `/api/inquiries/${request.id}/lines/${request.lineId}/costing`, customer());
    assert.equal(res.status, 200, res.text.slice(0, 200));
    assert.equal(res.json.status, 'READY');
    assert.equal(res.json.line.id, request.lineId);
    assert.doesNotMatch(res.text, MATERIAL);
    assert.doesNotMatch(res.text, /materialCost|costSheet|inputSnapshot|"margin|totalCost/);
  });

  it('calculate-cost: Costing gets every material of a customer\'s request', async () => {
    const res = await call('POST', calculate(request)[1], actorFor('COSTING_USER'));
    assert.equal(res.status, 200, res.text.slice(0, 200));
    assert.match(res.text, new RegExp(`RM-INS-${up}`));
    assert.equal(res.json.result.materialBreakdown.length, 3);
    assert.ok(res.json.result.costSheet.input.rules && Array.isArray(res.json.result.costSheet.input.tiers), 'Costing keeps the scrap rules and the price brackets');
  });

  it('on a Sales quotation Costing gets the materials only once the Technical Office released it', async () => {
    const path = calculate(salesQuotation)[1];
    const early = await call('POST', path, actorFor('COSTING_USER'));
    assert.equal(early.status, 200, early.text.slice(0, 200));
    assert.doesNotMatch(early.text, MATERIAL);
    const flow = await getPrisma()!.quotationFlow.create({ data: { inquiryId: salesQuotation.id, stage: 'COSTING', toStatus: 'FINISHED', sentToTechnicalOfficeAt: new Date() } as never });
    const released = await call('POST', path, actorFor('COSTING_USER'));
    assert.match(released.text, new RegExp(`RM-INS-${up}`));
    await getPrisma()!.quotationFlow.update({ where: { id: flow.id }, data: { stage: 'TECHNICAL_OFFICE' } });
    assert.doesNotMatch((await call('POST', path, actorFor('COSTING_USER'))).text, MATERIAL, 'a quotation that never reached Costing');
  });

  it('a cable that cannot be costed: the reason is told, the material is not named', async () => {
    await getPrisma()!.commercialInquiryLine.update({ where: { id: request.lineId }, data: { materialNumber: masters.unpricedMaterial } });
    try {
      for (const who of [customer(), actorFor('SALES_MANAGER')]) {
        for (const path of calculate(request)) {
          const res = await call('POST', path, who);
          assert.ok([200, 422].includes(res.status), `${res.status}`);
          assert.doesNotMatch(res.text, MATERIAL, `${who.role} ${path}`);
          assert.doesNotMatch(res.text, /Unpriced compound/, `${who.role} ${path}`);
        }
      }
    } finally {
      await getPrisma()!.commercialInquiryLine.update({ where: { id: request.lineId }, data: { materialNumber: masters.material } });
    }
  });

  it('costing readiness of a cable: 401 with no sign-in, 403 for others, open to its readers', async () => {
    const path = `/api/costing/readiness/${encodeURIComponent(masters.unpricedMaterial)}`;
    assert.equal((await call('GET', path, null)).status, 401);
    for (const who of [customer(), ...['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'AUDITOR'].map((r) => actorFor(r))]) {
      const res = await call('GET', path, who);
      assert.equal(res.status, 403, who.role);
      assert.doesNotMatch(res.text, MATERIAL);
    }
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER', 'SYSTEM_ADMINISTRATOR']) {
      assert.equal((await call('GET', path, actorFor(role))).status, 200, role);
    }
  });

  it('the Sales request drawer: no bill of materials for a representative or a manager, and the totals stay', async () => {
    await call('POST', calculate(request)[1], actorFor('COSTING_USER'));
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
      const res = await call('GET', `/api/sales-workbench/${request.id}`, actorFor(role));
      assert.equal(res.status, 200, res.text.slice(0, 200));
      const [line] = res.json.detail.lines;
      assert.equal('bom' in line, false);
      assert.doesNotMatch(res.text, MATERIAL, role);
      assert.ok(line.costing.preview.costSheet.result.totalCost > 0, role);
      assert.ok(line.costing.preview.costSheet.result.materialPerKmQuote > 0, role);
    }
  });

  it('the files of a cable: a customer lists and opens the TDS only; internal users see both', async () => {
    const list = `/api/master/cables/${encodeURIComponent(masters.material)}/attachments`;
    const kinds = async (who: RequestActor) => (await call('GET', list, who)).json.attachments.map((a: { kind: string }) => a.kind).sort();
    assert.deepEqual(await kinds(customer()), ['TECHNICAL_OFFER']);
    assert.deepEqual(await kinds(actorFor('TECHNICAL_OFFICE_ENGINEER')), ['COSTING_TECHNICAL_SHEET', 'TECHNICAL_OFFER']);
    assert.equal((await call('GET', `${list}/${files.TECHNICAL_OFFER}`, customer())).status, 200);
    const other = await call('GET', `${list}/${files.COSTING_TECHNICAL_SHEET}`, customer());
    const missing = await call('GET', `${list}/no-such-file`, customer());
    assert.deepEqual([other.status, other.text], [404, missing.text], 'the same answer as a file that does not exist');
    assert.equal((await call('GET', `${list}/${files.COSTING_TECHNICAL_SHEET}`, actorFor('COSTING_USER'))).status, 200);
  });
});
