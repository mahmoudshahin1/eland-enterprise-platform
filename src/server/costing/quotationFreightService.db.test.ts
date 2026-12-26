/** D8 on the database: the freight Costing enters is one line of the quotation and reaches the offer and the Sales Order once. */
import { listInquiryActivity, updateInquiry } from '../commercialRepository';
import { commercialRecordFor } from '../bomAccess';
import { copyInquiryAsNew } from '../inquiryPortalLifecycleRepository';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { getCostingPreview } from '../costingPreviewService';
import { QuotationFlowError, runQuotationFlowAction } from '../quotationFlowService';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { buildCurrentCommercialOfferDocument, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from '../v2QuotationRepository';
import { getSalesOrderById, listSalesOrders } from '../commercialCommitmentRepository';
import { copyInquiryToNewVersion } from '../inquiryPortalLifecycleRepository';
import { buildSalesOrderDocument } from '../../domain/salesOrderDocument';
import { quotationFreightTotal } from '../../domain/costing/quotationFreight';
import { CONTAINER_STUDY_STAMP_KEY, loadFingerprintLines, technicalDrumFingerprint } from '../technicalContainerStamp';
import { setQuotationFreight } from './quotationFreightService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('the freight of a quotation at Costing', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `FR${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters;
  const port = `PT${stamp.toUpperCase()}`;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
  });
  after(async () => {
    const prisma = getPrisma()!;
    await prisma.shippingCostRate.deleteMany({ where: { destinationPortCode: port } });
    await prisma.destinationPort.deleteMany({ where: { code: port } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  async function withPlan(name: string, containers = 2, cables = 2) {
    const prisma = getPrisma()!;
    const line = { materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] };
    const { inquiryId } = await quotationWithCosting(stamp, name, Array.from({ length: cables }, () => line), people as never);
    const { commercialMetadata } = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    const fingerprint = technicalDrumFingerprint(await loadFingerprintLines(prisma, inquiryId));
    const stampOf = { inquiryId, fingerprint, calculatedAt: new Date().toISOString(), calculatedBy: 'x', plan: { containerTypeCode: '40HQ', containers, selected: false } };
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { ...(commercialMetadata as object), inquiryProcessSource: 'CREATED_BY_SALES', ...(containers ? { [CONTAINER_STUDY_STAMP_KEY]: stampOf } : {}) } } });
    return inquiryId;
  }
  const freightOf = async (id: string) => (await getCostingPreview(id, people.costing)).freight!;
  const refused = async (work: Promise<unknown>, code: string, words: RegExp) => {
    const err = await work.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof QuotationFlowError, `refused with ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    assert.match(err.message, words);
  };

  it('one line for two cables, then in the offer and the order once, with no cable price moved', async () => {
    const prisma = getPrisma()!;
    const id = await withPlan('PATH');
    const before1 = await getCostingPreview(id, people.costing);
    assert.deepEqual([before1.freight!.containers, before1.freight!.total], [[{ type: '40HQ', count: 2 }], null]);
    assert.match(before1.freight!.note!, /not known yet/);
    assert.deepEqual(await setQuotationFreight(id, { mode: 'CONTAINERS', rates: { '40HQ': '1500' } }, people.costing), { total: 3000 });
    const after1 = await getCostingPreview(id, people.costing);
    assert.deepEqual([after1.freight!.total, after1.freight!.note, after1.total], [3000, null, before1.total]);
    assert.deepEqual(after1.lines.map((l) => l.lineTotal), before1.lines.map((l) => l.lineTotal));
    assert.equal(await prisma.auditEvent.count({ where: { entityId: id, action: 'QUOTATION_FREIGHT_SET' } }), 1);

    await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    await refused(setQuotationFreight(id, { mode: 'NONE' }, people.costing), 'INVALID_STATE', /./);
    await createV2QuotationDraft(id, people.sales, {});
    await persistV2QuotationPricing(id, people.sales, {});
    await issueV2Quotation(id, people.sales);
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: id, isCurrent: true } });
    const offer = (await buildCurrentCommercialOfferDocument(quotation.id, people.sales))!;
    assert.deepEqual([offer.shipmentTotal, offer.productsTotal, offer.grandTotal], [3000, Number(quotation.sellingPrice), Math.round((Number(quotation.sellingPrice) + 3000) * 100) / 100]);

    const made: string[] = [];
    const order = async (inquiryId: string, n: number) => {
      const row = await prisma.epcSalesOrder.create({ data: { salesOrderNumber: `SO-${stamp}-${n}`, inquiryId, customerId: `C-${stamp}`, customerName: 'C', currency: 'USD', status: 'CONFIRMED', orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', createdAt: new Date(Date.now() + n * 1000) } as never });
      made.push(row.id);
      return row.id;
    };
    const freightsOf = async () => Promise.all(made.map(async (oid) => (await getSalesOrderById(oid, people.sales) as { freightTotal: number | null }).freightTotal));
    await order(id, 1);
    await order(id, 2);
    const next = await prisma.commercialInquiry.create({ data: { inquiryNumber: `INQ-${stamp}-PATH-V2`, customerId: `C-${stamp}`, customerName: 'C', inquiryGroupKey: `INQ-${stamp}-PATH`, versionNo: 2, currency: 'USD', commercialMetadata: (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id } })).commercialMetadata as object } });
    await order(next.id, 3);
    assert.deepEqual(await freightsOf(), [3000, null, null], 'the first order carries it whole, once for all versions');
    const doc = buildSalesOrderDocument({ ...(await getSalesOrderById(made[0], people.sales)), lines: [{ lineNumber: 1, itemDescription: 'Cable', quantity: 1, unitPrice: 1000, lineAmount: 1000 }] } as never, { printedBy: 'x', printedAt: new Date() });
    assert.deepEqual(doc.commercial.filter((f) => /Total|Freight/.test(f.label)).map((f) => f.value), ['1,000.00', '3,000.00', '4,000.00']);
    const listed = (await listSalesOrders(people.sales)).filter((o) => made.includes(o.id)) as unknown as Array<{ id: string; freightTotal: number }>;
    assert.equal(listed.reduce((n, o) => n + Number(o.freightTotal ?? 0), 0), 3000, 'the list charges it once too');
    await prisma.epcSalesOrder.update({ where: { id: made[0] }, data: { status: 'CANCELLED' } });
    assert.deepEqual(await freightsOf(), [3000, 3000, null], 'cancelled: the next one carries it, and the cancelled one still reads as it was');
    await prisma.epcSalesOrder.deleteMany({ where: { id: { in: made } } });
    assert.doesNotMatch(JSON.stringify(await listInquiryActivity(id, people.sales)), /QUOTATION_FREIGHT|1500/, 'Sales does not read the rates');
    const asSales = commercialRecordFor(people.sales, { commercialMetadata: (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id } })).commercialMetadata }) as { commercialMetadata: Record<string, unknown> };
    assert.deepEqual(asSales.commercialMetadata.quotationFreight, { mode: 'AMOUNT', currency: 'USD', containers: [], total: 3000 });
  });

  it('without a plan: one amount, none, or taken away; a changed plan and a new version are said', async () => {
    const prisma = getPrisma()!;
    const id = await withPlan('AMOUNT', 0, 1);
    await refused(setQuotationFreight(id, { mode: 'CONTAINERS', rates: {} }, people.costing), 'VALIDATION_FAILED', /no container plan/);
    await setQuotationFreight(id, { mode: 'AMOUNT', amount: '750.5' }, people.costing);
    assert.equal((await freightOf(id)).total, 750.5);
    await setQuotationFreight(id, { mode: 'NONE' }, people.costing);
    assert.deepEqual([(await freightOf(id)).total, (await freightOf(id)).note], [0, null]);
    await setQuotationFreight(id, { mode: 'CLEAR' }, people.costing);
    assert.equal((await freightOf(id)).total, null);
    for (const who of [people.sales, people.engineer]) await refused(setQuotationFreight(id, { mode: 'NONE' }, who), 'FORBIDDEN', /Costing/);

    const planned = await withPlan('CHANGE', 2, 1);
    await setQuotationFreight(planned, { mode: 'CONTAINERS', rates: { '40HQ': 100 } }, people.costing);
    const meta = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: planned } })).commercialMetadata as Record<string, any>;
    meta[CONTAINER_STUDY_STAMP_KEY].plan.containers = 3;
    await prisma.commercialInquiry.update({ where: { id: planned }, data: { commercialMetadata: meta } });
    assert.match((await freightOf(planned)).note!, /containers changed/);
    await runQuotationFlowAction(planned, { action: 'costing_complete' }, people.costing);
    const copy = await copyInquiryToNewVersion(planned, people.sales, { mode: 'STAFF' });
    const next = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: (copy as { id: string }).id } });
    assert.equal(quotationFreightTotal(next.commercialMetadata, 'USD'), 200, 'a new version keeps the freight; Costing is told where it came from');
  });

  it('only Costing\'s own step writes it: a header save neither changes nor erases it, and a new quotation starts without it', async () => {
    const prisma = getPrisma()!;
    const id = await withPlan('SAVE', 2, 1);
    const old = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id } })).commercialMetadata as Record<string, unknown>;
    await setQuotationFreight(id, { mode: 'AMOUNT', amount: '500' }, people.costing);
    await updateInquiry(id, { commercialMetadata: old } as never, people.costing);
    assert.equal((await freightOf(id)).total, 500, 'an older page saved its own copy');
    await updateInquiry(id, { commercialMetadata: { ...old, quotationFreight: { mode: 'AMOUNT', currency: 'USD', total: 1, containers: [] } } } as never, people.costing);
    assert.equal((await freightOf(id)).total, 500);
    const copy = await copyInquiryAsNew(id, people.sales);
    assert.equal(quotationFreightTotal((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: copy.id } })).commercialMetadata), null);
    await prisma.commercialInquiry.delete({ where: { id: copy.id } });
  });

  it('offers the rate of Shipping Rates for the destination and incoterm', async () => {
    const prisma = getPrisma()!;
    const id = await withPlan('RATE', 1, 1);
    await prisma.incoterm.upsert({ where: { code: 'CIF' }, update: {}, create: { code: 'CIF', name: 'CIF' } });
    await prisma.containerType.upsert({ where: { code: '40HQ' }, update: {}, create: { code: '40HQ', description: '40HQ' } });
    await prisma.destinationPort.create({ data: { code: port, name: `Port ${stamp}`, countryCode: 'EG' } as never });
    await prisma.shippingCostRate.create({ data: { destinationPortCode: port, incotermCode: 'CIF', containerTypeCode: '40HQ', rateAmount: 1234.5, currencyCode: 'USD', effectiveFrom: new Date('2026-01-01') } });
    const { commercialMetadata } = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id } });
    await prisma.commercialInquiry.update({ where: { id }, data: { incoterms: 'CIF', commercialMetadata: { ...(commercialMetadata as object), deliveryDestination: `port ${stamp}` } } });
    const f = await freightOf(id);
    assert.deepEqual([f.knownRates, f.total], [{ '40HQ': 1234.5 }, null], 'offered, never charged before Costing saves it');
  });
});
