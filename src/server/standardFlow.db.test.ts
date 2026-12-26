import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { QuotationFlowError, getQuotationFlow, runQuotationFlowAction } from './quotationFlowService';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { approveV2Quotation, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing, recordCustomerQuotationDecision, returnV2Quotation, reviseV2Quotation } from './v2QuotationRepository';
import { approvalWaitingInquiryIds } from './salesApprovalQueue';
import { salesPricingApprovalFor } from './salesPricingApproval';
import { asAlarmCodeArray } from '../domain/pricingAlarms';
import { priceQuotation } from './commercialPricingRepository';
import { approveAndReleaseQuotation, approveCommercialQuotation } from './commercialCommitmentRepository';
import { getCostingPreview } from './costingPreviewService';
import { withoutSalesTerms } from './vipCustomerProjection';
import { onlyMySalesOrders } from './mySalesOrders';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/** The ordinary quotation flow as the owner approved it on 24 December: what Sales sends, and the way back to Costing. */
describe('Standard quotation flow', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SF${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.otherSales = await testPerson(stamp, 'sales2', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.salesManager = await testPerson(stamp, 'salesmgr', 'SALES_MANAGER');
    await joinSalesTeam(stamp, people.salesManager, 'LOCAL');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.epcSalesOrder.deleteMany({ where: { quotation: { inquiry: { inquiryNumber: { startsWith: `INQ-${stamp}` } } } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  async function emptyQuotation(name: string, files: Array<{ fileName: string; visibility?: string }>) {
    const inquiry = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${name}`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: `INQ-${stamp}-${name}`, createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessSource: 'CREATED_BY_SALES' },
        attachments: { create: files.map((f) => ({ mimeType: 'text/plain', byteSize: 2, content: Buffer.from('4x'), ...f })) },
      },
    });
    return inquiry.id;
  }
  const send = (id: string) => runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);

  it('Sales sends with the customer file; without a file the server refuses', async () => {
    const sent = await send(await emptyQuotation('FILES', [{ fileName: 'BOQ.txt' }]));
    assert.equal(sent.stage, 'TECHNICAL_OFFICE');
    await assert.rejects(send(await emptyQuotation('NOTHING', [])), /Attach the customer's request \(a file or the pasted text\)/);
  });

  it('the Technical Office cannot release a quotation that still has no cable', async () => {
    const id = await emptyQuotation('NOCABLE', [{ fileName: 'BOQ.txt' }]);
    await send(id);
    await runQuotationFlowAction(id, { action: 'take' }, people.engineer);
    await assert.rejects(runQuotationFlowAction(id, { action: 'release' }, people.engineer), /Add at least one cable before you release/);
  });

  it('a new version of a files-only quotation keeps its files, an internal one still internal and not shown to the customer, and can be sent', async () => {
    const id = await emptyQuotation('COPY', [{ fileName: 'BOQ.txt' }, { fileName: 'our-notes.txt', visibility: 'INTERNAL' }]);
    await send(id);
    await runQuotationFlowAction(id, { action: 'take' }, people.engineer);
    await runQuotationFlowAction(id, { action: 'return_to_sales', comment: 'The voltage is missing' }, people.engineer);
    const next = await copyInquiryToNewVersion(id, people.sales, { mode: 'STAFF' });
    const files = await getPrisma()!.commercialInquiryAttachment.findMany({ where: { inquiryId: next.id } });
    assert.deepEqual(files.map((f) => [f.fileName, Buffer.from(f.content!).toString()]), [['BOQ.txt', '4x'], ['our-notes.txt', '4x']]);
    assert.deepEqual(files.map((f) => f.visibility), ['SALES_AND_CUSTOMER', 'INTERNAL']);
    assert.equal((await send(next.id)).stage, 'TECHNICAL_OFFICE');
  });

  it('a missing BOM added later: Sales sends it back to Costing, the old price and approval go, and the offer is issued on the new cost', async () => {
    const prisma = getPrisma()!;
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'BACK',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.noBomMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'x' }, people.sales), QuotationFlowError, 'not before Costing done');
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales);
    await persistV2QuotationPricing(inquiryId, people.sales);
    const reason = { alarmApprovalReason: 'Agreed with the customer' };
    await assert.rejects(approveV2Quotation(inquiryId, people.salesManager, reason), /Line 2: material cost/);
    const unpriced = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId } });
    await assert.rejects(approveAndReleaseQuotation(unpriced.id, { fulfillmentType: 'DIRECT_ORDER' }, people.salesManager), /Fix line 2 first/, 'no order around the issue');
    await assert.rejects(approveCommercialQuotation(unpriced.id, { fulfillmentType: 'DIRECT_ORDER' }, people.salesManager), /Fix line 2 first/, 'nor through the older approval and commitment');
    assert.ok((await getQuotationFlow(inquiryId, people.sales)).availableActions.includes('return_to_costing'));

    await prisma.cableBomLine.create({ data: { cableMaterialNumber: m.noBomMaterial, rawMaterialCode: m.rawMaterials[0], consumption: 2.69, processStage: 'CONDUCTOR', uom: 'kg', bomVersion: 1, sourceBatch: stamp } });
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'return_to_costing' }, people.sales), /comment|say|why/i);
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'BOM added' }, people.engineer), /Only Sales/);
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'BOM added' }, people.otherSales), /send the quotation back to Costing/, 'as Price: its owner or a Sales manager');
    assert.ok(!(await getQuotationFlow(inquiryId, people.otherSales)).availableActions.includes('return_to_costing'));
    const back = await runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'The BOM of line 2 is in' }, people.sales);
    assert.equal(back.stage, 'COSTING');
    assert.equal(await prisma.commercialQuotation.count({ where: { inquiryId } }), 0, 'the draft made on the old cost is gone');

    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[1] } });
    assert.deepEqual(line.alarmCodes, []);
    await createV2QuotationDraft(inquiryId, people.sales);
    await persistV2QuotationPricing(inquiryId, people.sales);
    await approveV2Quotation(inquiryId, people.salesManager, reason);
    assert.ok((await issueV2Quotation(inquiryId, people.sales)).issuedAt);
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'again' }, people.sales), /already issued/);

    const whereNow = async () => (await getQuotationFlow(inquiryId, people.sales)).whereNow;
    assert.equal(await whereNow(), 'Offer issued · waiting for the customer');
    assert.ok(!(await getQuotationFlow(inquiryId, people.sales)).availableActions.includes('return_to_costing'), 'not offered once the customer has an offer');
    await reviseV2Quotation(inquiryId, people.sales);
    assert.equal(await whereNow(), 'With Sales · offer being revised');
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'again' }, people.sales), /already issued/, 'the customer has the first offer');
    await persistV2QuotationPricing(inquiryId, people.sales);
    await approveV2Quotation(inquiryId, people.salesManager, reason);
    await issueV2Quotation(inquiryId, people.sales);
    const record = { decision: 'ACCEPT', customerReference: 'PO-1', customerDecisionDate: new Date().toISOString().slice(0, 10), note: null, reason: null, recordedByUserId: people.sales.id, recordedByName: people.sales.name, recordedAt: '' };
    await recordCustomerQuotationDecision(inquiryId, people.sales, { decision: 'ACCEPT' }, { onBehalf: { record, attachment: null } as never });
    assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId, status: 'DRAFT' } }), 1);
    assert.equal(await whereNow(), 'Offer accepted by the customer', 'the prepared draft order is not the Sales Order');
  });

  it('back to Costing, then the Technical Office changes the drums and adds a cable: the new offer follows, with the margin and discount kept', async () => {
    const prisma = getPrisma()!;
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(stamp, 'DRUMS', [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const draft = await createV2QuotationDraft(inquiryId, people.sales);
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 20, lines: [{ lineId: draft.lines[0].id, discountPercent: 5 }] } });
    await runQuotationFlowAction(inquiryId, { action: 'return_to_costing', comment: 'The drums change' }, people.sales);
    await runQuotationFlowAction(inquiryId, { action: 'costing_return_to_technical_office', comment: 'Three drums, and a second cable' }, people.costing);
    await runQuotationFlowAction(inquiryId, { action: 'take' }, people.engineer);
    const saved = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const rows = [{ drumCode: m.drums.large, noOfDrums: 3, cuttingLengthM: 1000 }];
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { drumSchedule: { ...(saved.drumSchedule as object), rows }, requestedQuantity: 3, requestedLengthMeters: 3000 } });
    const second = await prisma.commercialInquiryLine.create({ data: { inquiryId, lineNumber: 2, cableDescription: 'second', materialNumber: m.material, requestedQuantity: 1, requestedLengthMeters: 1000 } });
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer), /Before you release: save the Cutting & Drums of line 2\./, 'the server asks for the drums');
    await prisma.commercialInquiryLine.update({ where: { id: second.id }, data: { drumSchedule: { ...(saved.drumSchedule as object), rows: [{ ...rows[0], noOfDrums: 1 }] } } });
    await runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer);
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const again = await createV2QuotationDraft(inquiryId, people.sales);
    const lines = [...again.lines].sort((a, b) => a.lineNumber - b.lineNumber);
    assert.deepEqual(lines.map((l) => Number(l.plannedLengthM)), [3000, 1000]);
    assert.deepEqual([Number(again.salesMarginPercent), Number(lines[0].salesDiscountPercent), lines[1].salesDiscountPercent], [20, 5, null]);
    const kept = async (id: string) => ((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id } })).commercialMetadata as Record<string, unknown>).keptSalesPriceTerms;
    assert.ok(await kept(inquiryId));
    assert.equal((await kept((await copyInquiryToNewVersion(inquiryId, people.sales, { mode: 'STAFF' })).id)) ?? null, null, 'a new version starts without them');
    assert.equal(await prisma.auditEvent.count({ where: { entityId: draft.id, action: 'DELETE' } }), 1, 'the removed draft stays in the audit log');
  });

  it('no active Costing Estimate Setting: Costing done goes on, and the price needs a reasoned approval', async () => {
    const prisma = getPrisma()!;
    const active = await prisma.costingEstimateSetting.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    const ids = active.map((r) => r.id);
    const { inquiryId } = await quotationWithCosting(stamp, 'NOSET', [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer });
    await prisma.costingEstimateSetting.updateMany({ where: { id: { in: ids } }, data: { status: 'INACTIVE' } });
    try {
      const preview = await getCostingPreview(inquiryId, people.costing);
      assert.deepEqual([preview.costingDoneWouldPass, preview.lines[0].blocker, preview.lines[0].notCostedCode], [true, null, 'NO_SETTINGS']);
      await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    } finally {
      await prisma.costingEstimateSetting.updateMany({ where: { id: { in: ids } }, data: { status: 'ACTIVE' } });
    }
    const line = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId } });
    assert.ok((line.alarmCodes as string[]).includes('ESTIMATE_SETTINGS_MISSING'));
    await createV2QuotationDraft(inquiryId, people.sales);
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 20 } });
    await assert.rejects(approveV2Quotation(inquiryId, people.salesManager), /reason/);
  });

  it('a new price clears the reason written for the earlier alarms, and a 100% discount cannot be approved', async () => {
    const { inquiryId } = await quotationWithCosting(stamp, 'REASON', [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales);
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 40, discountPercent: 20 } });
    await approveV2Quotation(inquiryId, people.salesManager, { alarmApprovalReason: 'twenty is agreed' });
    assert.equal(await getPrisma()!.userNotification.count({ where: { eventCode: 'SALES_PRICING_APPROVED', entityId: inquiryId, userAccountId: people.sales.id! } }), 1, 'the owner hears that the offer can be issued');
    assert.equal(await getPrisma()!.emailOutbox.count({ where: { eventCode: 'SALES_PRICING_APPROVED', entityId: inquiryId } }), 1);
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 40, discountPercent: 30 } });
    const row = await getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId } });
    assert.deepEqual([row.pricingAlarmApprovalReason, row.pricingAlarmApprovedCodes, row.quotationApprovedAt], [null, null, null]);
    await priceQuotation(row.id, { requestedDiscountPercentage: 60 }, people.sales);
    const legacy = await getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId }, include: { lines: true } });
    assert.deepEqual([Number(legacy.salesMarginPercent), Number(legacy.salesDiscountPercent), legacy.lines[0].alarmCodes], [40, 60, ['DISCOUNT_ABOVE_LIMIT', 'PRICE_BELOW_COST']], 'the older Price route keeps the same rule');
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 40, discountPercent: 100 } });
    await assert.rejects(approveV2Quotation(inquiryId, people.salesManager), /^Error: Fix line 1 first: /);
  });

  it('My Orders: the orders of quotations the Sales user owns (any version), and their own without a quotation', async () => {
    const prisma = getPrisma()!;
    const own = await emptyQuotation('MINE', [{ fileName: 'BOQ.txt' }]);
    await send(own);
    const theirs = await prisma.commercialInquiry.create({ data: { inquiryNumber: `INQ-${stamp}-OTHER`, customerId: `C-${stamp}`, customerName: 'x', inquiryGroupKey: `INQ-${stamp}-OTHER`, createdBy: people.otherSales.name } });
    const orders = [
      { salesOrderNumber: '1', inquiryId: own, createdBy: people.salesManager.name },
      { salesOrderNumber: '2', inquiryId: theirs.id, createdBy: people.sales.name },
      { salesOrderNumber: '3', inquiryId: null, createdBy: people.sales.name },
      { salesOrderNumber: '4', inquiryId: null, createdBy: people.otherSales.name },
    ];
    assert.deepEqual((await onlyMySalesOrders(orders, people.sales)).map((o) => o.salesOrderNumber), ['1', '3']);
    assert.deepEqual((await onlyMySalesOrders(orders, people.otherSales)).map((o) => o.salesOrderNumber), ['2', '4']);
  });

  it('margin and discount: for all cables and for one, saved with the price, kept on Price again, and checked', async () => {
    const prisma = getPrisma()!;
    const line = { materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] };
    const { inquiryId } = await quotationWithCosting(stamp, 'TERMS', [line, line], { sales: people.sales, engineer: people.engineer });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const draft = await createV2QuotationDraft(inquiryId, people.sales);
    const [one, two] = [...draft.lines].sort((a, b) => a.lineNumber - b.lineNumber);
    const read = async () => {
      const q = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: draft.id }, include: { lines: { orderBy: { lineNumber: 'asc' }, include: { pricingSnapshot: true } } } });
      const freight = q.lines.map((l) => Number(l.pricingSnapshot?.freightAtCost ?? 0));
      return { q, price: q.lines.map((l, i) => Number(l.sellingPrice) - freight[i]) };
    };
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 0 } });
    const cost = (await read()).price[0];

    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 20, discountPercent: 10, lines: [{ lineId: two.id, marginPercent: 50, discountPercent: 0 }] } });
    const priced = await read();
    assert.ok(Math.abs(priced.price[0] - (cost / 0.8) * 0.9) < 0.01, 'line 1 follows all cables');
    assert.ok(Math.abs(priced.price[1] - cost / 0.5) < 0.01, 'line 2 has its own');
    assert.deepEqual([Number(priced.q.salesMarginPercent), Number(priced.q.salesDiscountPercent), Number(priced.q.lines[1].salesMarginPercent), Number(priced.q.lines[1].salesDiscountPercent), priced.q.lines[0].salesMarginPercent], [20, 10, 50, 0, null]);
    assert.ok(Math.abs(Number(priced.q.sellingPrice) - priced.q.lines.reduce((s, l) => s + Number(l.sellingPrice), 0)) < 0.01);
    assert.ok(!priced.q.lines.some((l) => (l.alarmCodes as string[]).includes('FALLBACK_0PCT_MARGIN')), 'the margin was entered, so no missing-rule alarm');

    const forVip = JSON.stringify(withoutSalesTerms(JSON.parse(JSON.stringify(priced.q))));
    assert.doesNotMatch(forVip, /salesMargin|salesDiscount|percentageValue|discountPercentage|discountAmount|entered by Sales/, 'a VIP reader gets neither, the price snapshot included');
    assert.match(forVip, /"finalSellingPrice"/);

    await persistV2QuotationPricing(inquiryId, people.sales);
    assert.deepEqual((await read()).price, priced.price, 'Price again keeps them');

    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 5, discountPercent: 20, lines: [{ lineId: one.id, discountPercent: 0 }] } });
    const above = (await read()).q;
    assert.match(JSON.stringify(above), /Requested discount/, 'the engine writes the discount in its reason');
    const vipReads = (q: object) => JSON.stringify(withoutSalesTerms(JSON.parse(JSON.stringify(q))));
    assert.doesNotMatch(vipReads(above), /Requested discount|gross margin/i);
    assert.doesNotMatch(vipReads({ quotations: [{ pricingAlarmApprovalReason: '20% is agreed' }] }), /agreed/, 'terms on a line only, sent without the lines');
    const codes = (await read()).q.lines.map((l) => (l.alarmCodes as string[]).filter((c) => /DISCOUNT|BELOW/.test(c)));
    assert.deepEqual(codes, [[], ['DISCOUNT_ABOVE_LIMIT', 'PRICE_BELOW_COST']]);
    await assert.rejects(approveV2Quotation(inquiryId, people.salesManager), /reason|alarm/i, 'above the limit: a reasoned approval');

    await assert.rejects(persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 120 } }), /Margin % must be a number from 0 to 99/);
    await assert.rejects(persistV2QuotationPricing(inquiryId, people.sales, { terms: { lines: [{ lineId: 'x' }] } }), /not on this quotation/);
    await assert.rejects(persistV2QuotationPricing(inquiryId, people.costing, { terms: { marginPercent: 1 } }));
    assert.equal(Number((await read()).q.salesMarginPercent), 5, 'a refused Price saves nothing');
  });

  it('within the limits Sales issues alone; above them, below cost or with an alarm a Sales manager approves', async () => {
    const prisma = getPrisma()!;
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(stamp, 'LIMITS', [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales, {});
    const read = () => prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true }, include: { lines: true } });
    const price = (marginPercent: number, discountPercent: number, by = people.sales) => persistV2QuotationPricing(inquiryId, by, { terms: { marginPercent, discountPercent } });
    const bells = () => prisma.userNotification.count({ where: { eventCode: 'SALES_PRICING_APPROVAL_WAITING', entityId: inquiryId, userAccountId: people.salesManager.id } });
    const queued = async () => (await approvalWaitingInquiryIds(people.salesManager)).includes(inquiryId);

    // At the limit: no manager, no bell, no queue.
    await price(30, 15);
    let q = await read();
    assert.equal(q.commercialPricingStatus, 'PRICING_APPROVED');
    assert.match(String(q.quotationApprovedBy), /within the limits/);
    assert.deepEqual([await bells(), await queued()], [0, false]);
    assert.equal((await salesPricingApprovalFor(inquiryId, q, people.sales)).managerNeeded, false);

    // Above it: the earlier confirmation goes, the manager hears and sees it, and Sales can neither approve nor issue.
    await price(30, 15.5);
    q = await read();
    assert.deepEqual([q.commercialPricingStatus, q.quotationApprovedAt, q.quotationApprovedBy], ['PRICING_APPROVAL_REQUIRED', null, null]);
    assert.deepEqual([await bells(), await queued()], [1, true]);
    await assert.rejects(approveV2Quotation(inquiryId, people.sales, { alarmApprovalReason: 'I agree with myself' }), /You own this quotation/);
    await assert.rejects(issueV2Quotation(inquiryId, people.sales), /must be approved before issue/);

    // Below cost with a discount inside the limit: the manager again.
    await price(5, 10);
    assert.ok(asAlarmCodeArray((await read()).lines[0].alarmCodes).includes('PRICE_BELOW_COST'));
    await assert.rejects(issueV2Quotation(inquiryId, people.sales), /must be approved before issue/);

    // A cost alarm (here a rate nobody set) keeps the manager, whatever the discount.
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId }, data: { alarmCodes: ['FX_NOT_CONFIGURED'] } });
    await price(30, 0);
    assert.equal((await read()).quotationApprovedAt, null);
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId }, data: { alarmCodes: [] } });

    // A price from before the rule carries no mark: it waits for a manager until Sales prices it again.
    q = await read();
    await prisma.commercialQuotationLine.updateMany({ where: { quotationId: q.id }, data: { alarmCodes: [] } });
    await assert.rejects(approveV2Quotation(inquiryId, people.sales), /You own this quotation/);

    // Returned by the manager: the old price cannot simply be confirmed again.
    await price(30, 5);
    await returnV2Quotation(inquiryId, people.salesManager, 'Ask for a better price');
    await assert.rejects(approveV2Quotation(inquiryId, people.sales), /was returned.*Price again/);
    await assert.rejects(approveV2Quotation(inquiryId, people.otherSales), /Sales manager/);

    await price(30, 20);
    assert.equal(await bells(), 2, 'above the limits again, from a price that was confirmed and returned');
    await price(30, 5);
    const issued = await issueV2Quotation(inquiryId, people.sales);
    assert.ok(issued.issuedAt);
    assert.equal(await bells(), 2);
  });
});
