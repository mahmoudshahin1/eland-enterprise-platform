/** "Before you issue": it repeats the server's answers for the step the offer is at, and names no limit of its own. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { offerChecklist, type OfferChecklistInput } from './offerChecklist';

const quotation = (over: Record<string, unknown> = {}) =>
  ({ id: 'q', currency: 'USD', commercialOfferStatus: 'NOT_READY', lines: [{ id: 'a', lineNumber: 1, itemDescription: 'A', costingCalculationId: 'c1' }, { id: 'b', lineNumber: 2, itemDescription: 'B', costingCalculationId: 'c2' }], ...over }) as unknown as OfferChecklistInput['quotation'];
const input = (over: Partial<OfferChecklistInput>): OfferChecklistInput => ({ quotation: quotation(), pricingApproval: { applies: true, canApprove: true }, pricingAlarm: null, readiness: null, step: 'PRICE', priceTermsChanged: false, ...over }) as OfferChecklistInput;
const list = (over: Partial<OfferChecklistInput>) => offerChecklist(input(over)).map((i) => `${i.state}: ${i.title}${i.note ? ` | ${i.note}` : ''}`);

describe('Before you issue', () => {
  it('before the draft, and while it is not priced', () => {
    assert.deepEqual(list({ quotation: null, step: 'CREATE_DRAFT' }), ['done: Costing finished', 'now: Create the draft', 'later: Price | After the draft', 'later: Issue the offer | After the price']);
    assert.deepEqual(list({}), ['done: All 2 cables costed', 'done: Draft created', 'now: Price | Margin and discount per cable, or for all cables', 'later: Issue the offer | After the price']);
  });

  it('a cable without a cost and a blocked readiness are said in the server’s words', () => {
    const items = offerChecklist(
      input({
        step: 'APPROVE',
        quotation: quotation({ lines: [{ id: 'a', lineNumber: 1, itemDescription: 'A', costingCalculationId: 'c1' }, { id: 'b', lineNumber: 2, itemDescription: 'B', costingCalculationId: null }] }),
        readiness: { ready: false, blockingReasons: ['Line 2: material cost must be greater than zero.', 'Line 2: x'], warnings: [] } as never,
      })
    );
    assert.equal(items[0].title, '1 of 2 cables costed');
    const approve = items.find((i) => i.key === 'approve')!;
    assert.equal(approve.note, 'Line 2: The material cost is missing. And 1 more.');
    assert.equal(approve.blocked, true);
  });

  it('who approves: this user, a Sales manager, nobody within the limits', () => {
    assert.ok(list({ step: 'APPROVE' }).includes('now: Approve pricing'));
    assert.ok(list({ step: 'APPROVE', pricingApproval: { applies: true, canApprove: false, refusedReason: 'Another Sales manager approves it.' } as never }).includes('now: Sales manager approves | Another Sales manager approves it.'));
    assert.ok(list({ step: 'ISSUE', pricingApproval: { applies: true, canApprove: false, managerNeeded: false } as never }).includes('done: Sales manager | Not needed within the limits'));
    assert.ok(list({ step: 'ISSUE' }).includes('done: Pricing approved'));
  });

  it('changed numbers come before the issue; nothing is left once it is issued', () => {
    assert.deepEqual(list({ step: 'ISSUE', priceTermsChanged: true }).slice(-3), ['done: Priced | With the earlier numbers', 'now: Apply the new numbers | Press Apply and price', 'later: Issue the offer | After Apply and price']);
    assert.deepEqual(list({ step: 'DONE' }), []);
  });
});
