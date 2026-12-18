import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decideSalesPricingApproval,
  pricingStartsWaitingForApproval,
  quotationIsPriced,
  readSalesPricedBy,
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
