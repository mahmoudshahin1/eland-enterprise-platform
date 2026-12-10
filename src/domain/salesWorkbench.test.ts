import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkSalesAction, deriveSalesState, salesActionsFor } from './salesWorkbench';
import { buildSalesTimeline } from './salesSlaTimeline';

const rep = { userId: 'rep1', isManager: false };
const manager = { userId: 'mgr', isManager: true };

describe('sales workbench rules', () => {
  it('derives the state from outcome, quotation and assignment', () => {
    assert.equal(deriveSalesState({ salesOutcome: null, assigneeUserId: null, quotationStatus: null }), 'READY_FOR_SALES');
    assert.equal(deriveSalesState({ salesOutcome: null, assigneeUserId: 'a', quotationStatus: 'DRAFT' }), 'IN_PROGRESS');
    assert.equal(deriveSalesState({ salesOutcome: null, assigneeUserId: 'a', quotationStatus: 'SUBMITTED' }), 'QUOTED');
    assert.equal(deriveSalesState({ salesOutcome: null, assigneeUserId: 'a', quotationStatus: 'ACCEPTED' }), 'WON');
    assert.equal(deriveSalesState({ salesOutcome: 'LOST', assigneeUserId: 'a', quotationStatus: 'SUBMITTED' }), 'LOST');
  });

  it('refuses take/assign on an assigned request with a CONFLICT (409 message)', () => {
    const take = checkSalesAction('take', 'IN_PROGRESS', 'rep2', rep, false);
    assert.deepEqual(take, { ok: false, code: 'CONFLICT', message: 'Request is already assigned. Release it first.' });
    assert.equal(checkSalesAction('assign', 'IN_PROGRESS', 'rep2', manager, false, { assigneeUserId: 'x' }).ok, false);
  });

  it('hides Take/Assign when assigned and gates the rest on holder or manager', () => {
    const flags = salesActionsFor('IN_PROGRESS', 'rep1', rep, false);
    assert.equal(flags.canTake || flags.canAssign, false);
    assert.equal(flags.canRelease && flags.canMarkWon && flags.canReturnToCosting, true);
    assert.equal(flags.canReturnToTechnicalOffice, false);
    assert.equal(salesActionsFor('IN_PROGRESS', 'rep2', rep, true).canRelease, false);
    assert.equal(salesActionsFor('IN_PROGRESS', 'rep2', manager, true).canReturnToTechnicalOffice, true);
    assert.equal(salesActionsFor('READY_FOR_SALES', null, rep, false).canAssign, false);
    assert.equal(salesActionsFor('READY_FOR_SALES', null, manager, false).canAssign, true);
  });

  it('builds a timeline with dashes for missing stamps', () => {
    const t = buildSalesTimeline({
      openedAt: '2026-01-01T00:00:00Z',
      engineerName: null,
      engineerAssignedAt: null,
      technicalApprovedAt: null,
      technicalApprovedBy: null,
      autoCostedAt: null,
      salesReceivedAt: '2026-01-02T00:00:00Z',
      salesAssignedAt: null,
      salesAssigneeName: null,
      quotedAt: null,
      salesClosedAt: '2026-01-03T00:00:00Z',
      salesOutcome: 'WON',
    });
    assert.equal(t.total, '2d');
    assert.equal(t.steps.find((s) => s.key === 'technical')?.duration, '—');
  });
});

describe('rc7 manager never takes', () => {
  it('reps take unassigned requests; the manager assigns or acts directly', () => {
    const rep = { userId: 'rep1', isManager: false };
    const manager = { userId: 'mgr', isManager: true };
    assert.equal(salesActionsFor('READY_FOR_SALES', null, rep, false).canTake, true);
    assert.equal(salesActionsFor('READY_FOR_SALES', null, manager, false).canTake, false);
    assert.equal(salesActionsFor('READY_FOR_SALES', null, manager, false).canAssign, true);
    assert.equal(salesActionsFor('READY_FOR_SALES', null, manager, false).canMarkWon, true);
    assert.equal(checkSalesAction('take', 'READY_FOR_SALES', null, manager, false).ok, false);
  });
});
