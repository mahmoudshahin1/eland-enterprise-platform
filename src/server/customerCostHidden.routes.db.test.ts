import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { createCostFixture, type CompanyRecords, type CostFixture } from '../testSupport/customerCostFixture';
import { getPrisma, disconnectPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationById } from './commercialRepository';
import { getAgreementReleaseById, getCommitmentById, getSalesAgreementById, getSalesOrderById } from './commercialCommitmentRepository';
import * as vipView from './vipCustomerProjection';

dotenv.config();

/**
 * R13-18: no route of the application sends a customer one of our internal figures, or another customer's record.
 * The routes are read from the running application itself, so a route added later is called here without anyone adding it to a list.
 * DOORS_OUT=<file> writes what each route answered (for the table of the handoff note).
 */
interface Door { method: string; path: string }
interface Layer { name: string; route?: { path: string | string[]; methods: Record<string, boolean> }; regexp: RegExp & { fast_slash?: boolean }; handle: { stack: Layer[] } }

/** Every route of an Express 4 application, with the path it is mounted on. */
function doorsOf(stack: Layer[], prefix = ''): Door[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const { path, methods } = layer.route;
      return [path].flat().flatMap((p) => Object.keys(methods).map((m) => ({ method: m.toUpperCase(), path: prefix + (p === '/' ? '' : p) })));
    }
    if (layer.name !== 'router') return [];
    const mounted = layer.regexp.fast_slash ? '' : layer.regexp.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
    return doorsOf(layer.handle.stack, prefix + mounted);
  });
}

const FORBIDDEN_NAMES = [
  'materialCost', 'materialCostTotal', 'materialCostCurrency', 'unitCost', 'totalCost', 'manufacturingCost', 'margin', 'marginPercent', 'markup', 'percentageValue',
  'pricingRule', 'pricingRuleId', 'pricingRuleType', 'pricingRuleScope', 'pricingRuleRevision', 'baseSellingPrice', 'discountPercentage', 'freightAtCost', 'costingRunId',
  'costingCalculationId', 'v2CostingCalculationId', 'calculationNumber', 'lineageSnapshot', 'inputSnapshot', 'referenceSnapshot', 'internalNote', 'internalComments',
  'bomStructure', 'bomLines', 'bomVersion', 'rawMaterialCode', 'rawMaterialCost', 'alarmCodes', 'pricingAlarmApprovedCodes',
];

describe('R13-18 a customer never receives a cost, a margin or how a price was made', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  let server: Server;
  let base = '';
  let fixture: CostFixture;
  let doors: Door[] = [];
  const previousVercel = process.env.VERCEL;

  before(async () => {
    // server.ts starts listening by itself unless it runs behind a host that does it.
    process.env.VERCEL = '1';
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    fixture = await createCostFixture(prisma);
    const { app } = await import('../../server');
    doors = doorsOf((app as unknown as { _router: { stack: Layer[] } })._router.stack);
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

  async function call(method: string, path: string, token: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    const type = (res.headers.get('content-type') || '').split(';')[0];
    return { status: res.status, type, text: await readable(type, bytes) };
  }

  /** The words of an answer: a PDF and a workbook are read, not searched as bytes. */
  async function readable(type: string, bytes: Buffer): Promise<string> {
    if (type === 'application/pdf') {
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
      const pages: string[] = [];
      for (let n = 1; n <= pdf.numPages; n += 1) pages.push((await (await pdf.getPage(n)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' '));
      return pages.join('\n');
    }
    if (/spreadsheetml/.test(type)) {
      const xlsx = await import('xlsx');
      const book = xlsx.read(bytes, { type: 'buffer' });
      return book.SheetNames.map((name) => xlsx.utils.sheet_to_csv(book.Sheets[name])).join('\n');
    }
    return bytes.toString('utf8');
  }

  /** What an answer holds that no customer may read: the recognisable values and the field names, in any number format. */
  function leaksIn(text: string): string[] {
    const plain = text.replace(/(\d)[,\s](?=\d{3})/g, '$1');
    const values = [...fixture.forbidden].filter(([, value]) => plain.includes(value)).map(([field]) => `value of ${field}`);
    const names = FORBIDDEN_NAMES.filter((name) => text.includes(`"${name}":`)).map((name) => `field ${name}`);
    return [...values, ...names];
  }

  const mentions = (text: string, company: CompanyRecords) => [company.marker, company.name, company.legacyQuotationNumber].some((word) => text.includes(word));

  /** The ids a path parameter may stand for, chosen by the path so that each route is tried with the records it reads. */
  function idsFor(company: CompanyRecords, name: string, path: string): string[] {
    const i = company.ids;
    if (name === 'lineId') return [i.legacyLine, i.v2Line];
    if (name === 'inquiryId') return [i.legacyInquiry, i.v2Inquiry];
    if (name === 'quotationRevisionId') return [i.legacyQuotation];
    if (name === 'calculationId') return [i.calculation];
    if (/\/quotations\//.test(path) && !/quotation-flow/.test(path)) return [i.legacyQuotation, i.v2Quotation, company.legacyQuotationNumber];
    if (/\/inquiries\/|workbench|quotation-flow|inquiry-lifecycle/.test(path)) return [i.legacyInquiry, i.v2Inquiry];
    if (/commitments/.test(path)) return [i.commitment];
    if (/sales-orders|order-release/.test(path)) return [i.salesOrder];
    if (/sales-agreements/.test(path)) return [i.agreement];
    if (/agreement-releases/.test(path)) return [i.release];
    if (/financial-offers?/.test(path)) return [i.offer];
    if (/costing/.test(path)) return [i.calculation];
    if (name === 'entityType') return ['CommercialInquiry'];
    if (name === 'entityId') return [i.v2Inquiry];
    return [i.v2Inquiry];
  }

  function pathsOf(path: string, company: CompanyRecords): string[] {
    const next = /:(\w+)/.exec(path);
    if (!next) return [path];
    return idsFor(company, next[1], path).flatMap((id) => pathsOf(path.replace(`:${next[1]}`, encodeURIComponent(id)), company));
  }

  /** The live stream never ends its answer; the page route of the application is not an API. */
  const readDoors = () => doors.filter((d) => d.method === 'GET' && !/stream|\*/.test(d.path));

  it('every GET route, with the customer\'s own records: no internal value and no internal field name', async () => {
    assert.ok(readDoors().length > 200, `the routes were read from the application (${readDoors().length})`);
    const leaks: string[] = [];
    const opened = new Set<string>();
    for (const door of readDoors()) {
      for (const path of new Set(pathsOf(door.path, fixture.a))) {
        const answer = await call('GET', path, fixture.a.token);
        const found = leaksIn(answer.text);
        if (answer.status < 400) opened.add(door.path);
        if (process.env.DOORS_OUT && (answer.status < 400 || found.length)) appendFileSync(process.env.DOORS_OUT, `GET ${door.path} -> ${answer.status} ${answer.type} ${answer.text.length} | ${found.join(', ') || 'nothing internal'}\n`);
        if (found.length) leaks.push(`GET ${door.path}: ${found.join(', ')}`);
      }
    }
    assert.deepEqual(leaks, []);
    // The search means nothing if the doors were shut: these are the ones a customer uses.
    for (const path of [
      '/api/inquiries', '/api/inquiries/:id', '/api/inquiries/:id/versions', '/api/inquiries/:id/export', '/api/inquiries/:id/activity', '/api/inquiries/:id/lines/:lineId/costing',
      '/api/quotations', '/api/quotations/:id', '/api/v2/inquiries/:id', '/api/v2/inquiries/:id/quotation', '/api/v2/inquiries/:inquiryId/customer-financial-offer',
      '/api/commercial-commitments', '/api/commercial-commitments/:id', '/api/sales-orders', '/api/sales-orders/:id', '/api/sales-orders/:id/pdf', '/api/sales-orders/customer-tracking',
      '/api/sales-agreements', '/api/sales-agreements/:id', '/api/sales-agreements/:id/releases', '/api/agreement-releases/:id', '/api/customer/inquiries/:id',
      '/api/customer/quotations/:id', '/api/notifications', '/api/technical-office/approved-custom-cables',
    ]) assert.ok(opened.has(path), `${path} answered the customer`);
  });

  it('every GET route, with another customer\'s records: nothing of theirs is sent', async () => {
    const leaks: string[] = [];
    for (const door of readDoors().filter((d) => d.path.includes(':'))) {
      for (const path of new Set(pathsOf(door.path, fixture.b))) {
        const answer = await call('GET', path, fixture.a.token);
        if (mentions(answer.text, fixture.b) || leaksIn(answer.text).length) leaks.push(`GET ${door.path} -> ${answer.status}`);
      }
    }
    assert.deepEqual(leaks, []);
    for (const path of [`/api/quotations/${fixture.b.ids.legacyQuotation}`, `/api/quotations/${fixture.b.legacyQuotationNumber}`, `/api/inquiries/${fixture.b.ids.legacyInquiry}`, `/api/commercial-commitments/${fixture.b.ids.commitment}`, `/api/sales-agreements/${fixture.b.ids.agreement}`]) {
      assert.equal((await call('GET', path, fixture.a.token)).status, 403, path);
    }
  });

  it('VIP customer (exempt by the owner): each door answers exactly what it answered before, Sales-created records included', async () => {
    const { ids, token } = fixture.vip;
    // What every customer was given before R13-18: the stored record, or the old customer rules where a door had them.
    const before = { id: fixture.vip.userId, userType: 'customer', customerId: fixture.vip.customerId, customerCode: fixture.vip.code, customerMasterIds: [fixture.vip.customerId] };
    // Without the margin and discount Sales enters (owner, 24 December): no customer reads those.
    const asJson = (value: unknown) => vipView.withoutSalesTerms(JSON.parse(JSON.stringify(value)));
    const read = async (path: string, key: string) => {
      const answer = await call('GET', path, token);
      assert.equal(answer.status, 200, `${path}: ${answer.text.slice(0, 200)}`);
      return JSON.parse(answer.text)[key];
    };
    const quotation = await getQuotationById(ids.legacyQuotation);
    assert.deepEqual(await read(`/api/quotations/${ids.legacyQuotation}`, 'quotation'), asJson(quotation));
    assert.equal(asJson(quotation).lines[0].pricingSnapshot.materialCost, fixture.forbidden.get('materialCost'), 'their own cost is in it');
    assert.deepEqual(await read(`/api/commercial-commitments/${ids.commitment}`, 'commitment'), asJson(await getCommitmentById(ids.commitment, before)));
    assert.deepEqual(await read(`/api/sales-agreements/${ids.agreement}`, 'agreement'), asJson(await getSalesAgreementById(ids.agreement, before)));
    assert.deepEqual(await read(`/api/agreement-releases/${ids.release}`, 'release'), asJson(await getAgreementReleaseById(ids.release, before)));
    assert.deepEqual(await read(`/api/sales-orders/${ids.salesOrder}`, 'salesOrder'), asJson(vipView.projectSalesOrderForActor(await getSalesOrderById(ids.salesOrder, before), before)));
    const listed = ((await read('/api/quotations', 'quotations')) as Array<{ id: string; materialCostTotal: string }>).find((q) => q.id === ids.legacyQuotation);
    assert.equal(listed?.materialCostTotal, fixture.forbidden.get('materialCostTotal'));
    const events = (await read(`/api/inquiries/${ids.legacyInquiry}/activity`, 'events')) as Array<{ newValue?: unknown }>;
    assert.ok(events.some((event) => event.newValue), 'the stored values are still there');
  });

  it('VIP customer: another company\'s records stay closed', async () => {
    for (const path of [`/api/quotations/${fixture.a.ids.legacyQuotation}`, `/api/inquiries/${fixture.a.ids.legacyInquiry}`, `/api/commercial-commitments/${fixture.a.ids.commitment}`, `/api/sales-agreements/${fixture.a.ids.agreement}`, `/api/sales-orders/${fixture.a.ids.salesOrder}`]) {
      const answer = await call('GET', path, fixture.vip.token);
      assert.equal(answer.status, 403, path);
      assert.equal(mentions(answer.text, fixture.a) || leaksIn(answer.text).length > 0, false, path);
    }
  });

  it('an ordinary customer does not become VIP by what they send', async () => {
    const { ids, token } = fixture.a;
    const claims = 'vip=true&vipCustomer=true&processCode=VIP_FAST_TRACK&process=VIP_FAST_TRACK&inquiryProcessCode=VIP_FAST_TRACK&defaultInquiryProcessCode=VIP_FAST_TRACK';
    for (const path of [`/api/quotations/${ids.legacyQuotation}`, '/api/quotations', `/api/commercial-commitments/${ids.commitment}`, `/api/inquiries/${ids.legacyInquiry}`]) {
      const answer = await call('GET', `${path}?${claims}`, token);
      assert.equal(answer.status, 200, path);
      assert.deepEqual(leaksIn(answer.text), [], path);
    }
    const change = { customerReference: 'REF-V', vipCustomer: true, defaultInquiryProcessCode: 'VIP_FAST_TRACK', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' } };
    assert.deepEqual(leaksIn((await call('PATCH', `/api/inquiries/${ids.legacyInquiry}`, token, change)).text), []);
    assert.deepEqual(leaksIn((await call('GET', `/api/quotations/${ids.legacyQuotation}`, token)).text), []);
    assert.equal((await getPrisma()!.customer.findUniqueOrThrow({ where: { id: fixture.a.customerId } })).defaultInquiryProcessCode, 'STANDARD_WORKFLOW');
  });

  it('what the customer is offered stays: the prices, the currency and the description', async () => {
    const quotation = JSON.parse((await call('GET', `/api/quotations/${fixture.a.ids.legacyQuotation}`, fixture.a.token)).text).quotation;
    assert.deepEqual([quotation.sellingPrice, quotation.currency, quotation.quotationNumber], [fixture.offered.legacyTotal, 'USD', fixture.a.legacyQuotationNumber]);
    assert.deepEqual(quotation.lines[0].pricingSnapshot, { unitSellingPrice: fixture.offered.legacyUnit, finalSellingPrice: fixture.offered.legacyTotal, currency: 'USD' });
    assert.ok(quotation.lines[0].itemDescription.includes(fixture.a.marker));
    const inquiry = JSON.parse((await call('GET', `/api/inquiries/${fixture.a.ids.v2Inquiry}`, fixture.a.token)).text).inquiry;
    assert.deepEqual([inquiry.lines[0].commercialUnitPrice, inquiry.lines[0].commercialLineTotal, inquiry.lines[0].commercialPricingState], [Number(fixture.offered.v2Unit), Number(fixture.offered.v2Total), 'PRICED']);
    const order = JSON.parse((await call('GET', `/api/sales-orders/${fixture.a.ids.salesOrder}`, fixture.a.token)).text).salesOrder;
    assert.deepEqual([order.lines[0].unitPrice, order.lines[0].lineAmount], [fixture.offered.legacyUnit, fixture.offered.legacyTotal]);
  });

  it('an internal reader receives exactly what the server reads, every field of it', async () => {
    const actor = { id: 'staff', userType: 'internal', roles: ['SALES_MANAGER'] };
    const asJson = (value: unknown) => JSON.parse(JSON.stringify(value));
    const { ids } = fixture.a;
    const read = async (path: string, key: string) => {
      const answer = await call('GET', path, fixture.staff.SALES_MANAGER);
      assert.equal(answer.status, 200, `${path}: ${answer.text.slice(0, 200)}`);
      return JSON.parse(answer.text)[key];
    };
    assert.deepEqual(await read(`/api/quotations/${ids.legacyQuotation}`, 'quotation'), asJson(await getQuotationById(ids.legacyQuotation)));
    assert.deepEqual(await read(`/api/commercial-commitments/${ids.commitment}`, 'commitment'), asJson(await getCommitmentById(ids.commitment, actor)));
    assert.deepEqual(await read(`/api/sales-agreements/${ids.agreement}`, 'agreement'), asJson(await getSalesAgreementById(ids.agreement, actor)));
    assert.deepEqual(await read(`/api/sales-orders/${ids.salesOrder}`, 'salesOrder'), asJson(await getSalesOrderById(ids.salesOrder, actor)));
    const v2 = await read(`/api/v2/inquiries/${ids.v2Inquiry}/quotation`, 'quotation');
    assert.equal(v2.lines[0].pricingSnapshot.materialCost, fixture.forbidden.get('materialCost'));
  });

  it('what a customer\'s own changes answer holds nothing internal, whether the change is accepted or not', async () => {
    const { ids, token } = fixture.a;
    const legacy = `/api/inquiries/${ids.legacyInquiry}`;
    const v2 = `/api/inquiries/${ids.v2Inquiry}`;
    const drums = { rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 1000 }] };
    const requests: Array<[string, string, unknown]> = [
      ['POST', `/api/quotations/${ids.legacyQuotation}/commitments`, {}],
      ['POST', '/api/commercial-commitments', { quotationId: ids.v2Quotation }],
      ['POST', `/api/v2/inquiries/${ids.v2Inquiry}/quotation/customer-decision`, { decision: 'CLARIFICATION', reason: 'Please confirm the delivery.' }],
      ['POST', `/api/v2/inquiries/${ids.v2Inquiry}/calculate`, {}],
      ['POST', `${legacy}/calculate-cost`, {}],
      ['POST', `${legacy}/lines/${ids.legacyLine}/calculate-cost`, {}],
      ['PATCH', `${legacy}/lines/${ids.legacyLine}`, { notes: 'Changed by the customer' }],
      ['POST', `${v2}/lines/${ids.v2Line}/drum-schedule/confirm`, { drumSchedule: drums }],
      ['POST', `${v2}/lines/${ids.v2Line}/drum-schedule/auto-optimize`, {}],
      ['POST', `${v2}/lines/${ids.v2Line}/duplicate`, {}],
      ['POST', `${legacy}/lines`, { cableDescription: 'Another cable', requestedQuantity: 1, requestedLengthMeters: 100 }],
      ['PATCH', v2, { customerReference: 'REF-2' }],
      ['POST', `${v2}/send-to-sales`, {}],
      ['POST', `${v2}/submit`, {}],
      ['POST', `${v2}/copy`, {}],
      ['POST', `${v2}/new-version`, {}],
      ['POST', `${legacy}/revisions`, { reason: 'Quantities changed' }],
      ['POST', `${legacy}/approve`, {}],
      ['POST', `${legacy}/cancel`, { reason: 'The project stopped.' }],
    ];
    const leaks: string[] = [];
    let accepted = 0;
    for (const [method, path, body] of requests) {
      const answer = await call(method, path, token, body);
      if (answer.status < 400) accepted += 1;
      const found = leaksIn(answer.text);
      if (process.env.DOORS_OUT) appendFileSync(process.env.DOORS_OUT, `${method} ${path} -> ${answer.status} | ${found.join(', ') || 'nothing internal'} ${answer.status >= 400 ? answer.text.slice(0, 160) : ''}\n`);
      if (found.length) leaks.push(`${method} ${path}: ${found.join(', ')}`);
    }
    assert.deepEqual(leaks, []);
    assert.ok(accepted >= 6, `enough of the changes were accepted to be worth searching (${accepted})`);
  });

  it('an account without a session, or no account at all, receives no record', async () => {
    const answer = await call('GET', `/api/quotations/${fixture.a.ids.legacyQuotation}`, 'not-a-token');
    assert.equal(answer.status, 401);
    assert.deepEqual(leaksIn(answer.text), []);
  });
});
