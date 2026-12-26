/**
 * B2: the Sales quotation page's header offers Record customer reply on an issued offer, and Close as lost after a
 * rejection, only when the server says so (pure).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { salesQuotationSteps, salesStepKey, type SalesStepsInput } from './salesQuotationPage';

const input = (over: Partial<SalesStepsInput> = {}): SalesStepsInput => ({
  flow: { isCurrent: true, stage: 'SALES', toStatus: 'RELEASED', availableActions: [] },
  offerStep: 'DONE',
  offerReady: true,
  copy: { offered: false, blockedReason: null },
  salesOrder: { canCreate: false, label: 'Create Sales Order' },
  ...over,
});

describe('Sales quotation page: the customer reply steps (B2)', () => {
  it('an issued offer the server lets this user answer: Approve offer is the next step; a VIP customer keeps Record customer reply', () => {
    const r = salesQuotationSteps(input({ customerReply: { canRecord: true, canCloseAsLost: false } }));
    assert.equal(r.primary?.kind, 'customer_reply');
    assert.equal(r.primary?.label, 'Approve offer');
    assert.equal(salesStepKey(r.primary!), 'customer_reply');
    assert.deepEqual(r.others, []);
    const vip = salesQuotationSteps(input({ customerReply: { canRecord: true, canCloseAsLost: false, vipCustomer: true } }));
    assert.equal(vip.primary?.label, 'Record customer reply');
  });

  it('after a rejection: Close as lost', () => {
    const r = salesQuotationSteps(input({ customerReply: { canRecord: false, canCloseAsLost: true } }));
    assert.equal(r.primary?.kind, 'close_lost');
    assert.equal(r.primary?.label, 'Close as lost');
  });

  it('after an acceptance the Sales Order comes first; no reply step when the server says no or sends nothing', () => {
    const accepted = salesQuotationSteps(input({ salesOrder: { canCreate: true, label: 'Create Sales Order' }, customerReply: { canRecord: false, canCloseAsLost: false } }));
    assert.deepEqual([accepted.primary?.kind, ...accepted.others.map((s) => s.kind)], ['sales_order']);
    assert.equal(salesQuotationSteps(input({ customerReply: null })).primary, null);
    assert.equal(salesQuotationSteps(input()).primary, null);
  });

  it('an older version never offers them', () => {
    const r = salesQuotationSteps(input({ flow: { isCurrent: false, stage: 'SALES', toStatus: 'RELEASED', availableActions: [] }, customerReply: { canRecord: true, canCloseAsLost: true } }));
    assert.equal(r.primary, null);
    assert.deepEqual(r.others, []);
  });
});
