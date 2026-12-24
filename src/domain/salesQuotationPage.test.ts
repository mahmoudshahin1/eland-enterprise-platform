import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SALES_SECTIONS,
  defaultSalesSection,
  departmentAnswers,
  isSalesPathQuotation,
  isSalesStaff,
  salesPathResults,
  userRoleCodes,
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

  it('roles are read the one way the app normalises them', () => {
    assert.deepEqual([...userRoleCodes({ roles: ['Sales Manager', ' costing-user '], role: 'sales_representative' })].sort(), ['COSTING_USER', 'SALES_MANAGER', 'SALES_REPRESENTATIVE']);
    assert.equal(userRoleCodes(null).size, 0);
  });

  it('the page is for a quotation Sales made on the Technical Office path only', () => {
    assert.equal(isSalesPathQuotation({ onTechnicalOfficePath: true, recordNoun: 'Quotation' }), true);
    assert.equal(isSalesPathQuotation({ onTechnicalOfficePath: false, recordNoun: 'Inquiry' }), false, 'VIP (Eland) inquiry');
    assert.equal(isSalesPathQuotation({ onTechnicalOfficePath: true, recordNoun: 'Inquiry' }), false);
    assert.equal(isSalesPathQuotation(null), false);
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

  it('Send back to Costing is a second step after Costing done, never the first, and gone once issued', () => {
    const at = (offerStep: 'PRICE' | 'DONE' | null) => salesQuotationSteps(input({ flow: { isCurrent: true, stage: 'SALES', toStatus: 'RELEASED', availableActions: ['return_to_costing'] }, offerStep }));
    assert.deepEqual([at('PRICE').primary?.label, at('PRICE').others.map((s) => s.label)], ['Price', ['Send back to Costing']]);
    assert.equal(at(null).primary, null);
    assert.deepEqual(at('DONE').others, []);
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

  it('waiting for approval (D2): no primary step; a send the server offers stays beside the waiting line', () => {
    const r = salesQuotationSteps(
      input({
        flow: flow({ availableActions: ['send_to_costing'] }),
        offerStep: 'APPROVE',
        offerApprove: { view: 'WAITING', text: 'Waiting for a Sales manager to approve the pricing.' },
      })
    );
    assert.equal(r.primary, null);
    assert.deepEqual(r.others.map((s) => s.kind === 'flow' && s.action), ['send_to_costing']);
    assert.equal(r.offerNote, 'Waiting for a Sales manager to approve the pricing.');
    // Copy stays beside it too.
    const withCopy = salesQuotationSteps(
      input({ flow: flow({ availableActions: ['send_to_costing'] }), offerStep: 'APPROVE', offerApprove: { view: 'WAITING', text: 'Waiting.' }, copy: { offered: true, blockedReason: null } })
    );
    assert.equal(withCopy.primary, null);
    assert.deepEqual(labels(withCopy), [null, 'Send to Costing', 'Copy to new version']);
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

describe('Sales quotation page: the results stated on Technical Office & Costing', () => {
  const ev = (over: Partial<SalesFlowEvent>): SalesFlowEvent => ({
    id: 'e', versionNo: 2, action: 'release', actionLabel: 'Released', department: 'TECHNICAL_OFFICE', actorName: 'Tarek TO', comment: null, answer: null, createdAt: '2026-12-01T00:00:00Z', ...over,
  });
  const at = (over: Partial<SalesFlowState>, events: SalesFlowEvent[]) => salesPathResults({ ...flow(over), versionNo: 2, events });
  const sent = ev({ id: 's', action: 'send_to_technical_office', department: 'SALES', actorName: 'Sara Sales', createdAt: '2026-11-30T00:00:00Z' });

  it('not sent yet: nobody, no time', () => {
    const r = at({ toStatus: 'NOT_SENT' }, []);
    assert.equal(r.technicalOffice.state, 'not_sent');
    assert.equal(r.technicalOffice.by, null);
    assert.equal(r.costing.state, 'not_yet');
  });

  it('with the Technical Office: sent by whom and when', () => {
    const r = at({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS' }, [sent]);
    assert.deepEqual([r.technicalOffice.state, r.technicalOffice.label, r.technicalOffice.byVerb, r.technicalOffice.by, r.technicalOffice.at], ['with_technical_office', 'With the Technical Office', 'Sent by', 'Sara Sales', '2026-11-30T00:00:00Z']);
    assert.equal(r.costing.state, 'not_yet');
  });

  it('returned and rejected: by whom and when, even without a comment', () => {
    const returned = at({ toStatus: 'RETURNED_TO_SALES' }, [sent, ev({ id: 'r', action: 'return_to_sales', createdAt: '2026-12-02T00:00:00Z' })]);
    assert.deepEqual([returned.technicalOffice.label, returned.technicalOffice.byVerb, returned.technicalOffice.by, returned.technicalOffice.at, returned.technicalOffice.comment], ['Returned to Sales', 'Returned by', 'Tarek TO', '2026-12-02T00:00:00Z', null]);
    const rejected = at({ stage: 'CLOSED', toStatus: 'REJECTED' }, [ev({ id: 'x', action: 'reject', actorName: null, comment: 'Not our product.' })]);
    assert.deepEqual([rejected.technicalOffice.label, rejected.technicalOffice.by, rejected.technicalOffice.comment], ['Rejected', 'System', 'Not our product.']);
  });

  it('released: at Costing, a question with Costing, then Costing done (by whom and when)', () => {
    const release = ev({ id: 'rel', action: 'release', createdAt: '2026-12-03T00:00:00Z' });
    const atCosting = at({ stage: 'COSTING' }, [sent, release]);
    assert.deepEqual([atCosting.technicalOffice.state, atCosting.technicalOffice.by], ['released', 'Tarek TO']);
    assert.deepEqual([atCosting.costing.state, atCosting.costing.label, atCosting.costing.at], ['at_costing', 'At Costing', '2026-12-03T00:00:00Z']);

    const done = ev({ id: 'd', action: 'costing_complete', department: 'COSTING', actorName: 'Cora Costing', createdAt: '2026-12-05T00:00:00Z' });
    const doneR = at({ stage: 'SALES' }, [sent, release, done]);
    assert.deepEqual([doneR.costing.state, doneR.costing.label, doneR.costing.byVerb, doneR.costing.by, doneR.costing.at], ['done', 'Costing done', 'Done by', 'Cora Costing', '2026-12-05T00:00:00Z']);

    const question = ev({ id: 'q', action: 'send_to_costing', department: 'SALES', actorName: 'Sara Sales', createdAt: '2026-12-06T00:00:00Z' });
    const asked = at({ stage: 'COSTING_QUESTION' }, [sent, release, done, question]);
    assert.deepEqual([asked.costing.state, asked.costing.by, asked.costing.at], ['question', 'Sara Sales', '2026-12-06T00:00:00Z']);
  });

  it('a question sent to Costing before the Technical Office released it shows the question is with Costing', () => {
    const question = ev({ id: 'q', action: 'send_to_costing', department: 'SALES', actorName: 'Sara Sales', createdAt: '2026-12-06T00:00:00Z' });
    const notSent = at({ stage: 'COSTING_QUESTION', toStatus: 'NOT_SENT' }, [question]);
    assert.deepEqual([notSent.technicalOffice.state, notSent.costing.state, notSent.costing.label, notSent.costing.by], ['not_sent', 'question', 'Question with Costing', 'Sara Sales']);
    const returned = at({ stage: 'COSTING_QUESTION', toStatus: 'RETURNED_TO_SALES' }, [sent, ev({ id: 'r', action: 'return_to_sales' }), question]);
    assert.deepEqual([returned.technicalOffice.state, returned.costing.state, returned.costing.at], ['returned', 'question', '2026-12-06T00:00:00Z']);
  });

  const copied = ev({ id: 'nv', action: 'new_version', department: 'SALES', actorName: 'Sara Sales', comment: 'Copied to V3.', createdAt: '2026-12-08T00:00:00Z' });

  it('replaced while at Costing: released, closed by a new version before Costing finished', () => {
    const release = ev({ id: 'rel', action: 'release', createdAt: '2026-12-03T00:00:00Z' });
    const r = at({ stage: 'CLOSED', toStatus: 'RELEASED', isCurrent: false }, [sent, release, copied]);
    assert.deepEqual([r.technicalOffice.state, r.technicalOffice.label], ['released', 'Released']);
    assert.deepEqual([r.costing.state, r.costing.label, r.costing.byVerb, r.costing.by, r.costing.at], ['replaced_at_costing', 'Replaced while at Costing', 'Replaced by', 'Sara Sales', '2026-12-08T00:00:00Z']);
    // Costing had finished: the version keeps its result.
    const done = ev({ id: 'd', action: 'costing_complete', department: 'COSTING', actorName: 'Cora Costing', createdAt: '2026-12-05T00:00:00Z' });
    assert.equal(at({ stage: 'CLOSED', toStatus: 'RELEASED', isCurrent: false }, [sent, release, done, copied]).costing.state, 'done');
  });

  it('an older version closed before a result says it was replaced by a new version', () => {
    const r = at({ stage: 'CLOSED', toStatus: 'IN_PROGRESS', isCurrent: false }, [sent, copied]);
    assert.deepEqual([r.technicalOffice.state, r.technicalOffice.label, r.technicalOffice.by, r.technicalOffice.comment], ['replaced', 'Replaced by a new version', 'Sara Sales', 'Copied to V3.']);
    // It never reached Costing: Costing was not involved (R5 review: 'replaced' only once it had reached Costing).
    assert.deepEqual([r.costing.state, r.costing.label], ['not_yet', 'Not at Costing yet']);
    // Returned before it was replaced: the Technical Office's result stays.
    const returned = at({ stage: 'CLOSED', toStatus: 'RETURNED_TO_SALES', isCurrent: false }, [sent, ev({ id: 'r', action: 'return_to_sales' }), copied]);
    assert.deepEqual([returned.technicalOffice.state, returned.costing.state], ['returned', 'not_yet']);
    // Rejected is not replaced, even after a new version was made from it.
    const rejected = at({ stage: 'CLOSED', toStatus: 'REJECTED', isCurrent: false }, [ev({ id: 'x', action: 'reject' }), copied]);
    assert.deepEqual([rejected.technicalOffice.state, rejected.costing.state], ['rejected', 'not_yet']);
  });

  it('an older version still marked at a stage (not current, not closed) is replaced, with the new_version step when there is one', () => {
    const atOffice = at({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', isCurrent: false }, [sent, copied]);
    assert.deepEqual(
      [atOffice.technicalOffice.state, atOffice.technicalOffice.label, atOffice.technicalOffice.by, atOffice.technicalOffice.at],
      ['replaced', 'Replaced by a new version', 'Sara Sales', '2026-12-08T00:00:00Z']
    );
    assert.equal(atOffice.costing.state, 'not_yet', 'never at Costing');
    // No new_version step recorded: still replaced, nobody and no time.
    const noStep = at({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', isCurrent: false }, [sent]);
    assert.deepEqual([noStep.technicalOffice.state, noStep.technicalOffice.by, noStep.technicalOffice.at], ['replaced', null, null]);
    // A draft never sent: replaced at the Technical Office's line too (it can no longer be sent).
    assert.equal(at({ stage: 'SALES', toStatus: 'NOT_SENT', isCurrent: false }, []).technicalOffice.state, 'replaced');
    // At Costing when replaced.
    const release = ev({ id: 'rel', action: 'release', createdAt: '2026-12-03T00:00:00Z' });
    const atCosting = at({ stage: 'COSTING', toStatus: 'RELEASED', isCurrent: false }, [sent, release, copied]);
    assert.deepEqual([atCosting.technicalOffice.state, atCosting.costing.state, atCosting.costing.by], ['released', 'replaced_at_costing', 'Sara Sales']);
    // A question with Costing when replaced: Costing's part is replaced (it had reached Costing), not an open question.
    const question = ev({ id: 'q', action: 'send_to_costing', department: 'SALES', createdAt: '2026-12-06T00:00:00Z' });
    const asked = at({ stage: 'COSTING_QUESTION', toStatus: 'NOT_SENT', isCurrent: false }, [question, copied]);
    assert.deepEqual([asked.technicalOffice.state, asked.costing.state, asked.costing.at], ['replaced', 'replaced', '2026-12-08T00:00:00Z']);
    // The current version is never replaced.
    assert.equal(at({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', isCurrent: true }, [sent, copied]).technicalOffice.state, 'with_technical_office');
  });

  it('Costing says replaced only when the version had reached Costing', () => {
    const question = ev({ id: 'q', action: 'send_to_costing', department: 'SALES', createdAt: '2026-12-06T00:00:00Z' });
    const reply = ev({ id: 'cr', action: 'costing_reply', department: 'COSTING', createdAt: '2026-12-07T00:00:00Z' });
    // Asked Costing, got the answer back, then copied: Costing had been involved.
    const answered = at({ stage: 'CLOSED', toStatus: 'NOT_SENT', isCurrent: false }, [question, reply, copied]);
    assert.deepEqual([answered.costing.state, answered.costing.by], ['replaced', 'Sara Sales']);
    // Only with Sales and the Technical Office: not at Costing yet.
    const inBox = at({ stage: 'CLOSED', toStatus: 'IN_BOX', isCurrent: false }, [sent, copied]);
    assert.deepEqual([inBox.technicalOffice.state, inBox.costing.state, inBox.costing.by], ['replaced', 'not_yet', null]);
  });

  it('only this version\'s steps count', () => {
    const r = at({ stage: 'SALES' }, [ev({ id: 'old', versionNo: 1, action: 'costing_complete', department: 'COSTING' }), ev({ id: 'rel', action: 'release' })]);
    assert.equal(r.costing.state, 'not_yet');
    assert.equal(r.technicalOffice.state, 'released');
  });
});
