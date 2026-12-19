/**
 * B2 (database): Sales records the customer's reply on the customer's behalf. The decision goes through the one
 * decision service (actor kind SALES_ON_BEHALF), so an Accept prepares the draft Sales Order and makes the inquiry
 * ready for "Create Sales Order" exactly like a portal Accept; Reject and Clarification are recorded with who and
 * when; Close as lost writes the existing Sales outcome. A customer with an active portal user (VIP or Standard)
 * records their decision on the portal; the seeded customer here has no portal user.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import type { RequestActor } from './auth';
import { closeSalesQuotationAsLost, getCustomerReplyState, recordCustomerReplyOnBehalf } from './customerReplyOnBehalfService';
import { recordCustomerQuotationDecision } from './v2QuotationRepository';
import { portalLifecycleFromInquiry } from '../domain/inquiryPortalLifecycle';
import { salesOrderReadiness } from '../domain/salesOrderCreation';
import { CUSTOMER_REPLY_ON_BEHALF_KEY, CUSTOMER_REPLY_REFUSED, readCustomerReplyRecord } from '../domain/customerDecisionOnBehalf';

dotenv.config();

describe('B2 customer reply recorded by Sales', () => {
  const stamp = `B2R${Date.now().toString(36)}`;
  const customerId = `cust-${stamp}`;
  const vipCustomerId = `vip-${stamp}`;
  const portalStdCustomerId = `std-${stamp}`;
  const owner: RequestActor = { id: `owner-${stamp}`, name: 'Sara Sales', email: `owner-${stamp}@test.local`, userType: 'internal', roles: ['SALES_REPRESENTATIVE'] };
  const otherRep: RequestActor = { id: `rep2-${stamp}`, name: 'Rami Rep', email: `rep2-${stamp}@test.local`, userType: 'internal', roles: ['SALES_REPRESENTATIVE'] };
  const manager: RequestActor = { id: `mgr-${stamp}`, name: 'Mona Manager', email: `mgr-${stamp}@test.local`, userType: 'internal', roles: ['SALES_MANAGER'] };
  const portalCustomer: RequestActor = {
    id: `cu-${stamp}`,
    name: 'Portal Buyer',
    email: `cu-${stamp}@test.local`,
    userType: 'customer',
    customerId,
    customerScopeKeys: [customerId],
    customerMasterIds: [customerId],
  };

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const prisma = getPrisma()!;
    await prisma.customer.create({ data: { id: customerId, code: `C-${stamp}`, name: `Offline ${stamp}`, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' } });
    await prisma.customer.create({ data: { id: vipCustomerId, code: `V-${stamp}`, name: `VIP ${stamp}`, defaultInquiryProcessCode: 'VIP_FAST_TRACK' } });
    const portalUser = await prisma.userAccount.create({
      data: { username: `vipuser-${stamp}`.toLowerCase(), email: `vipuser-${stamp}@test.local`.toLowerCase(), fullName: 'VIP Buyer', passwordHash: 'x', userType: 'customer' },
    });
    await prisma.customerUser.create({ data: { customerId: vipCustomerId, userAccountId: portalUser.id, status: 'ACTIVE' } });
    // A Standard customer on the portal: the reply is refused too, whatever the process.
    await prisma.customer.create({ data: { id: portalStdCustomerId, code: `S-${stamp}`, name: `Standard portal ${stamp}`, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' } });
    const stdUser = await prisma.userAccount.create({
      data: { username: `stduser-${stamp}`.toLowerCase(), email: `stduser-${stamp}@test.local`.toLowerCase(), fullName: 'Standard Buyer', passwordHash: 'x', userType: 'customer' },
    });
    await prisma.customerUser.create({ data: { customerId: portalStdCustomerId, userAccountId: stdUser.id, status: 'ACTIVE' } });
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const ids = [customerId, vipCustomerId, portalStdCustomerId];
      const inquiries = await prisma.commercialInquiry.findMany({ where: { customerId: { in: ids } }, select: { id: true } });
      const inquiryIds = inquiries.map((i) => i.id);
      await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
      await prisma.epcSalesOrder.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.commercialQuotation.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.commercialInquiry.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.customerUser.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.userAccount.deleteMany({ where: { username: { in: [`vipuser-${stamp}`.toLowerCase(), `stduser-${stamp}`.toLowerCase()] } } });
      await prisma.storedFile.deleteMany({ where: { ownerCustomerId: { in: ids } } });
      await prisma.customer.deleteMany({ where: { id: { in: ids } } });
    }
    await disconnectPrisma();
  });

  async function seedIssued(suffix: string, options: { customer?: string; salesQuotation?: boolean; issued?: boolean } = {}) {
    const prisma = getPrisma()!;
    const cid = options.customer ?? customerId;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `QUO-${stamp}-${suffix}`,
        customerReference: 'RFQ-EMAIL-7',
        customerId: cid,
        customerMasterId: cid,
        customerName: `Customer ${stamp}`,
        status: 'QUOTED',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        salesAssigneeUserId: owner.id,
        commercialMetadata: {
          portalLifecycle: 'NOT_SUBMITTED',
          workflowChannel: 'V2_CONFIGURATION',
          ...(options.salesQuotation === false ? { inquiryProcessCode: 'VIP_FAST_TRACK' } : { inquiryProcessSource: 'CREATED_BY_SALES', inquiryProcessCode: 'STANDARD_WORKFLOW' }),
        },
      },
    });
    const quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `QUO-${stamp}-${suffix}`,
        inquiryId: inquiry.id,
        customerId: cid,
        customerName: `Customer ${stamp}`,
        versionNo: 1,
        isCurrent: true,
        status: 'SUBMITTED',
        currency: 'USD',
        workflowChannel: 'V2_CONFIGURATION',
        issuedAt: options.issued === false ? null : new Date(),
        commercialPricingStatus: 'PRICING_APPROVED',
        commercialOfferStatus: options.issued === false ? 'APPROVED' : 'ISSUED',
        technicalOfferStatus: 'ISSUED',
        sellingPrice: 250,
        lines: { create: [{ lineNumber: 1, itemDescription: 'B2 cable', quantity: 2, sellingPrice: 125 }] },
      },
    });
    return { inquiry, quotation };
  }

  const readiness = async (inquiryId: string) => {
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, include: { quotations: { where: { isCurrent: true } } } });
    const q = row.quotations[0];
    return salesOrderReadiness({
      quotationStatus: q?.status,
      portalLifecycle: portalLifecycleFromInquiry(row as never),
      fulfillmentType: q?.fulfillmentType,
      inquiryMetadata: row.commercialMetadata,
    });
  };

  it('the owner records Accepted with PO and date: draft order prepared, ready for Create Sales Order, who and when kept', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssued('ACC');
    assert.equal((await readiness(inquiry.id)).ready, false);
    const before = await getCustomerReplyState(inquiry.id, owner);
    assert.equal(before.canRecord, true);
    const state = await recordCustomerReplyOnBehalf(
      inquiry.id,
      {
        decision: 'ACCEPT',
        customerReference: 'PO-4500123',
        customerDecisionDate: '2026-12-18',
        attachment: { fileName: 'po.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1.4 po').toString('base64') },
      },
      owner
    );
    assert.equal(state.canRecord, false);
    assert.equal(state.decision?.decision, 'ACCEPT');
    const q = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
    assert.equal(q.status, 'ACCEPTED');
    assert.equal(q.customerDecisionBy, 'Sara Sales (on behalf of the customer)');
    assert.deepEqual(await readiness(inquiry.id), { ready: true });
    assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: inquiry.id, status: 'DRAFT' } }), 1);
    // The customer's PO goes onto the draft Sales Order; the inquiry keeps its own customer reference.
    const draft = await prisma.epcSalesOrder.findFirstOrThrow({ where: { inquiryId: inquiry.id, status: 'DRAFT' } });
    assert.equal(draft.customerReference, 'PO-4500123');
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id } });
    assert.equal(row.customerReference, 'RFQ-EMAIL-7');
    const record = readCustomerReplyRecord(row.commercialMetadata);
    assert.equal(record?.customerReference, 'PO-4500123');
    assert.equal(record?.customerDecisionDate, '2026-12-18');
    assert.equal(record?.recordedByUserId, owner.id);
    assert.equal(record?.recordedAt, q.customerDecisionAt?.toISOString(), 'the record carries the decision’s own time');
    assert.equal(state.record?.recordedAt, state.decision?.at);
    assert.equal(record?.attachmentName, 'po.pdf');
    assert.ok(record?.attachmentId);
    assert.equal(await prisma.commercialInquiryAttachment.count({ where: { inquiryId: inquiry.id, fileName: 'po.pdf' } }), 1);
    // The portal lifecycle the Accept wrote is still there next to the record (the key is written in place).
    assert.equal((row.commercialMetadata as Record<string, unknown>).portalLifecycle, 'ACCEPTED');
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: inquiry.inquiryNumber, action: 'CUSTOMER_REPLY_RECORDED_BY_SALES' } });
    assert.match(audit?.message ?? '', /Recorded by Sara Sales on behalf of the customer/);
    // A second reply is refused.
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x' }, owner), /already recorded/);
  });

  it('a Sales manager records Rejected, then closes the quotation as lost with the existing outcome', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssued('REJ');
    const state = await recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'Price too high' }, manager);
    assert.equal(state.canCloseAsLost, true);
    const q = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
    assert.equal(q.status, 'REJECTED');
    assert.equal(q.customerDecisionReason, 'Price too high');
    assert.equal(q.customerDecisionBy, 'Mona Manager (on behalf of the customer)');
    assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: inquiry.id } }), 0);
    await assert.rejects(closeSalesQuotationAsLost(inquiry.id, {}, otherRep), /Sales owner or a Sales manager/);
    await assert.rejects(closeSalesQuotationAsLost(inquiry.id, { reason: 'x'.repeat(2001) }, owner), /under 2000 characters/);
    const closed = await closeSalesQuotationAsLost(inquiry.id, {}, owner);
    assert.equal(closed.salesOutcome, 'LOST');
    assert.equal(closed.salesOutcomeReason, 'Price too high', 'the customer’s reason is the default');
    assert.equal(closed.canCloseAsLost, false);
    await assert.rejects(closeSalesQuotationAsLost(inquiry.id, { reason: 'again' }, owner), /already closed/);
  });

  it('Clarification keeps the offer open for the final reply', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssued('CLA');
    const state = await recordCustomerReplyOnBehalf(inquiry.id, { decision: 'CLARIFICATION', reason: 'Which drum sizes?' }, owner);
    assert.equal(state.canRecord, true, 'the final reply can still be recorded');
    assert.equal((await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } })).customerDecision, 'CLARIFICATION');
    await assert.rejects(closeSalesQuotationAsLost(inquiry.id, { reason: 'x' }, owner), /customer rejected/);
  });

  it('refused: another Sales rep, a missing PO, an offer not issued, a customer actor, a VIP portal customer and a VIP inquiry', async () => {
    const { inquiry } = await seedIssued('NO');
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x' }, otherRep), (err: Error & { code?: string }) => err.code === 'UNAUTHORIZED' && err.message === CUSTOMER_REPLY_REFUSED.NOT_OWNER);
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'ACCEPT', customerDecisionDate: '2026-12-18' }, owner), /PO or reference number/);
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x' }, portalCustomer), /record their decision themselves/);
    const notIssued = await seedIssued('NI', { issued: false });
    await assert.rejects(recordCustomerReplyOnBehalf(notIssued.inquiry.id, { decision: 'REJECT', reason: 'x' }, owner), /Issue the offer/);
    const vipPortal = await seedIssued('VP', { customer: vipCustomerId });
    await assert.rejects(recordCustomerReplyOnBehalf(vipPortal.inquiry.id, { decision: 'REJECT', reason: 'x' }, manager), (err: Error) => err.message === CUSTOMER_REPLY_REFUSED.ON_PORTAL);
    const stdPortal = await seedIssued('SP', { customer: portalStdCustomerId });
    assert.equal((await getCustomerReplyState(stdPortal.inquiry.id, owner)).canRecord, false, 'no step for a customer on the portal');
    await assert.rejects(recordCustomerReplyOnBehalf(stdPortal.inquiry.id, { decision: 'REJECT', reason: 'x' }, owner), (err: Error) => err.message === 'This customer is on the portal and records their decision there.');
    const vipInquiry = await seedIssued('VI', { salesQuotation: false });
    await assert.rejects(recordCustomerReplyOnBehalf(vipInquiry.inquiry.id, { decision: 'REJECT', reason: 'x' }, manager), (err: Error) => err.message === CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION);
    // A file type outside the allow-list is refused before anything is stored.
    await assert.rejects(
      recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x', attachment: { fileName: 'run.exe', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1').toString('base64') } }, owner),
      /Attach a PDF/
    );
    const nothing = await getPrisma()!.commercialQuotation.count({ where: { inquiryId: { in: [inquiry.id, notIssued.inquiry.id, vipPortal.inquiry.id, stdPortal.inquiry.id, vipInquiry.inquiry.id] }, customerDecision: { not: null } } });
    assert.equal(nothing, 0);
  });

  it('when the decision fails after the file was stored, the stored file is removed', async () => {
    const prisma = getPrisma()!;
    const { inquiry } = await seedIssued('RACE');
    const body = (n: number) => ({
      decision: 'ACCEPT',
      customerReference: `PO-R${n}`,
      customerDecisionDate: '2026-12-18',
      attachment: { fileName: `race-${stamp}.pdf`, mimeType: 'application/pdf', contentBase64: Buffer.from(`%PDF-1.4 ${n}`).toString('base64') },
    });
    const results = await Promise.allSettled([recordCustomerReplyOnBehalf(inquiry.id, body(1), owner), recordCustomerReplyOnBehalf(inquiry.id, body(2), manager)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'only the first decision counts');
    // The losing reply's file (if it got as far as storing it) is gone; the winner's is kept and used.
    const files = await prisma.storedFile.findMany({ where: { fileName: `race-${stamp}.pdf` }, include: { commercialInquiryAttachments: true } });
    assert.equal(files.length, 1);
    assert.equal(files[0].commercialInquiryAttachments.length, 1);
  });

  it('the customer’s own portal decision is unchanged: staff still cannot call it without the on-behalf kind, and no record is written', async () => {
    const prisma = getPrisma()!;
    const { inquiry } = await seedIssued('PORTAL');
    await assert.rejects(recordCustomerQuotationDecision(inquiry.id, manager, { decision: 'ACCEPT' }), /Only the customer can record a quotation decision/);
    await recordCustomerQuotationDecision(inquiry.id, portalCustomer, { decision: 'REJECT', reason: 'Too late' });
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id } });
    assert.equal((row.commercialMetadata as Record<string, unknown>)[CUSTOMER_REPLY_ON_BEHALF_KEY], undefined);
    const q = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: inquiry.id } });
    assert.equal(q.customerDecisionBy, 'Portal Buyer');
    // The owner can close a portal rejection as lost too.
    const closed = await closeSalesQuotationAsLost(inquiry.id, { reason: 'Lost on delivery time' }, owner);
    assert.equal(closed.salesOutcome, 'LOST');
  });
});
