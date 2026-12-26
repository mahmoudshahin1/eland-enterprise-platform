import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { doorsOf, readableAnswer, type Door } from '../testSupport/routeDoors';
import { signTestToken } from './auth';
import { seedCostableMasters, type CostableMasters } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

/**
 * Decision of 26 Dec 2026: the Technical Sheet is for the Technical Office, Costing and the administrator; costs and material prices are for
 * Costing and the administrator (Sales keeps the cost totals it reads today, Procurement the prices it gave). The GET routes are read from the
 * running application, so one added later is tried here too. The figures and the file name are ones nothing else in the database has.
 * The database is left as it is: run it on a throw-away copy. DOORS_OUT=<file> writes what each route answered.
 */
const MATERIAL_PRICE = 7919.13;
const OWN_PRICE = 6421.57;
const DRUM_PRICE = 3571.91;
const COST = 48271.93;
const LINE_COST = 24681.71;
const PRICES = /7919\.13|3571\.91/;
const COSTS = /48271\.93|24681\.71/;

const NO_COSTS = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'FINANCE_MANAGER', 'REPORT_VIEWER', 'AUDITOR'];
const SALES = ['SALES_REPRESENTATIVE', 'SALES_MANAGER'];
const SHEET_READERS = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', 'SYSTEM_ADMINISTRATOR'];
const ALL = [...NO_COSTS, ...SALES, 'COSTING_USER', 'COSTING_MANAGER', 'SYSTEM_ADMINISTRATOR'];

describe('Costs, material prices and the Technical Sheet, by department', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `CP${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const SHEET = new RegExp(`SHEET-${stamp}`, 'i');
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let masters: CostableMasters;
  let server: Server;
  let base = '';
  let doors: Door[] = [];
  const previousVercel = process.env.VERCEL;

  async function staff(code: string): Promise<{ id: string; name: string }> {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    const user = await prisma.userAccount.create({
      data: { username: `${code}-${stamp}`.toLowerCase(), email: `${code}-${stamp}@test.local`.toLowerCase(), fullName: `${code} ${stamp}`, passwordHash: randomUUID(), userType: 'internal', roles: { create: { roleId: role.id } } },
    });
    const session = await prisma.userSession.create({ data: { userId: user.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[code] = signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: 'internal', sessionId: session.id, roles: [code] });
    return { id: user.id, name: user.fullName };
  }

  before(async () => {
    process.env.VERCEL = '1';
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    masters = await seedCostableMasters(stamp);
    const people = new Map<string, { id: string; name: string }>();
    for (const code of ALL) people.set(code, await staff(code));
    const [copper, insulation] = masters.rawMaterials;
    await prisma.rawMaterialPrice.updateMany({ where: { rawMaterialCode: copper }, data: { price: MATERIAL_PRICE } });
    await prisma.rawMaterialPrice.updateMany({ where: { rawMaterialCode: insulation }, data: { price: OWN_PRICE, createdBy: people.get('PROCUREMENT_USER')!.name } });
    await prisma.drumMaster.create({ data: { drumCode: `DR-${up}`, drumType: 'Wooden', description: 'Wooden 1800', flange: 1800, barrel: 900, innerWidth: 1000, outerWidth: 1200, capacity: 1000, maxWeight: 6000, capacityUom: 'M', status: 'ACTIVE', unitPrice: DRUM_PRICE, priceCurrency: 'USD', sourceBatch: stamp } });
    const stored = await prisma.storedFile.create({ data: { storageKey: `none/${stamp}.pdf`, fileName: `SHEET-${stamp}.pdf`, mimeType: 'application/pdf', sizeBytes: 20, sha256: stamp } });
    ids.stored = stored.id;
    const customer = await prisma.customer.create({ data: { code: `C-${up}`, name: `Customer ${stamp}`, status: 'ACTIVE' } });
    const file = (kind: string, name: string) => ({ kind, fileName: `${name}-${stamp}.pdf`, mimeType: 'application/pdf', byteSize: 20, content: Buffer.from(`${name}-${stamp} content`) });
    const files = () => [file('COSTING_TECHNICAL_SHEET', 'SHEET'), file('TECHNICAL_OFFER', 'TDS')];
    for (const f of files()) {
      const row = await prisma.cableMasterAttachment.create({ data: { materialNumber: masters.material, ...f } });
      // A second cable whose sheet lies in the file store, to try it by the address of the file itself.
      if (f.kind === 'COSTING_TECHNICAL_SHEET') await prisma.cableMasterAttachment.create({ data: { materialNumber: masters.altMaterial, ...f, content: null, storedFileId: stored.id } });
      if (f.kind === 'COSTING_TECHNICAL_SHEET') ids.masterSheet = row.id;
    }
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `QUT-${up}`, inquiryGroupKey: `QUT-${up}`, customerId: customer.id, customerMasterId: customer.id, customerName: customer.name, projectName: stamp, currency: 'USD', status: 'QUOTED', createdBy: people.get('SALES_REPRESENTATIVE')!.name,
        salesAssigneeUserId: people.get('SALES_REPRESENTATIVE')!.id, salesReceivedAt: new Date(), marketRegion: 'LOCAL',
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', submittedToSales: true, workflowChannel: 'V2_CONFIGURATION' },
        lines: { create: [{ lineNumber: 1, materialNumber: masters.material, cableDescription: 'NYY 4x70', requestedLengthMeters: 1000, requestedQuantity: 1, materialCost: COST, materialCostCurrency: 'USD' }] },
        quotationFlow: { create: { stage: 'SALES', holderUserId: null } },
      } as never,
      include: { lines: true },
    });
    const line = (inquiry as unknown as { lines: Array<{ id: string }> }).lines[0];
    for (const f of files()) {
      const row = await prisma.commercialInquiryLineAttachment.create({ data: { inquiryLineId: line.id, ...f } });
      if (f.kind === 'COSTING_TECHNICAL_SHEET') ids.lineSheet = row.id;
    }
    const row = { rawMaterialCode: copper, rawMaterialDesc: `Conductor core ${stamp}`, consumption: 2.69, price: MATERIAL_PRICE, lineCost: LINE_COST };
    const run = await prisma.costingRun.create({
      data: {
        costingRunNumber: `CR-${up}`, materialNumber: masters.material, materialCost: COST, manufacturingCost: COST, inquiryLineId: line.id, costingDate: new Date(), blockingReasons: [],
        costingLines: { create: [{ rawMaterialCode: copper, rawMaterialDesc: row.rawMaterialDesc, consumptionPerKm: 2.69, totalConsumption: 2.69, consumptionUom: 'kg', price: MATERIAL_PRICE, priceCurrency: 'USD', priceUom: 'kg', lineCost: LINE_COST }] },
      },
    });
    const output = { totals: { materialCost: String(COST), totalCost: COST, lineTotal: COST }, materialBreakdown: [row], layers: [{ name: 'Conductor', materials: [row] }] };
    const calculation = await prisma.costingCalculation.create({
      data: { calculationNumber: `CC-${up}`, costingDate: new Date(), inquiryId: inquiry.id, inquiryLineId: line.id, materialNumber: masters.material, status: 'LOCKED', workflowChannel: 'V2_CONFIGURATION', referenceSnapshot: { bomVersion: 1, prices: [row] }, inputSnapshot: { materials: [row] }, outputSnapshot: output },
    });
    await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { costingCalculationId: calculation.id, costingRunId: run.id } });
    const offer = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `QUO-${up}`, inquiryId: inquiry.id, customerId: customer.id, customerMasterId: customer.id, customerName: customer.name, versionNo: 1, workflowChannel: 'V2_CONFIGURATION', status: 'OPEN', materialCostTotal: COST,
        lines: { create: [{ lineNumber: 1, itemDescription: 'NYY 4x70', materialNumber: masters.material, inquiryLineId: line.id, costingCalculationId: calculation.id, costingRunId: run.id, materialCost: COST, sellingPrice: 60000 }] },
      } as never,
      include: { lines: true },
    });
    const offerLine = (offer as unknown as { lines: Array<{ id: string }> }).lines[0];
    await prisma.commercialPricingSnapshot.create({
      data: { quotationId: offer.id, quotationLineId: offerLine.id, quotationNumber: `QUO-${up}`, versionNo: 1, materialNumber: masters.material, materialCost: COST, currency: 'USD', pricingRuleType: 'MARKUP', percentageValue: 24, baseSellingPrice: 60000, finalSellingPrice: 60000, unitSellingPrice: 60 },
    });
    const order = await prisma.epcSalesOrder.create({
      data: {
        salesOrderNumber: `SO-${up}`, customerId: customer.id, customerMasterId: customer.id, customerName: customer.name, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', inquiryId: inquiry.id, currency: 'USD', status: 'CONFIRMED',
        lines: { create: [{ lineNumber: 1, itemDescription: 'NYY 4x70', materialNumber: masters.material, quantity: 1, unitPrice: 60000, netPrice: 60000, lineAmount: 60000, quotationLineId: offerLine.id, costingCalculationId: calculation.id }] },
      } as never,
    });
    const request = await prisma.technicalOfficeRequest.create({
      data: { requestNumber: `CCR-${up}`, canonicalStatus: 'OPEN', displayStatus: 'Open', configuration: {}, reason: stamp, customCableState: 'SALES_READY', createdMaterialNumber: masters.material, customerId: customer.id, inquiryId: inquiry.id, inquiryLineId: line.id, assignedToUserId: people.get('TECHNICAL_OFFICE_ENGINEER')!.id } as never,
    });
    const group = await prisma.containerShipmentGroup.create({ data: { inquiryId: inquiry.id, groupCode: 'G1' } });
    Object.assign(ids, { copper, insulation, inquiry: inquiry.id, line: line.id, customer: customer.id, run: run.id, calculation: calculation.id, offer: offer.id, order: order.id, request: request.id, group: group.id, material: masters.material });

    const { app } = await import('../../server');
    doors = doorsOf(app).filter((d) => d.method === 'GET' && !/stream|\*/.test(d.path));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (process.env.DOORS_OUT) writeFileSync(process.env.DOORS_OUT, `routes ${doors.length}\n`);
  });

  after(async () => {
    server?.closeAllConnections?.();
    server?.close();
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    await disconnectPrisma();
  });

  async function get(path: string, role: string) {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${tokens[role]}` }, signal: AbortSignal.timeout(20_000) });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    return { status: res.status, text: await readableAnswer(type, Buffer.from(await res.arrayBuffer())) };
  }

  function valueOf(name: string, path: string): string {
    if (name === 'materialNumber') return ids.material;
    if (name === 'rawMaterialCode') return ids.copper;
    if (name === 'lineId') return ids.line;
    if (name === 'calculationId') return ids.calculation;
    if (name === 'attachmentId') return path.includes('/master/') ? ids.masterSheet : ids.lineSheet;
    if (path.startsWith('/api/costing/:id')) return ids.run;
    if (/shipment-groups\/:/.test(path)) return ids.group;
    if (path.startsWith('/api/quotations/:')) return ids.offer;
    if (/^\/api\/(sales-orders|order-release)\/:/.test(path)) return ids.order;
    if (name === 'customerId' || /admin\/customers|crm\/accounts/.test(path)) return ids.customer;
    if (name === 'entityType') return 'CommercialInquiry';
    if (name === 'kind') return 'prices';
    if (name === 'department') return 'SALES';
    if (/custom-cable-requests\/:id/.test(path)) return ids.request;
    return ids.inquiry;
  }
  const pathOf = (path: string) => path.replace(/:(\w+)/g, (_all, name: string) => encodeURIComponent(valueOf(name, path)));
  /** A route with a kind of record in its path is tried with the kinds that hold a price. */
  const triedAs = (path: string) => (path === '/api/master/export/:entity' ? ['raw-materials', 'raw-material-prices', 'cable-boms', 'cables', 'drums'].map((e) => `/api/master/export/${e}`) : [pathOf(path)]);

  /** Every GET route as this role: the addresses whose answer holds what is searched for. */
  async function holding(role: string, search: Record<string, RegExp>): Promise<Record<string, string[]>> {
    const found: Record<string, string[]> = Object.fromEntries(Object.keys(search).map((k) => [k, []]));
    for (const door of doors) {
      for (const path of triedAs(door.path)) {
        const answer = await get(path, role);
        for (const [name, words] of Object.entries(search)) if (words.test(answer.text)) found[name].push(door.path === '/api/master/export/:entity' ? path : door.path);
      }
    }
    if (process.env.DOORS_OUT) appendFileSync(process.env.DOORS_OUT, `${role} ${JSON.stringify(found, null, 1)}\n`);
    return found;
  }

  for (const role of NO_COSTS) {
    it(`every GET route, as ${role}: no cost, no material or drum price${SHEET_READERS.includes(role) ? '' : ', no Technical Sheet'}`, async () => {
      assert.ok(doors.length > 200, `the routes were read from the application (${doors.length})`);
      const found = await holding(role, { prices: PRICES, costs: COSTS, sheet: SHEET });
      assert.deepEqual([found.prices, found.costs], [[], []]);
      if (!SHEET_READERS.includes(role)) assert.deepEqual(found.sheet, []);
    });
  }

  it('every GET route, as Sales: no material or drum price and no Technical Sheet; the cost totals stay as they were', async () => {
    for (const role of SALES) {
      const found = await holding(role, { prices: PRICES, costs: COSTS, sheet: SHEET });
      assert.deepEqual([found.prices, found.sheet], [[], []], role);
      assert.ok(found.costs.includes('/api/inquiries/:id'), `${role} keeps the total`);
    }
  });

  it('Costing and the administrator read all of it, so the search above finds what is there', async () => {
    for (const role of ['COSTING_USER', 'SYSTEM_ADMINISTRATOR']) {
      const found = await holding(role, { prices: PRICES, costs: COSTS, sheet: SHEET });
      for (const path of ['/api/master/raw-materials', '/api/master/raw-material-prices', '/api/master/raw-material-prices/:rawMaterialCode']) assert.ok(found.prices.includes(path), `${role} ${path}`);
      assert.ok(found.costs.includes('/api/costing/:id'), role);
      assert.ok(found.sheet.includes('/api/master/cables/:materialNumber/attachments'), role);
      assert.ok(found.sheet.includes('/api/master/cables/:materialNumber/attachments/:attachmentId'), role);
    }
  });

  it('Procurement reads the price it gave, and the materials without the others; a refusal is in plain words', async () => {
    for (const path of ['/api/master/raw-material-prices', '/api/admin/costing/raw-material-prices', '/api/master/raw-material-prices-export', '/api/master/export/raw-material-prices']) {
      const answer = await get(path, 'PROCUREMENT_USER');
      assert.equal(answer.status, 200, path);
      assert.match(answer.text, /6421\.57/, path);
    }
    const listed = JSON.parse((await get('/api/master/raw-materials', 'TECHNICAL_OFFICE_MANAGER')).text).rawMaterials.find((m: { rawMaterialCode: string }) => m.rawMaterialCode === ids.copper);
    assert.deepEqual([listed.price, listed.priceHidden, listed.priceStatus], [null, true, 'CONFIGURED']);
    for (const path of ['/api/master/raw-material-prices', '/api/costing', `/api/costing/${ids.run}`, '/api/master/raw-material-price-readiness', '/api/master/source-files/Raw%20Material%20List.xlsx']) {
      const answer = await get(path, 'TECHNICAL_OFFICE_MANAGER');
      assert.equal(answer.status, 403, path);
      assert.match(answer.text, /Costs and material prices are for Costing\./, path);
    }
  });

  it('a Technical Sheet is not opened by the address of its stored file either', async () => {
    for (const role of ['SALES_MANAGER', 'PROCUREMENT_MANAGER', 'FINANCE_MANAGER']) assert.equal((await get(`/api/files/${ids.stored}`, role)).status, 404, role);
    assert.notEqual((await get(`/api/files/${ids.stored}`, 'COSTING_USER')).status, 404, 'found (the test has no file on the disk)');
  });
});
