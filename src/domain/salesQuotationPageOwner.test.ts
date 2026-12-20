import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { salesQuotationSteps, type SalesFlowState, type SalesStep, type SalesStepsInput } from './salesQuotationPage';
import { SALES_OFFER_OWNER_ONLY } from './salesOfferOwnerRule';

const flow = (over: Partial<SalesFlowState> = {}): SalesFlowState => ({ isCurrent: true, stage: 'SALES', toStatus: 'RELEASED', availableActions: [], ...over });
const input = (over: Partial<SalesStepsInput> = {}): SalesStepsInput => ({
  flow: flow(),
  offerStep: null,
  offerReady: null,
  copy: { offered: false, blockedReason: null },
  salesOrder: { canCreate: false, label: 'Create Sales Order' },
  ...over,
});
const reasonOf = (step: SalesStep | null | undefined) => (step && 'disabledReason' in step ? step.disabledReason ?? null : null);

/** B3 on the Sales quotation page's header: the steps the server would refuse are shown disabled with its reason. */
describe('Sales quotation page steps: B3 Sales owner', () => {
  it('Create draft, Price and Issue are disabled with the reason for a user who is not the owner or a Sales manager', () => {
    for (const offerStep of ['CREATE_DRAFT', 'PRICE', 'ISSUE'] as const) {
      const r = salesQuotationSteps(input({ offerStep, offerReady: true, offerOwnerBlocked: SALES_OFFER_OWNER_ONLY }));
      assert.equal(r.primary?.kind, 'offer', offerStep);
      assert.equal(reasonOf(r.primary), SALES_OFFER_OWNER_ONLY, offerStep);
    }
  });

  it('the owner (nothing blocked) keeps the steps; Issue still waits for readiness', () => {
    assert.equal(reasonOf(salesQuotationSteps(input({ offerStep: 'PRICE', offerOwnerBlocked: null })).primary), null);
    assert.match(String(reasonOf(salesQuotationSteps(input({ offerStep: 'ISSUE', offerReady: false })).primary)), /Not ready to issue yet/);
  });

  it('Approve pricing keeps its own rule (D2, B4): never disabled by the owner rule', () => {
    const r = salesQuotationSteps(input({ offerStep: 'APPROVE', offerApprove: { view: 'BUTTON', text: null }, offerOwnerBlocked: SALES_OFFER_OWNER_ONLY }));
    assert.equal(r.primary?.label, 'Approve pricing');
    assert.equal(reasonOf(r.primary), null);
  });

  it('Price again first (REPRICE) is the owner rule too', () => {
    const r = salesQuotationSteps(input({ offerStep: 'APPROVE', offerApprove: { view: 'REPRICE', text: 'Price it again.' }, offerOwnerBlocked: SALES_OFFER_OWNER_ONLY }));
    assert.equal(r.primary?.label, 'Price');
    assert.equal(reasonOf(r.primary), SALES_OFFER_OWNER_ONLY);
  });

  it('Create Sales Order is disabled with the reason when the server refuses this user, and works for the owner', () => {
    const blocked = salesQuotationSteps(input({ salesOrder: { canCreate: true, label: 'Create Sales Order', blockedReason: SALES_OFFER_OWNER_ONLY } }));
    assert.equal(blocked.primary?.kind, 'sales_order');
    assert.equal(reasonOf(blocked.primary), SALES_OFFER_OWNER_ONLY);
    const owner = salesQuotationSteps(input({ salesOrder: { canCreate: true, label: 'Create Sales Order', blockedReason: null } }));
    assert.equal(reasonOf(owner.primary), null);
  });
});
