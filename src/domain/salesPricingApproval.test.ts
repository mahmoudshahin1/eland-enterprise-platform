import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  approvalClearedOnReprice,
  decideSalesPricingApproval,
  pricingStartsWaitingForApproval,
  quotationIsPriced,
  readSalesPricedBy,
  salesIssueWriteRefusal,
  salesPriceRefusal,
  salesPriceWriteRefusal,
  salesPricingApprovalApplies,
} from './salesPricingApproval';

/** Owner decision (18 Dec, D2): nobody approves the pricing of a Sales quotation they own or priced themselves. */
describe('Sales pricing approval rule', () => {
  const manager = { id: 'mgr', roles: ['SALES_MANAGER'] };
  const facts = { ownerUserIds: ['rep'], pricedByUserId: 'rep2', priced: true };

  it('lets a Sales manager or an administrator approve what they neither own nor priced', () => {
    assert.deepEqual(decideSalesPricingApproval({ ...facts, actor: manager }), { canApprove: true, refusedReason: null });
    assert.equal(decideSalesPricingApproval({ ...facts, actor: { id: 'adm', roles: ['SYSTEM_ADMINISTRATOR'] } }).canApprove, true);
  });

  it('refuses the owner, the pricer, and anyone who is not a Sales manager', () => {
    assert.match(String(decideSalesPricingApproval({ ...facts, actor: { id: 'rep', roles: ['SALES_MANAGER'] } }).refusedReason), /You own this quotation/);
    assert.match(String(decideSalesPricingApproval({ ...facts, actor: { id: 'rep2', roles: ['SALES_MANAGER'] } }).refusedReason), /You priced this quotation/);
    assert.match(String(decideSalesPricingApproval({ ...facts, actor: { id: 'x', roles: ['SALES_REPRESENTATIVE'] } }).refusedReason), /Only a Sales manager/);
  });

  it('never fails open: an actor without an id is refused, even an administrator', () => {
    for (const actor of [{ roles: ['SALES_MANAGER'] }, { id: '', roles: ['SYSTEM_ADMINISTRATOR'] }, { id: null, role: 'SALES_MANAGER' }]) {
      const decision = decideSalesPricingApproval({ ...facts, actor });
      assert.equal(decision.canApprove, false);
      assert.match(String(decision.refusedReason), /could not tell who you are/);
      assert.equal(decision.refusedCode, 'UNKNOWN_ACTOR');
    }
  });

  it('refuses a priced draft whose pricer is unknown until it is priced again', () => {
    const decision = decideSalesPricingApproval({ ownerUserIds: ['rep'], pricedByUserId: null, priced: true, actor: manager });
    assert.equal(decision.canApprove, false);
    assert.match(String(decision.refusedReason), /Price it again before approval/);
    assert.equal(decision.refusedCode, 'NEEDS_PRICE');
    // Not priced yet: nobody priced it, so nothing to hide (the readiness check refuses an unpriced approval).
    assert.equal(decideSalesPricingApproval({ ownerUserIds: ['rep'], pricedByUserId: null, priced: false, actor: manager }).canApprove, true);
    // The owner is told too, so they can price it again; a Sales manager then approves.
    assert.equal(decideSalesPricingApproval({ ownerUserIds: ['rep'], pricedByUserId: null, priced: true, actor: { id: 'rep', roles: ['SALES_REPRESENTATIVE'] } }).refusedCode, 'NEEDS_PRICE');
  });

  it('applies to Sales quotations only, never to an Eland (VIP) inquiry', () => {
    assert.equal(salesPricingApprovalApplies({ id: 'i', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } }), true);
    assert.equal(salesPricingApprovalApplies({ id: 'i', commercialMetadata: { workflowMode: 'VIP_FAST_TRACK' } }), false);
  });

  it('reads who priced, and whether a draft carries a price', () => {
    assert.deepEqual(readSalesPricedBy({ salesPricedBy: { userId: 'u1', name: 'A', at: '2026-12-18' } }), { userId: 'u1', name: 'A', at: '2026-12-18' });
    assert.equal(readSalesPricedBy({ salesPricedBy: { userId: '' } }), null);
    assert.equal(readSalesPricedBy(null), null);
    assert.equal(quotationIsPriced({ sellingPrice: null, commercialPricingStatus: 'NOT_CONFIGURED' }), false);
    assert.equal(quotationIsPriced({ sellingPrice: '1000.00', commercialPricingStatus: 'NOT_CONFIGURED' }), true);
    assert.equal(quotationIsPriced({ sellingPrice: null, commercialPricingStatus: 'PRICING_CALCULATED' }), true);
    assert.equal(quotationIsPriced(null), false);
  });

  it('tells the Sales managers only when the offer starts waiting for approval', () => {
    assert.equal(pricingStartsWaitingForApproval('NOT_CONFIGURED', 'PRICING_CALCULATED'), true, 'first price');
    assert.equal(pricingStartsWaitingForApproval('PRICING_APPROVED', 'PRICING_CALCULATED'), true, 'price after an approval');
    assert.equal(pricingStartsWaitingForApproval('PRICED', 'PRICING_APPROVAL_REQUIRED'), true, 'price after a return');
    assert.equal(pricingStartsWaitingForApproval(null, 'PRICING_CALCULATED'), true);
    assert.equal(pricingStartsWaitingForApproval('PRICING_CALCULATED', 'PRICING_CALCULATED'), false, 're-price while waiting');
    assert.equal(pricingStartsWaitingForApproval('PRICING_CALCULATED', 'PRICING_APPROVAL_REQUIRED'), false);
    assert.equal(pricingStartsWaitingForApproval('NOT_CONFIGURED', 'NOT_CONFIGURED'), false);
  });
});

describe('approvalClearedOnReprice', () => {
  it('a Sales quotation clears the earlier approval on the header and the line snapshots', () => {
    assert.deepEqual(approvalClearedOnReprice({ id: 'a', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } }), {
      quotation: { quotationApprovedAt: null, quotationApprovedBy: null },
      lineSnapshot: { approvedBy: null, approvedAt: null },
    });
  });

  it('an Eland (VIP) inquiry keeps its approval: nothing is cleared', () => {
    assert.deepEqual(approvalClearedOnReprice({ id: 'a', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } }), {
      quotation: {},
      lineSnapshot: {},
    });
    assert.deepEqual(approvalClearedOnReprice({ id: 'a', commercialMetadata: null }), { quotation: {}, lineSnapshot: {} });
  });
});

/** A Sales Price never changes a price that was approved for the offer, before it computes or under the row lock. */
describe('Sales Price on an approved or issued quotation', () => {
  const row = { quotationNumber: 'Q-1', versionNo: 2, commercialPricingStatus: 'PRICING_CALCULATED', quotationApprovedAt: null, quotationApprovedBy: null };

  it('refuses a commercially approved quotation in the legacy Price words, and an issued one', () => {
    assert.deepEqual(salesPriceRefusal({ ...row, commercialApprovalStatus: 'APPROVED' }), {
      code: 'BUSINESS_RULE_REQUIRED',
      message: 'Commercially approved quotation Q-1 V2 is immutable. Create a new revision to reprice.',
    });
    assert.deepEqual(salesPriceRefusal({ ...row, issuedAt: new Date() }), { code: 'BUSINESS_RULE_REQUIRED', message: 'Issued quotations are immutable.' });
    assert.equal(salesPriceRefusal({ ...row, commercialApprovalStatus: 'PENDING' }), null);
  });

  it('under the lock: writes only when the row is still as the Price read it', () => {
    assert.equal(salesPriceWriteRefusal(row, { ...row }), null);
    const approvedAt = new Date('2026-12-19T10:00:00Z');
    const approved = { ...row, quotationApprovedAt: approvedAt, quotationApprovedBy: 'M' };
    // Re-pricing an approved draft (a Sales manager approves the new price again) is still allowed while unchanged.
    assert.equal(salesPriceWriteRefusal({ ...approved, quotationApprovedAt: approvedAt.toISOString() }, { ...approved, commercialPricingStatus: 'PRICING_CALCULATED' }), null);
    assert.equal(salesPriceWriteRefusal(row, null)?.code, 'NOT_FOUND');
  });

  it('under the lock: an approval, a commercial approval or an Issue that committed meanwhile is a conflict', () => {
    const pricingApproved = salesPriceWriteRefusal(row, { ...row, commercialPricingStatus: 'PRICING_APPROVED', quotationApprovedAt: new Date(), quotationApprovedBy: 'M' });
    assert.equal(pricingApproved?.code, 'CONFLICT');
    assert.match(String(pricingApproved?.message), /The quotation changed while you were pricing\. Reload and price again\./);
    const commercial = salesPriceWriteRefusal(row, { ...row, commercialApprovalStatus: 'APPROVED' });
    assert.deepEqual(commercial, { code: 'CONFLICT', message: 'Commercially approved quotation Q-1 V2 is immutable. Create a new revision to reprice.' });
    assert.equal(salesPriceWriteRefusal(row, { ...row, issuedAt: new Date() })?.code, 'CONFLICT');
    // Approved again by someone else, at another time, while the Price computed.
    const read = { ...row, commercialPricingStatus: 'PRICING_APPROVED', quotationApprovedAt: new Date('2026-12-19T10:00:00Z'), quotationApprovedBy: 'M' };
    assert.equal(salesPriceWriteRefusal(read, { ...read, quotationApprovedAt: new Date('2026-12-19T10:05:00Z') })?.code, 'CONFLICT');
  });
});

describe('Issue of a Sales quotation under the lock (r1 review follow-up)', () => {
  const approvedAt = new Date('2026-12-19T10:00:00Z');
  const read = { sellingPrice: '1250.50', quotationApprovedAt: approvedAt, commercialPricingStatus: 'PRICING_APPROVED', issuedAt: null };

  it('writes only when the price, the approval and the pricing status are as the Issue read them', () => {
    assert.equal(salesIssueWriteRefusal(read, { ...read }), null);
    // A Date and its ISO text are the same value.
    assert.equal(salesIssueWriteRefusal(read, { ...read, quotationApprovedAt: approvedAt.toISOString() }), null);
    assert.equal(salesIssueWriteRefusal(read, null)?.code, 'NOT_FOUND');
  });

  it('a re-price, a new approval or another Issue that committed meanwhile is a conflict', () => {
    assert.equal(salesIssueWriteRefusal(read, { ...read, sellingPrice: '1300.00' })?.code, 'CONFLICT');
    assert.equal(salesIssueWriteRefusal(read, { ...read, quotationApprovedAt: null, commercialPricingStatus: 'PRICING_CALCULATED' })?.code, 'CONFLICT');
    assert.equal(salesIssueWriteRefusal(read, { ...read, quotationApprovedAt: new Date('2026-12-19T10:05:00Z') })?.code, 'CONFLICT');
    assert.deepEqual(salesIssueWriteRefusal(read, { ...read, issuedAt: new Date() }), { code: 'CONFLICT', message: 'Quotation already issued.' });
    assert.match(String(salesIssueWriteRefusal(read, { ...read, sellingPrice: '1' })?.message), /changed while you were issuing/);
  });
});
