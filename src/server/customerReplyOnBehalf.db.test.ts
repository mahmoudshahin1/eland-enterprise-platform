/**
 * B2 (database): Sales records the customer's reply on the customer's behalf. The decision goes through the one
 * decision service (actor kind SALES_ON_BEHALF), so an Accept prepares the draft Sales Order and makes the inquiry
 * ready for "Create Sales Order" exactly like a portal Accept; Reject and Clarification are recorded with who and
 * when; Close as lost writes the existing Sales outcome. Owner decision (26 Dec): an ordinary customer with a portal
 * account does not stop Sales, and the first answer counts; a VIP customer on the portal still answers there.
 */
import { getQuotationFlow } from './quotationFlowService';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import type { RequestActor } from './auth';
import { closeSalesQuotationAsLost, getCustomerReplyState, recordCustomerReplyOnBehalf } from './customerReplyOnBehalfService';
import { recordCustomerQuotationDecision } from './v2QuotationRepository';
import { acceptPortalInquiry } from './inquiryPortalLifecycleRepository';
import { portalLifecycleFromInquiry } from '../domain/inquiryPortalLifecycle';
import { salesOrderReadiness } from '../domain/salesOrderCreation';
import { CUSTOMER_REPLY_ON_BEHALF_KEY, CUSTOMER_REPLY_REFUSED, readCustomerReplyRecord } from '../domain/customerDecisionOnBehalf';

dotenv.config();

describe('B2 customer reply recorded by Sales', () => {
  const stamp = `B2R${Date.now().toString(36)}`;
  const customerId = `cust-${stamp}`;
  const vipCustomerId = `vip-${stamp}`;
  const portalStdCustomerId = `std-${stamp}`;
  // Customers whose only portal link or account is not active, and one linked only to an internal account: not on the portal.
  const inactiveLinkCustomerId = `ilk-${stamp}`;
  const inactiveAccountCustomerId = `iac-${stamp}`;
  const lockedAccountCustomerId = `lck-${stamp}`;
  const internalLinkCustomerId = `int-${stamp}`;
  // A customer the inquiry names only by its code (no customer master id on the inquiry).
  const codeOnlyCustomerId = `cod-${stamp}`;
  const codeOnlyCustomerCode = `K-${stamp}`;
  const linkedUsernames = ['ilk', 'iac', 'lck', 'int'].map((p) => `${p}user-${stamp}`.toLowerCase());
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
    // A Standard customer on the portal: Sales records the reply all the same.
    await prisma.customer.create({ data: { id: portalStdCustomerId, code: `S-${stamp}`, name: `Standard portal ${stamp}`, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' } });
    const stdUser = await prisma.userAccount.create({
      data: { username: `stduser-${stamp}`.toLowerCase(), email: `stduser-${stamp}@test.local`.toLowerCase(), fullName: 'Standard Buyer', passwordHash: 'x', userType: 'customer' },
    });
    await prisma.customerUser.create({ data: { customerId: portalStdCustomerId, userAccountId: stdUser.id, status: 'ACTIVE' } });
    const linked = async (cid: string, prefix: string, link: 'ACTIVE' | 'INACTIVE', account: { userType?: 'customer' | 'internal'; isActive?: boolean; status?: 'ACTIVE' | 'LOCKED' }) => {
      await prisma.customer.create({ data: { id: cid, code: `${prefix.toUpperCase()}-${stamp}`, name: `${prefix} ${stamp}`, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' } });
      const user = await prisma.userAccount.create({
        data: {
          username: `${prefix}user-${stamp}`.toLowerCase(),
          email: `${prefix}user-${stamp}@test.local`.toLowerCase(),
          fullName: `${prefix} user`,
          passwordHash: 'x',
          userType: account.userType ?? 'customer',
          isActive: account.isActive ?? true,
          status: account.status ?? 'ACTIVE',
        },
      });
      await prisma.customerUser.create({ data: { customerId: cid, userAccountId: user.id, status: link } });
    };
    await linked(inactiveLinkCustomerId, 'ilk', 'INACTIVE', {});
    await linked(inactiveAccountCustomerId, 'iac', 'ACTIVE', { isActive: false });
    await linked(lockedAccountCustomerId, 'lck', 'ACTIVE', { status: 'LOCKED' });
    await linked(internalLinkCustomerId, 'int', 'ACTIVE', { userType: 'internal' });
    await prisma.customer.create({ data: { id: codeOnlyCustomerId, code: codeOnlyCustomerCode, name: `Code only ${stamp}`, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' } });
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const ids = [customerId, vipCustomerId, portalStdCustomerId, inactiveLinkCustomerId, inactiveAccountCustomerId, lockedAccountCustomerId, internalLinkCustomerId, codeOnlyCustomerId];
      const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `QUO-${stamp}-` } }, select: { id: true } });
      const inquiryIds = inquiries.map((i) => i.id);
      await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
      await prisma.epcSalesOrder.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { inquiryId: { in: inquiryIds } }] } });
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
      await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
      await prisma.customerUser.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.userAccount.deleteMany({ where: { username: { in: [`vipuser-${stamp}`.toLowerCase(), `stduser-${stamp}`.toLowerCase(), ...linkedUsernames] } } });
      await prisma.storedFile.deleteMany({ where: { ownerCustomerId: { in: ids } } });
      await prisma.customer.deleteMany({ where: { id: { in: ids } } });
    }
    await disconnectPrisma();
  });

  async function seedIssued(
    suffix: string,
    options: { customer?: string; salesQuotation?: boolean; ownRequest?: boolean; issued?: boolean; inquiryCustomerId?: string; inquiryCustomerMasterId?: string | null } = {}
  ) {
    const prisma = getPrisma()!;
    const cid = options.customer ?? customerId;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `QUO-${stamp}-${suffix}`,
        customerReference: 'RFQ-EMAIL-7',
        customerId: options.inquiryCustomerId ?? cid,
        customerMasterId: options.inquiryCustomerMasterId === undefined ? cid : options.inquiryCustomerMasterId,
        customerName: `Customer ${stamp}`,
        status: 'QUOTED',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        salesAssigneeUserId: owner.id,
        commercialMetadata: {
          portalLifecycle: 'NOT_SUBMITTED',
          workflowChannel: 'V2_CONFIGURATION',
          ...(options.ownRequest ? { inquiryProcessCode: 'STANDARD_WORKFLOW', submittedToSales: true } : options.salesQuotation === false ? { inquiryProcessCode: 'VIP_FAST_TRACK' } : { inquiryProcessSource: 'CREATED_BY_SALES', inquiryProcessCode: 'STANDARD_WORKFLOW' }),
        },
      },
    });
    const quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `QUO-${stamp}-${suffix}`,
        inquiryId: inquiry.id,
        customerId: options.inquiryCustomerId ?? cid,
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
    assert.match((await getQuotationFlow(inquiry.id, owner)).whereNow, /the customer asked for clarification/);
    assert.equal((await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } })).customerDecision, 'CLARIFICATION');
    await assert.rejects(closeSalesQuotationAsLost(inquiry.id, { reason: 'x' }, owner), /customer rejected/);
  });

  it('refused: another Sales rep, a missing date, an offer not issued, a customer actor, a VIP portal customer and a VIP inquiry', async () => {
    const { inquiry } = await seedIssued('NO');
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x' }, otherRep), (err: Error & { code?: string }) => err.code === 'UNAUTHORIZED' && err.message === CUSTOMER_REPLY_REFUSED.NOT_OWNER);
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'ACCEPT', customerReference: 'PO-1' }, owner), /date of the PO/);
    await assert.rejects(recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x' }, portalCustomer), /record their decision themselves/);
    const notIssued = await seedIssued('NI', { issued: false });
    await assert.rejects(recordCustomerReplyOnBehalf(notIssued.inquiry.id, { decision: 'REJECT', reason: 'x' }, owner), /Issue the offer/);
    const vipPortal = await seedIssued('VP', { customer: vipCustomerId });
    await assert.rejects(recordCustomerReplyOnBehalf(vipPortal.inquiry.id, { decision: 'REJECT', reason: 'x' }, manager), (err: Error) => err.message === CUSTOMER_REPLY_REFUSED.ON_PORTAL);
    const vipInquiry = await seedIssued('VI', { salesQuotation: false });
    await assert.rejects(recordCustomerReplyOnBehalf(vipInquiry.inquiry.id, { decision: 'REJECT', reason: 'x' }, manager), (err: Error) => err.message === CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION);
    // A file type outside the allow-list is refused before anything is stored.
    await assert.rejects(
      recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: 'x', attachment: { fileName: 'run.exe', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1').toString('base64') } }, owner),
      /Attach a PDF/
    );
    const nothing = await getPrisma()!.commercialQuotation.count({ where: { inquiryId: { in: [inquiry.id, notIssued.inquiry.id, vipPortal.inquiry.id, vipInquiry.inquiry.id] }, customerDecision: { not: null } } });
    assert.equal(nothing, 0);
  });

  const stdPortalUser: RequestActor = { ...portalCustomer, id: `std-user-${stamp}`, customerId: portalStdCustomerId, customerScopeKeys: [portalStdCustomerId], customerMasterIds: [portalStdCustomerId] };
  const accept = { decision: 'ACCEPT', customerDecisionDate: '2026-12-18' };

  it('an ordinary customer with a portal account: Sales approves without waiting and without a PO; the customer who answers later is told', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssued('SP', { customer: portalStdCustomerId });
    assert.equal((await getCustomerReplyState(inquiry.id, owner)).canRecord, true);
    const state = await recordCustomerReplyOnBehalf(inquiry.id, accept, owner);
    assert.equal(state.decision?.decision, 'ACCEPT');
    assert.equal(state.record?.customerReference, null);
    assert.deepEqual(await readiness(inquiry.id), { ready: true });
    const draft = await prisma.epcSalesOrder.findFirstOrThrow({ where: { inquiryId: inquiry.id, status: 'DRAFT' } });
    assert.equal(draft.customerReference, 'RFQ-EMAIL-7', "without a PO the draft order keeps the inquiry's own reference");
    await assert.rejects(recordCustomerQuotationDecision(inquiry.id, stdPortalUser, { decision: 'REJECT', reason: 'Too late' }), (err: Error & { code?: string }) => err.code === 'CONFLICT' && /already answered \(Accepted\)/.test(err.message));
    await assert.rejects(acceptPortalInquiry(inquiry.id, stdPortalUser, 'DIRECT_ORDER'), /already approved/);
    const q = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
    assert.equal(q.customerDecision, 'ACCEPT');
    assert.equal(q.customerDecisionBy, 'Sara Sales (on behalf of the customer)');
    assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: inquiry.id } }), 1);
  });

  it('the customer answers on the portal first: that counts, and Sales is told', async () => {
    const byDecision = await seedIssued('SPF', { customer: portalStdCustomerId });
    await recordCustomerQuotationDecision(byDecision.inquiry.id, stdPortalUser, { decision: 'REJECT', reason: 'Price' });
    await assert.rejects(recordCustomerReplyOnBehalf(byDecision.inquiry.id, accept, owner), /already recorded \(Rejected\)/);
    await assert.rejects(acceptPortalInquiry(byDecision.inquiry.id, stdPortalUser, 'DIRECT_ORDER'), /already answered \(Rejected\)/, 'nor can a rejected offer be approved with the other portal button');
    assert.equal(await getPrisma()!.epcSalesOrder.count({ where: { inquiryId: byDecision.inquiry.id } }), 0);

    const byApprove = await seedIssued('SPA', { customer: portalStdCustomerId });
    await acceptPortalInquiry(byApprove.inquiry.id, stdPortalUser, 'DIRECT_ORDER');
    const state = await getCustomerReplyState(byApprove.inquiry.id, owner);
    assert.equal(state.canRecord, false);
    assert.equal(state.decision?.decision, 'ACCEPT');
    assert.equal(state.decision?.by, 'Portal Buyer');
    await assert.rejects(recordCustomerReplyOnBehalf(byApprove.inquiry.id, { decision: 'REJECT', reason: 'x' }, owner), /already recorded \(Accepted\)/);
  });

  it('both answer at the same moment: one answer counts, the other is told, and nothing is left behind', async () => {
    const prisma = getPrisma()!;
    for (const [suffix, customerAnswer] of [
      ['TWO1', (id: string) => recordCustomerQuotationDecision(id, stdPortalUser, { decision: 'REJECT', reason: 'No budget' })],
      ['TWO2', (id: string) => acceptPortalInquiry(id, stdPortalUser, 'DIRECT_ORDER')],
    ] as const) {
      const { inquiry, quotation } = await seedIssued(suffix, { customer: portalStdCustomerId });
      const salesAnswer = suffix === 'TWO1' ? accept : { decision: 'REJECT', reason: 'They said no by phone' };
      const results = await Promise.allSettled([recordCustomerReplyOnBehalf(inquiry.id, salesAnswer, owner), customerAnswer(inquiry.id)]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, suffix);
      const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      assert.match((lost.reason as Error).message, /already (answered|recorded|approved)/, suffix);
      const q = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
      assert.equal(q.status, q.customerDecision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED', suffix);
      assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: inquiry.id } }), q.customerDecision === 'ACCEPT' ? 1 : 0, suffix);
    }
  });

  it("an ordinary customer's own request is answered by Sales the same way", async () => {
    const { inquiry } = await seedIssued('OWN', { customer: portalStdCustomerId, ownRequest: true });
    assert.equal((await recordCustomerReplyOnBehalf(inquiry.id, accept, owner)).decision?.decision, 'ACCEPT');
  });

  it('a portal approval that fails gives the answer back: Sales can still record one', async () => {
    const { inquiry, quotation } = await seedIssued('BACK', { customer: portalStdCustomerId });
    await getPrisma()!.commercialQuotation.update({ where: { id: quotation.id }, data: { commercialPricingStatus: 'NOT_READY' } });
    await assert.rejects(acceptPortalInquiry(inquiry.id, stdPortalUser, 'DIRECT_ORDER'), /Pricing must be approved/);
    assert.equal((await getCustomerReplyState(inquiry.id, owner)).canRecord, true);
  });

  it('not on the portal: an inactive portal link, an inactive or locked account, or only an internal account linked', async () => {
    const prisma = getPrisma()!;
    for (const [suffix, cid] of [
      ['ILK', inactiveLinkCustomerId],
      ['IAC', inactiveAccountCustomerId],
      ['LCK', lockedAccountCustomerId],
      ['INT', internalLinkCustomerId],
    ] as const) {
      const { inquiry, quotation } = await seedIssued(suffix, { customer: cid });
      assert.equal((await getCustomerReplyState(inquiry.id, owner)).canRecord, true, `${suffix}: Sales records the reply`);
      const state = await recordCustomerReplyOnBehalf(inquiry.id, { decision: 'REJECT', reason: `No (${suffix})` }, owner);
      assert.equal(state.decision?.decision, 'REJECT', suffix);
      const q = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
      assert.equal(q.customerDecision, 'REJECT', suffix);
      assert.equal(q.customerDecisionBy, 'Sara Sales (on behalf of the customer)', suffix);
    }
  });

  it('the customer is resolved by id or code; with no customer record the reply is refused (fail closed)', async () => {
    // The inquiry names the customer only by its code: it resolves to the customer master record.
    const byCode = await seedIssued('CODE', { customer: codeOnlyCustomerId, inquiryCustomerId: codeOnlyCustomerCode, inquiryCustomerMasterId: null });
    assert.equal((await getCustomerReplyState(byCode.inquiry.id, owner)).canRecord, true);
    const recorded = await recordCustomerReplyOnBehalf(byCode.inquiry.id, { decision: 'REJECT', reason: 'By code' }, owner);
    assert.equal(recorded.decision?.decision, 'REJECT');
    // A code that matches a customer on the portal still finds them on the portal.
    const portalByCode = await seedIssued('VCODE', { customer: vipCustomerId, inquiryCustomerId: `V-${stamp}`, inquiryCustomerMasterId: null });
    await assert.rejects(recordCustomerReplyOnBehalf(portalByCode.inquiry.id, { decision: 'REJECT', reason: 'x' }, manager), (err: Error) => err.message === CUSTOMER_REPLY_REFUSED.ON_PORTAL);
    // The inquiry's customerId holds the Sales user's id and there is no customer master id: nothing resolves.
    const unresolved = await seedIssued('NOCUST', { inquiryCustomerId: owner.id as string, inquiryCustomerMasterId: null });
    const state = await getCustomerReplyState(unresolved.inquiry.id, owner);
    assert.equal(state.canRecord, false);
    assert.equal(state.recordRefusedReason, CUSTOMER_REPLY_REFUSED.NO_CUSTOMER);
    await assert.rejects(
      recordCustomerReplyOnBehalf(unresolved.inquiry.id, { decision: 'REJECT', reason: 'x' }, manager),
      (err: Error & { code?: string }) => err.code === 'UNAUTHORIZED' && err.message === CUSTOMER_REPLY_REFUSED.NO_CUSTOMER
    );
    assert.equal(await getPrisma()!.commercialQuotation.count({ where: { inquiryId: unresolved.inquiry.id, customerDecision: { not: null } } }), 0);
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
