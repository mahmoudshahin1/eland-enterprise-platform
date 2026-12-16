import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { cancelInquiry } from './commercialRepository';
import { decideCancelRequest, getSalesRequestDetail, listSalesWorkbench } from './salesWorkbenchService';
import { projectInquiryForActor } from './commercialProjection';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Owner decision (16 Dec): a customer cancel needs a reason. Before the sales order it cancels at once (a request
 * Sales held closes as "Cancelled by the customer"); after it, the customer only asks and Sales confirms or declines.
 */
describe('customer cancel with a reason; after the sales order it is a request Sales answers', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CXR${Date.now().toString(36)}`;
  const customerCode = `C-${stamp}`;
  let customerMasterId = '';
  let customer: RequestActor;
  const manager: RequestActor = {
    id: `mgr-${stamp}`,
    name: 'Cancel Test Sales Manager',
    email: `mgr-${stamp}@test.local`,
    userType: 'internal',
    roles: ['SALES_MANAGER'],
    permissions: { salesQuotations: true },
  };
  const otherRep: RequestActor = {
    id: `rep-${stamp}`,
    name: 'Cancel Test Sales Rep',
    email: `rep-${stamp}@test.local`,
    userType: 'internal',
    roles: ['SALES_REPRESENTATIVE'],
    permissions: { salesQuotations: true },
  };
  const REASON = 'The end client postponed the whole project.';

  async function inquiry(suffix: string, extra: { sentToSales?: boolean; releasedSalesOrderId?: string } = {}) {
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${suffix}`,
        customerId: customerCode,
        customerMasterId,
        customerName: `Cancel Customer ${stamp}`,
        currency: 'USD',
        status: 'DRAFT',
        versionNo: 1,
        isCurrent: true,
        salesReceivedAt: extra.sentToSales ? new Date() : null,
        salesAssigneeUserId: extra.sentToSales ? manager.id : null,
        commercialMetadata: {
          workflowChannel: 'V2_CONFIGURATION',
          inquiryProcessCode: 'VIP_FAST_TRACK',
          portalLifecycle: extra.sentToSales ? 'ACCEPTED' : 'NOT_SUBMITTED',
          ...(extra.sentToSales ? { submittedToSales: true } : {}),
          ...(extra.releasedSalesOrderId ? { releasedSalesOrderId: extra.releasedSalesOrderId } : {}),
        },
      },
    });
  }

  async function confirmedOrder(inquiryId: string, suffix: string) {
    return getPrisma()!.epcSalesOrder.create({
      data: {
        salesOrderNumber: `SO-${stamp}-${suffix}`,
        orderOrigin: 'QUOTATION',
        orderFulfillmentMode: 'MTO',
        customerId: customerCode,
        customerName: `Cancel Customer ${stamp}`,
        inquiryId,
        status: 'CONFIRMED',
      },
    });
  }

  const code = (expected: string) => (err: unknown) => (err as { code?: string }).code === expected;

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const prisma = getPrisma()!;
    const row = await prisma.customer.create({ data: { code: customerCode, name: `Cancel Customer ${stamp}`, status: 'ACTIVE' } });
    customerMasterId = row.id;
    customer = {
      id: `cust-${stamp}`,
      name: 'Cancel Test Buyer',
      email: `buyer-${stamp}@test.local`,
      userType: 'customer',
      customerId: customerCode,
      customerMasterIds: [row.id],
      customerScopeKeys: [customerCode, row.id],
    };
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.epcSalesOrder.deleteMany({ where: { customerId: customerCode } });
      await prisma.commercialInquiry.deleteMany({ where: { customerId: customerCode } });
      await prisma.customer.deleteMany({ where: { id: customerMasterId } });
    }
    await disconnectPrisma();
  });

  it('a customer must give a reason of at least 10 characters', async () => {
    const inq = await inquiry('NOREASON');
    await assert.rejects(() => cancelInquiry(inq.id, customer), code('VALIDATION_FAILED'));
    await assert.rejects(() => cancelInquiry(inq.id, customer, { reason: '   ' }), code('VALIDATION_FAILED'));
    await assert.rejects(() => cancelInquiry(inq.id, customer, { reason: 'too short' }), code('VALIDATION_FAILED'));
    const unchanged = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inq.id } });
    assert.equal(unchanged.status, 'DRAFT');
  });

  it('before a sales order the cancel is immediate and keeps the reason', async () => {
    const inq = await inquiry('DIRECT');
    const result = await cancelInquiry(inq.id, customer, { reason: `  ${REASON}  ` });
    assert.equal(result?.status, 'CANCELLED');
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inq.id } });
    const meta = row.commercialMetadata as Record<string, unknown>;
    assert.equal(meta.cancelNote, REASON);
    assert.equal(meta.cancelReason, 'USER');
    assert.equal(meta.cancelRequest, undefined);
    assert.equal(row.salesOutcome, null, 'never reached Sales: no Sales request to close');
    const audit = await getPrisma()!.auditEvent.findFirst({ where: { entityId: inq.inquiryNumber, action: 'CANCEL' } });
    assert.ok(audit, 'the cancel with its reason is audited');
  });

  it('a request Sales held closes as "Cancelled by the customer" with the reason and stays on the Sales list', async () => {
    const inq = await inquiry('INSALES', { sentToSales: true });
    await cancelInquiry(inq.id, customer, { reason: REASON });
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inq.id } });
    assert.equal(row.status, 'CANCELLED');
    assert.equal(row.salesOutcome, 'CANCELLED_BY_CUSTOMER');
    assert.equal(row.salesOutcomeReason, REASON);
    assert.ok(row.salesClosedAt);
    const list = await listSalesWorkbench(manager);
    const listed = list.requests.find((r) => r.id === inq.id);
    assert.equal(listed?.state, 'CANCELLED_BY_CUSTOMER');
    assert.equal(listed?.customerCancelReason, REASON);
    const detail = await getSalesRequestDetail(inq.id, manager);
    assert.equal(detail.customerCancel.inquiryCancelled, true);
    assert.equal(detail.customerCancel.note, REASON);
  });

  let orderedId = '';
  let orderId = '';

  it('after the sales order the customer only asks: nothing is cancelled and the request waits for Sales', async () => {
    const inq = await inquiry('ORDERED', { sentToSales: true });
    orderedId = inq.id;
    orderId = (await confirmedOrder(inq.id, '1')).id;
    const result = await cancelInquiry(inq.id, customer, { reason: REASON });
    assert.notEqual(result?.status, 'CANCELLED');
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inq.id } });
    const request = (row.commercialMetadata as Record<string, any>).cancelRequest;
    assert.equal(request.status, 'PENDING');
    assert.equal(request.reason, REASON);
    assert.ok(request.requestedAt);
    assert.equal(row.salesOutcome, null);
    assert.equal((await getPrisma()!.epcSalesOrder.findUniqueOrThrow({ where: { id: orderId } })).status, 'CONFIRMED');

    // The customer cannot ask twice.
    await assert.rejects(() => cancelInquiry(inq.id, customer, { reason: REASON }), code('INVALID_STATE'));

    // The customer sees their request (without who at Sales will answer it); Sales sees it on the list and the drawer.
    const projected = projectInquiryForActor({ ...row, lines: [], quotations: [] } as never, customer) as { commercialMetadata: Record<string, any> };
    assert.equal(projected.commercialMetadata.cancelRequest.status, 'PENDING');
    assert.equal(projected.commercialMetadata.cancelRequest.reason, REASON);
    assert.equal('requestedById' in projected.commercialMetadata.cancelRequest, false);
    const list = await listSalesWorkbench(manager);
    assert.equal(list.requests.find((r) => r.id === inq.id)?.cancelRequestPending, true);
    const detail = await getSalesRequestDetail(inq.id, manager);
    assert.equal(detail.customerCancel.request?.status, 'PENDING');
    assert.equal(detail.customerCancel.canDecide, true);
  });

  it('a released sales order on the inquiry also turns the cancel into a request', async () => {
    const inq = await inquiry('RELEASED', { releasedSalesOrderId: 'so-elsewhere' });
    await cancelInquiry(inq.id, customer, { reason: REASON });
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inq.id } });
    assert.equal(row.status, 'DRAFT');
    assert.equal((row.commercialMetadata as Record<string, any>).cancelRequest.status, 'PENDING');
  });

  it('only Sales answers, and a decline needs a reply the customer reads', async () => {
    await assert.rejects(() => decideCancelRequest(orderedId, 'confirm', {}, customer), code('UNAUTHORIZED'));
    await assert.rejects(() => decideCancelRequest(orderedId, 'confirm', {}, otherRep));
    await assert.rejects(() => decideCancelRequest(orderedId, 'decline', {}, manager), code('VALIDATION_FAILED'));
    await assert.rejects(() => decideCancelRequest(orderedId, 'decline', { reason: 'no' }, manager), code('VALIDATION_FAILED'));

    const detail = await decideCancelRequest(orderedId, 'decline', { reason: 'Production has already started on this order.' }, manager);
    assert.equal(detail.customerCancel.request?.status, 'DECLINED');
    assert.equal(detail.customerCancel.request?.replyReason, 'Production has already started on this order.');
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: orderedId } });
    assert.notEqual(row.status, 'CANCELLED');
    assert.equal((await getPrisma()!.epcSalesOrder.findUniqueOrThrow({ where: { id: orderId } })).status, 'CONFIRMED');
    const projected = projectInquiryForActor({ ...row, lines: [], quotations: [] } as never, customer) as { commercialMetadata: Record<string, any> };
    assert.equal(projected.commercialMetadata.cancelRequest.replyReason, 'Production has already started on this order.');
    // A declined request cannot be answered again.
    await assert.rejects(() => decideCancelRequest(orderedId, 'confirm', {}, manager), code('INVALID_STATE'));
  });

  it('Sales confirms a new request: the inquiry and its sales order are cancelled, the request stays visible, closed', async () => {
    await cancelInquiry(orderedId, customer, { reason: 'We now need to cancel: the site was closed.' });
    const detail = await decideCancelRequest(orderedId, 'confirm', {}, manager);
    assert.equal(detail.customerCancel.request?.status, 'CONFIRMED');
    assert.equal(detail.customerCancel.inquiryCancelled, true);
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: orderedId } });
    assert.equal(row.status, 'CANCELLED');
    assert.equal(row.salesOutcome, 'CANCELLED_BY_CUSTOMER');
    assert.equal(row.salesOutcomeReason, 'We now need to cancel: the site was closed.');
    assert.equal((row.commercialMetadata as Record<string, any>).cancelNote, 'We now need to cancel: the site was closed.');
    assert.equal((await getPrisma()!.epcSalesOrder.findUniqueOrThrow({ where: { id: orderId } })).status, 'CANCELLED');
    const list = await listSalesWorkbench(manager);
    assert.equal(list.requests.find((r) => r.id === orderedId)?.state, 'CANCELLED_BY_CUSTOMER');
    await assert.rejects(() => decideCancelRequest(orderedId, 'confirm', {}, manager));
  });
});
