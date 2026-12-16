import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { addInquiryLine, cancelInquiry, updateInquiry } from './commercialRepository';
import { projectInquiryForActor } from './commercialProjection';
import { createPortalRevision, discardPortalRevision } from './inquiryPortalLifecycleRepository';
import { getSalesRequestDetail, listSalesWorkbench } from './salesWorkbenchService';
import { approveV2Quotation } from './v2QuotationRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Owner decisions (16 Dec): after "Approve & Send to Sales", Edit makes a new version. The new version keeps the
 * header as approved (cable lines only), the request Sales held reads "Cancelled by the customer" with the reason,
 * Sales cannot price or issue it, and discarding the new version reopens that request as it was.
 */
describe('customer edit after Approve & Send to Sales', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CEA${Date.now().toString(36)}`;
  const customerCode = `C-${stamp}`;
  let customerMasterId = '';
  let customer: RequestActor;
  const manager: RequestActor = {
    id: `mgr-${stamp}`,
    name: 'Edit Test Sales Manager',
    email: `mgr-${stamp}@test.local`,
    userType: 'internal',
    roles: ['SALES_MANAGER'],
    permissions: { salesQuotations: true },
  };
  const REASON = 'The client asked for two more drums of the 3-core cable.';

  async function sentInquiry(suffix: string) {
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${suffix}`,
        customerId: customerCode,
        customerMasterId,
        customerName: `Edit Customer ${stamp}`,
        currency: 'USD',
        incoterms: 'FOB',
        paymentTerms: '30 days',
        status: 'DRAFT',
        versionNo: 1,
        isCurrent: true,
        salesReceivedAt: new Date(),
        commercialMetadata: {
          workflowChannel: 'V2_CONFIGURATION',
          inquiryProcessCode: 'VIP_FAST_TRACK',
          portalLifecycle: 'NOT_SUBMITTED',
          submittedToSales: true,
          displayInquiryNumber: `INQ-${stamp}-${suffix}`,
        },
        lines: {
          create: [
            {
              lineNumber: 1,
              materialNumber: `MAT-${stamp}`,
              cableDescription: 'Test cable',
              requestedQuantity: 1,
              quantityUom: 'M',
              requestedLengthMeters: 500,
              status: 'DRAFT',
            },
          ],
        },
      },
    });
  }

  const code = (expected: string) => (err: unknown) => (err as { code?: string }).code === expected;

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const row = await getPrisma()!.customer.create({ data: { code: customerCode, name: `Edit Customer ${stamp}`, status: 'ACTIVE' } });
    customerMasterId = row.id;
    customer = {
      id: `cust-${stamp}`,
      name: 'Edit Test Buyer',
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
      await prisma.commercialInquiry.deleteMany({ where: { customerId: customerCode } });
      await prisma.customer.deleteMany({ where: { id: customerMasterId } });
    }
    await disconnectPrisma();
  });

  it('a sent version is listed for Sales while it waits (a VIP inquiry is still DRAFT)', async () => {
    const v1 = await sentInquiry('LIST');
    const list = await listSalesWorkbench(manager);
    const row = list.requests.find((r) => r.id === v1.id);
    assert.ok(row, 'the sent VIP inquiry is on the Sales list');
    assert.equal(row!.state, 'READY_FOR_SALES');
  });

  it('Edit after sending makes V2 with the header fixed; Sales sees V1 cancelled by the customer with the reason', async () => {
    const v1 = await sentInquiry('EDIT');
    await assert.rejects(() => createPortalRevision(v1.id, '  ', customer), code('VALIDATION_FAILED'));
    const v2 = await createPortalRevision(v1.id, REASON, customer);
    assert.equal(v2.versionNo, 2);
    const v2Meta = v2.commercialMetadata as Record<string, unknown>;
    assert.equal(v2Meta.headerLocked, true);
    assert.equal(v2Meta.submittedToSales, null);

    const old = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v1.id } });
    assert.equal(old.isCurrent, false);
    assert.equal(old.salesOutcome, 'CANCELLED_BY_CUSTOMER');
    assert.equal(old.salesOutcomeReason, REASON);

    const list = await listSalesWorkbench(manager);
    const listed = list.requests.find((r) => r.id === v1.id);
    assert.equal(listed?.state, 'CANCELLED_BY_CUSTOMER');
    assert.equal(listed?.customerCancelReason, REASON);
    assert.equal(listed?.actions.canMarkWon, false);
    assert.equal(
      list.requests.some((r) => r.id === v2.id),
      false,
      'Sales sees V2 only after the customer approves and sends it'
    );
    const detail = await getSalesRequestDetail(v1.id, manager);
    assert.equal(detail.state, 'CANCELLED_BY_CUSTOMER');
    assert.equal(detail.inquiry.outcomeReason, REASON);

    // Sales cannot price or issue the cancelled request.
    await assert.rejects(() => approveV2Quotation(v1.id, manager), code('CONFLICT'));

    // In V2 the header terms are fixed for the customer; the PO reference is not a header term.
    await assert.rejects(() => updateInquiry(v2.id, { currency: 'EUR' }, customer), code('INVALID_STATE'));
    await assert.rejects(() => updateInquiry(v2.id, { incoterms: 'CIF' }, customer), code('INVALID_STATE'));
    await updateInquiry(v2.id, { currency: 'usd', customerReference: 'PO-123' }, customer);
    const v2Row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } });
    assert.equal(v2Row.customerReference, 'PO-123');
    assert.equal(v2Row.currency, 'USD');
  });

  it('discarding V2 reopens the request Sales held, as it was', async () => {
    const v1 = await sentInquiry('DISCARD');
    const v2 = await createPortalRevision(v1.id, REASON, customer);
    const restored = await discardPortalRevision(v2.id, customer);
    assert.equal(restored.id, v1.id);
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v1.id } });
    assert.equal(row.isCurrent, true);
    assert.equal(row.salesOutcome, null);
    assert.equal(row.salesOutcomeReason, null);
    assert.equal(row.salesClosedAt, null);
    const list = await listSalesWorkbench(manager);
    assert.equal(list.requests.find((r) => r.id === v1.id)?.state, 'READY_FOR_SALES');
  });
  it('a sent version is closed to customer changes in place; Edit is the way to change it', async () => {
    const v1 = await sentInquiry('INPLACE');
    await assert.rejects(
      () => addInquiryLine(v1.id, { cableDescription: 'Extra cable', requestedQuantity: 1 } as never, customer),
      (err: unknown) => ['INVALID_STATE', 'INQUIRY_LOCKED', 'CONFLICT'].includes(String((err as { code?: string }).code))
    );
    await assert.rejects(() => updateInquiry(v1.id, { incoterms: 'CIF' }, customer), code('INVALID_STATE'));
    const lines = await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: v1.id } });
    assert.equal(lines, 1);

    const stored = (await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v1.id } }))
      .commercialMetadata as Record<string, unknown>;
    await assert.rejects(
      () => updateInquiry(v1.id, { commercialMetadata: { ...stored, contactPhone: '+20 100 000 0000' } }, customer),
      code('INVALID_STATE')
    );
    // A notes save keeps every priced and header key as stored, freight included.
    await updateInquiry(
      v1.id,
      { notes: 'Please call before delivery.', commercialMetadata: { ...stored, freightCost: 999, endUser: 'Someone else' } },
      customer
    );
    const after = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v1.id } });
    const afterMeta = after.commercialMetadata as Record<string, unknown>;
    assert.equal(after.notes, 'Please call before delivery.');
    assert.equal('freightCost' in afterMeta, false);
    assert.equal('endUser' in afterMeta, false);

    // Keys that feed the price stay as stored on the sent version, even when not named in any list.
    await updateInquiry(
      v1.id,
      { commercialMetadata: { ...stored, exchangeRate: 99, metalPriceDate: '2020-01-01' } },
      customer
    );
    const priced = (await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v1.id } }))
      .commercialMetadata as Record<string, unknown>;
    assert.equal('exchangeRate' in priced, false);
    assert.equal('metalPriceDate' in priced, false);

    // Staff can still correct the contact phone in place; the priced terms stay closed to them too.
    await updateInquiry(v1.id, { commercialMetadata: { ...stored, contactPhone: '+20 100 000 0001' } }, manager);
    const staffSaved = (await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v1.id } }))
      .commercialMetadata as Record<string, unknown>;
    assert.equal(staffSaved.contactPhone, '+20 100 000 0001');
    await assert.rejects(
      () => updateInquiry(v1.id, { commercialMetadata: { ...staffSaved, destinationPortCode: 'NLRTM' } }, manager),
      code('INVALID_STATE')
    );
  });

  it('on the new version the customer form can save without touching the fixed header', async () => {
    const v1 = await sentInquiry('V2SAVE');
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.update({
      where: { id: v1.id },
      data: { commercialMetadata: { ...(v1.commercialMetadata as Record<string, unknown>), priceBasis: 'FIXED', endUser: 'Port Authority' } },
    });
    const v2 = await createPortalRevision(v1.id, REASON, customer);
    const meta = v2.commercialMetadata as Record<string, unknown>;
    await updateInquiry(
      v2.id,
      { notes: 'Two more drums.', commercialMetadata: { ...meta, priceBasis: 'LME', endUser: 'Changed', shippingCost: 5 } },
      customer
    );
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } });
    const rowMeta = row.commercialMetadata as Record<string, unknown>;
    assert.equal(row.notes, 'Two more drums.');
    assert.equal(rowMeta.priceBasis, 'FIXED');
    assert.equal(rowMeta.endUser, 'Port Authority');
    assert.equal('shippingCost' in rowMeta, false);
    await updateInquiry(
      v2.id,
      { commercialMetadata: { ...rowMeta, exchangeRate: 42, preferredContainerType: '40HC' } },
      customer
    );
    const v2Meta = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } }))
      .commercialMetadata as Record<string, unknown>;
    assert.equal('exchangeRate' in v2Meta, false, 'a price input stays as approved on the new version');
    assert.equal(v2Meta.preferredContainerType, '40HC', 'the container can still be chosen on the new version');
    await assert.rejects(
      () => updateInquiry(v2.id, { commercialMetadata: { ...meta, deliveryDestination: 'Elsewhere' } }, customer),
      code('INVALID_STATE')
    );
  });

  it('a new version that was sent cannot be discarded, an old version cannot be cancelled, and the customer sees the header lock', async () => {
    const v1 = await sentInquiry('SENTV2');
    const v2 = await createPortalRevision(v1.id, REASON, customer);
    const projected = projectInquiryForActor(v2 as never, customer) as { commercialMetadata?: Record<string, unknown> };
    assert.equal(projected.commercialMetadata?.headerLocked, true, 'the customer screen can read the header lock');

    await assert.rejects(() => cancelInquiry(v1.id, customer, { reason: 'We no longer need the old version.' }), code('INVALID_STATE'));

    const meta = v2.commercialMetadata as Record<string, unknown>;
    await getPrisma()!.commercialInquiry.update({
      where: { id: v2.id },
      data: { commercialMetadata: { ...meta, submittedToSales: true } },
    });
    await assert.rejects(() => discardPortalRevision(v2.id, customer), code('INVALID_STATE'));
    const still = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } });
    assert.equal(still.isCurrent, true);
  });
});
