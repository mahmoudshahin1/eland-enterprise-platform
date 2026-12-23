// R13-10B: what the "Sales Order revisions" click-through needs (an _e2e database only). A Sales quotation of sales.local.1 (Rev.0 order made from
// version 1) and a revised version 2 whose amendment is waiting for approval (prepared through the same server function the customer's
// acceptance and the internal release call). Prints a JSON line: { orderId, orderNumber, quotationNumber, stamp }. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { prepareSalesOrderAmendment, notifyOwnersOfAmendment } = await appImport('src/server/salesOrderRevisions/salesOrderAmendmentService.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');

const rep = await prisma.userAccount.findFirstOrThrow({ where: { username: 'sales.local.1' } });
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const quotationNumber = `E2E-SOQ-${stamp}`;
const mkInquiry = (versionNo: number, number: string) =>
  prisma.commercialInquiry.create({
    data: {
      inquiryNumber: number, inquiryGroupKey: `E2E-SOI-${stamp}`, versionNo, status: 'QUOTED', customerId: customer.id, customerName: customer.name, customerMasterId: customer.id,
      projectName: `E2E revisions ${stamp}`, salesAssigneeUserId: rep.id, createdBy: rep.fullName, currency: 'USD',
      commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    },
  });
const lines = (n: number, first: { qty: number; price: number }) =>
  Array.from({ length: n }, (_, i) => ({ lineNumber: i + 1, itemDescription: `E2E cable ${i + 1}`, materialNumber: `E2E-SO-MAT-${i + 1}`, quantity: i === 0 ? first.qty : 10, quantityUom: 'KM', lengthMeters: 10000, sellingPrice: i === 0 ? first.price : 100 }));
const mkQuotation = (inquiryId: string, versionNo: number, l: ReturnType<typeof lines>) =>
  prisma.commercialQuotation.create({
    data: {
      quotationNumber, inquiryId, customerId: customer.id, customerName: customer.name, versionNo, isCurrent: versionNo === 2, status: 'ACCEPTED', currency: 'USD',
      commercialPricingStatus: 'PRICING_APPROVED', commercialApprovalStatus: 'APPROVED', fulfillmentType: 'DIRECT_ORDER', createdBy: rep.fullName, lines: { create: l },
    },
    include: { lines: true },
  });
const inq1 = await mkInquiry(1, `E2E-SOI-${stamp}`);
const q1 = await mkQuotation(inq1.id, 1, lines(2, { qty: 10, price: 100 }));
const order = await prisma.epcSalesOrder.create({
  data: {
    salesOrderNumber: `SO-E2E-${stamp}`, quotationId: q1.id, inquiryId: inq1.id, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: customer.id, customerMasterId: customer.id,
    customerName: customer.name, currency: 'USD', status: 'CONFIRMED', integrationStatus: 'NOT_SENT', createdBy: rep.fullName,
    lines: { create: q1.lines.map((l) => ({ lineNumber: l.lineNumber, quotationLineId: l.id, materialNumber: l.materialNumber, itemDescription: l.itemDescription, quantity: l.quantity, quantityUom: l.quantityUom, unitPrice: 100, lineAmount: 100, lengthMeters: l.lengthMeters })) },
  },
});
await prisma.commercialQuotation.update({ where: { id: q1.id }, data: { isCurrent: false } });
const inq2 = await mkInquiry(2, `E2E-SOI-${stamp}-V2`);
const q2 = await mkQuotation(inq2.id, 2, lines(3, { qty: 12, price: 95 }));
const prepared = await prisma.$transaction((tx: unknown) => prepareSalesOrderAmendment(tx, { orderId: order.id, toQuotationId: q2.id, path: 'A', actor: { id: null, name: 'Eland Customer', email: null } }));
if (prepared) await notifyOwnersOfAmendment(prepared, inq2.id);
// The order's release record is made here (the first open of the release page makes it, and two requests racing on a first open can collide: an
// existing behaviour of that page, not part of this step).
const release = await prisma.salesOrderRelease.create({ data: { salesOrderId: order.id, stage: 'PO_VALIDATION', createdBy: rep.fullName } });
await prisma.salesOrderReleaseEvent.create({ data: { releaseId: release.id, action: 'STARTED', toStage: 'PO_VALIDATION', actorId: rep.id, actorName: rep.fullName } });
// R13-16: the row Planning's list shows for this quotation (the list reads the quotation flow).
await prisma.quotationFlow.create({
  data: { inquiryId: inq1.id, inquiryGroupKey: inq1.inquiryGroupKey, stage: 'COSTING', toStatus: 'RELEASED', sentToTechnicalOfficeAt: new Date(), releasedAt: new Date(), lastActionAt: new Date(), stageEnteredAt: new Date() },
});
// "cancelled" / "superseded": the order is closed after its amendment was prepared, so the approval must not be offered (R13-16).
const closedAs = { cancelled: 'CANCELLED', superseded: 'SUPERSEDED' }[process.argv[2] as 'cancelled' | 'superseded'];
if (closedAs) await prisma.epcSalesOrder.update({ where: { id: order.id }, data: { status: closedAs } });
console.log(JSON.stringify({ orderId: order.id, orderNumber: order.salesOrderNumber, quotationNumber, stamp }));
await disconnectPrisma();
