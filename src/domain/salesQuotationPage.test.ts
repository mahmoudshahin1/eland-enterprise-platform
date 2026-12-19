import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SALES_SECTIONS,
  defaultSalesSection,
  departmentAnswers,
  isSalesStaff,
  salesCostingDone,
  salesOfferPriced,
  salesQuotationSteps,
  salesSectionFromSearch,
  salesStepKey,
  type SalesFlowEvent,
  type SalesFlowState,
  type SalesStepsInput,
} from './salesQuotationPage';

const flow = (over: Partial<SalesFlowState> = {}): SalesFlowState => ({ isCurrent: true, stage: 'SALES', toStatus: 'RELEASED', availableActions: [], ...over });
const input = (over: Partial<SalesStepsInput> = {}): SalesStepsInput => ({
  flow: flow(),
  offerStep: null,
  offerReady: null,
  copy: { offered: false, blockedReason: null },
  salesOrder: { canCreate: false, label: 'Create Sales Order' },
  ...over,
});
const labels = (r: ReturnType<typeof salesQuotationSteps>) => [r.primary?.label ?? null, ...r.others.map((s) => s.label)];

describe('Sales quotation page: sections and addresses (R2)', () => {
  it('has the sections in order', () => {
    assert.deepEqual(
      SALES_SECTIONS.map((s) => s.id),
      ['details', 'lines', 'technical', 'offer', 'drums', 'versions', 'workflow']
    );
  });

  it('reads ?section=, and the older ?tab=workflow links', () => {
    assert.equal(salesSectionFromSearch('?inquiry=q1&section=offer'), 'offer');
    assert.equal(salesSectionFromSearch('?inquiry=q1&section=nonsense'), null);
    assert.equal(salesSectionFromSearch('?inquiry=q1&tab=workflow'), 'workflow');
    assert.equal(salesSectionFromSearch('?inquiry=q1&tab=workflow_status'), 'workflow');
    assert.equal(salesSectionFromSearch('?tab=technical_path&inquiry=q1'), null);
    assert.equal(salesSectionFromSearch(''), null);
  });

  it('opens where the Sales work is now', () => {
    assert.equal(defaultSalesSection(flow({ isCurrent: false })), 'details');
    assert.equal(defaultSalesSection(flow()), 'offer');
    assert.equal(defaultSalesSection(flow({ toStatus: 'NOT_SENT' })), 'details');
    assert.equal(defaultSalesSection(flow({ toStatus: 'RETURNED_TO_SALES' })), 'technical');
    assert.equal(defaultSalesSection(flow({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS' })), 'technical');
    assert.equal(defaultSalesSection(flow({ stage: 'COSTING', toStatus: 'RELEASED' })), 'technical');
  });

  it('Costing done: released by the Technical Office and not with Costing', () => {
    assert.equal(salesCostingDone({ stage: 'SALES', toStatus: 'RELEASED' }), true);
    assert.equal(salesCostingDone({ stage: 'COSTING', toStatus: 'RELEASED' }), false);
    assert.equal(salesCostingDone({ stage: 'SALES', toStatus: 'NOT_SENT' }), false);
  });

  it('only Sales representatives and Sales managers get the page', () => {
    assert.equal(isSalesStaff({ roles: ['SALES_REPRESENTATIVE'] }), true);
    assert.equal(isSalesStaff({ roles: ['Sales Manager'] }), true);
    assert.equal(isSalesStaff({ role: 'sales-manager' }), true);
    assert.equal(isSalesStaff({ roles: ['SYSTEM_ADMINISTRATOR'] }), false);
    assert.equal(isSalesStaff({ roles: ['COSTING_USER'] }), false);
    assert.equal(isSalesStaff(null), false);
  });

  it('the offer total shows once priced', () => {
    assert.deepEqual(
      (['CREATE_DRAFT', 'PRICE', 'APPROVE', 'ISSUE', 'DONE', null] as const).map((s) => salesOfferPriced(s)),
      [false, false, true, true, true, false]
    );
  });
});

describe('Sales quotation page: the one next step (R2, D2)', () => {
  it('not sent: Send to Technical Office first, Send to Costing beside it', () => {
    const r = salesQuotationSteps(input({ flow: flow({ toStatus: 'NOT_SENT', availableActions: ['send_to_costing', 'send_to_technical_office'] }) }));
    assert.deepEqual(labels(r), ['Send to Technical Office', 'Send to Costing']);
    assert.equal(r.offerNote, null);
  });

  it('no send the server does not offer (only the owner sends)', () => {
    assert.deepEqual(labels(salesQuotationSteps(input({ flow: flow({ toStatus: 'NOT_SENT' }) }))), [null]);
  });

  it('away with the Technical Office or Costing: no offer step and no send', () => {
    const r = salesQuotationSteps(input({ flow: flow({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', availableActions: ['send_to_costing'] }), offerStep: 'PRICE' }));
    assert.deepEqual(labels(r), [null]);
  });

  it('after Costing done: the offer step is the next step, in order', () => {
    for (const [step, label] of [['CREATE_DRAFT', 'Create draft'], ['PRICE', 'Price'], ['APPROVE', 'Approve pricing'], ['ISSUE', 'Issue']] as const) {
      const r = salesQuotationSteps(input({ offerStep: step, offerReady: true }));
      assert.equal(r.primary?.label, label);
      assert.equal(r.primary?.kind, 'offer');
    }
    assert.equal(salesQuotationSteps(input({ offerStep: 'DONE' })).primary, null);
  });

  it('Issue waits for readiness, with the reason', () => {
    const r = salesQuotationSteps(input({ offerStep: 'ISSUE', offerReady: false }));
    assert.equal(r.primary?.kind === 'offer' && r.primary.disabledReason, 'Not ready to issue yet. The Offer section says why.');
    assert.equal(salesQuotationSteps(input({ offerStep: 'ISSUE', offerReady: null })).primary?.kind === 'offer', true);
  });

  it('Approve pricing (D2): the owner or pricer waits with a line; a Sales manager gets the button', () => {
    const waiting = salesQuotationSteps(input({ offerStep: 'APPROVE', offerApprove: { view: 'WAITING', text: 'Waiting for a Sales manager.' } }));
    assert.equal(waiting.primary, null);
    assert.equal(waiting.offerNote, 'Waiting for a Sales manager.');
    const manager = salesQuotationSteps(input({ offerStep: 'APPROVE', offerApprove: { view: 'BUTTON', text: null } }));
    assert.equal(manager.primary?.label, 'Approve pricing');
    assert.equal(manager.offerNote, null);
    // An older server sends no answer: the button, as before.
    assert.equal(salesQuotationSteps(input({ offerStep: 'APPROVE' })).primary?.label, 'Approve pricing');
  });

  it('Approve pricing (D2): an unknown pricer means Price again first, with the reason', () => {
    const r = salesQuotationSteps(input({ offerStep: 'APPROVE', offerApprove: { view: 'REPRICE', text: 'Price it again.' } }));
    assert.equal(r.primary?.kind === 'offer' && r.primary.step, 'PRICE');
    assert.equal(r.primary?.label, 'Price');
    assert.equal(r.offerNote, 'Price it again.');
  });

  it('a Sales order to create comes first; copy is never the first step on the current version', () => {
    const r = salesQuotationSteps(input({ offerStep: 'DONE', salesOrder: { canCreate: true, label: 'Create Sales Order' }, copy: { offered: true, blockedReason: null } }));
    assert.deepEqual(labels(r), ['Create Sales Order', 'Copy to new version']);
    const copyOnly = salesQuotationSteps(input({ offerStep: 'DONE', copy: { offered: true, blockedReason: 'A newer version exists.' } }));
    assert.equal(copyOnly.primary, null);
    assert.deepEqual(copyOnly.others.map((s) => s.kind), ['copy']);
  });

  it('an older version: only Copy to new version', () => {
    const r = salesQuotationSteps(input({ flow: flow({ isCurrent: false, availableActions: ['send_to_technical_office'] }), offerStep: 'PRICE', copy: { offered: true, blockedReason: null } }));
    assert.deepEqual(labels(r), ['Copy to new version']);
    assert.deepEqual(labels(salesQuotationSteps(input({ flow: flow({ isCurrent: false }) }))), [null]);
  });

  it('step keys are stable', () => {
    assert.equal(salesStepKey({ kind: 'flow', action: 'send_to_costing', label: 'x' }), 'send_to_costing');
    assert.equal(salesStepKey({ kind: 'offer', step: 'CREATE_DRAFT', label: 'x', disabledReason: null }), 'offer-create_draft');
    assert.equal(salesStepKey({ kind: 'copy', label: 'x', disabledReason: null }), 'copy');
    assert.equal(salesStepKey({ kind: 'sales_order', label: 'x' }), 'sales_order');
  });
});

describe('Sales quotation page: what the departments said', () => {
  const ev = (over: Partial<SalesFlowEvent>): SalesFlowEvent => ({
    id: 'e', versionNo: 1, action: 'release', actionLabel: 'Released', department: 'TECHNICAL_OFFICE', actorName: 'T', comment: null, answer: null, createdAt: '2026-12-01T00:00:00Z', ...over,
  });

  it('keeps the Technical Office, Procurement and Costing steps that say something, newest first', () => {
    const answers = departmentAnswers([
      ev({ id: 'a', comment: 'Released with notes', createdAt: '2026-12-02T00:00:00Z' }),
      ev({ id: 'b', comment: '   ' }),
      ev({ id: 'c', department: 'SALES', comment: 'A question' }),
      ev({ id: 'd', department: 'PROCUREMENT', answer: 'AVAILABLE', createdAt: '2026-12-03T00:00:00Z' }),
      ev({ id: 'e', department: 'COSTING', comment: 'Costed', createdAt: '2026-12-01T12:00:00Z' }),
    ]);
    assert.deepEqual(answers.map((a) => a.id), ['d', 'a', 'e']);
  });
});
