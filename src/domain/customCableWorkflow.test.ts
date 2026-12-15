import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  customCableActorFrom,
  customCableCustomerStatusLabel,
  customCableIsApprovedForUse,
  submitCustomCableRequest,
  transitionCustomCable,
  type CustomCableActor,
  type CustomCableSnapshot,
} from './customCableWorkflow';

const none = { canWorkTechnicalOffice: false, canDistributeWork: false, canApproveCustomCable: false, canWorkCosting: false, canWorkSales: false, canApproveCosting: false };
const engineer: CustomCableActor = { userId: 'eng-1', ...none, canWorkTechnicalOffice: true };
const otherEngineer: CustomCableActor = { userId: 'eng-2', ...none, canWorkTechnicalOffice: true };
const manager: CustomCableActor = { userId: 'mgr-1', ...none, canWorkTechnicalOffice: true, canDistributeWork: true, canApproveCustomCable: true };
const admin: CustomCableActor = { userId: 'adm-1', ...none, canDistributeWork: true, canApproveCustomCable: true };
const costing: CustomCableActor = { userId: 'cost-1', ...none, canWorkCosting: true };
const sales: CustomCableActor = { userId: 'sales-1', ...none, canWorkSales: true };

const start: CustomCableSnapshot = submitCustomCableRequest().next;

function run(snapshot: CustomCableSnapshot, action: Parameters<typeof transitionCustomCable>[1], actor: CustomCableActor, reason?: string) {
  const result = transitionCustomCable(snapshot, action, actor, { reason });
  if (result.ok === false) throw new Error(`${result.code}: ${result.message}`);
  return result;
}

describe('customCableWorkflow', () => {
  it('submitting a custom cable request notifies the Technical Office', () => {
    const submitted = submitCustomCableRequest();
    assert.deepEqual(submitted.next, { state: 'SUBMITTED_TO_TO', holderUserId: null });
    assert.equal(submitted.event, 'CUSTOMER_TO_TO');
  });

  it('happy path: Customer → TO manager assign → TO engineer → TO manager approval → Costing → Sales → Customer', () => {
    const assigned = transitionCustomCable(start, 'assign', manager, { assigneeUserId: 'eng-1' });
    assert.equal(assigned.ok, true);
    if (!assigned.ok) return;
    assert.deepEqual(assigned.next, { state: 'TO_IN_REVIEW', holderUserId: 'eng-1' });
    assert.equal(assigned.event, 'TO_ASSIGNED_TO_ENGINEER');

    const created = run(assigned.next, 'mark_cable_created', engineer);
    assert.equal(created.next.state, 'CABLE_CREATED');

    const approved = run(created.next, 'approve', manager);
    assert.equal(approved.next.state, 'COSTING_IN_PROGRESS');
    assert.equal(approved.event, 'TO_TO_COSTING');

    const costed = run(approved.next, 'complete_costing', costing);
    assert.equal(costed.next.state, 'SALES_READY');
    assert.equal(costed.event, 'COSTING_TO_SALES');

    const notified = run(costed.next, 'notify_customer', sales);
    assert.equal(notified.next.state, 'CUSTOMER_NOTIFIED');
    assert.equal(notified.event, 'SALES_TO_CUSTOMER');
  });

  it('a Technical Office engineer cannot approve; only a manager or administrator can', () => {
    const created: CustomCableSnapshot = { state: 'CABLE_CREATED', holderUserId: 'eng-1' };
    const denied = transitionCustomCable(created, 'approve', engineer);
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, 'FORBIDDEN');
    assert.ok(transitionCustomCable(created, 'approve', manager).ok);
    assert.ok(transitionCustomCable(created, 'approve', admin).ok);
  });

  it('approval requires a created cable (no skipping take / create)', () => {
    for (const state of ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'COSTING_IN_PROGRESS', 'SALES_READY'] as const) {
      const r = transitionCustomCable({ state, holderUserId: 'eng-1' }, 'approve', manager);
      assert.equal(r.ok, false, state);
      if (!r.ok) assert.equal(r.code, 'INVALID_STATE');
    }
  });

  it('only the holder (or a manager) can continue an in-review request', () => {
    const inReview: CustomCableSnapshot = { state: 'TO_IN_REVIEW', holderUserId: 'eng-1' };
    const stolen = transitionCustomCable(inReview, 'mark_cable_created', otherEngineer);
    assert.equal(stolen.ok, false);
    if (!stolen.ok) assert.equal(stolen.code, 'NOT_HOLDER');
    assert.ok(transitionCustomCable(inReview, 'mark_cable_created', manager).ok);
    const release = transitionCustomCable(inReview, 'release', otherEngineer);
    assert.equal(release.ok, false);
    assert.equal(transitionCustomCable(inReview, 'release', engineer).ok, false, 'engineers cannot release');
    const takeDenied = transitionCustomCable(start, 'take', engineer);
    assert.equal(takeDenied.ok, false, 'Option A: engineers cannot self-claim from the pool');
    if (!takeDenied.ok) assert.equal(takeDenied.code, 'FORBIDDEN');
    assert.equal(transitionCustomCable(start, 'take', manager).ok, false, 'managers never take');
    assert.deepEqual(run(start, 'mark_cable_created', manager).next, { state: 'CABLE_CREATED', holderUserId: 'mgr-1' }, 'manager works directly');
    assert.deepEqual(run(inReview, 'release', manager).next, { state: 'SUBMITTED_TO_TO', holderUserId: null });
  });

  it('engineer take is always forbidden under Option A regardless of state', () => {
    const r = transitionCustomCable({ state: 'TO_IN_REVIEW', holderUserId: 'eng-1' }, 'take', otherEngineer);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, 'FORBIDDEN');
  });

  it('rejecting is Tech Lead (manager) or administrator only, needs a reason and notifies the customer', () => {
    const noReason = transitionCustomCable({ state: 'TO_IN_REVIEW', holderUserId: 'eng-1' }, 'reject', manager, { reason: '  ' });
    assert.equal(noReason.ok, false);
    if (!noReason.ok) assert.equal(noReason.code, 'REASON_REQUIRED');
    for (const state of ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED'] as const) {
      const byHolder = transitionCustomCable({ state, holderUserId: 'eng-1' }, 'reject', engineer, { reason: 'x' });
      assert.equal(byHolder.ok, false, `engineer must not reject in ${state}`);
      if (!byHolder.ok) assert.equal(byHolder.code, 'FORBIDDEN');
    }
    const rejected = run({ state: 'TO_IN_REVIEW', holderUserId: 'eng-1' }, 'reject', manager, 'Not manufacturable');
    assert.equal(rejected.next.state, 'REJECTED');
    assert.equal(rejected.event, 'TO_REJECTED');
    assert.equal(run({ state: 'CABLE_CREATED', holderUserId: 'eng-1' }, 'reject', admin, 'x').next.state, 'REJECTED');
    assert.equal(transitionCustomCable({ state: 'COSTING_IN_PROGRESS', holderUserId: null }, 'reject', manager, { reason: 'x' }).ok, false);
  });

  it('submitting for approval notifies the Tech Lead and keeps the engineer as holder', () => {
    const submitted = run({ state: 'TO_IN_REVIEW', holderUserId: 'eng-1' }, 'mark_cable_created', engineer);
    assert.deepEqual(submitted.next, { state: 'CABLE_CREATED', holderUserId: 'eng-1' });
    assert.equal(submitted.event, 'TO_SUBMITTED_FOR_APPROVAL');
  });

  it('the Tech Lead returns a submitted cable to the same engineer with a reason', () => {
    const created: CustomCableSnapshot = { state: 'CABLE_CREATED', holderUserId: 'eng-1' };
    const returned = run(created, 'return_to_engineer', manager, 'Fix the armour layer');
    assert.deepEqual(returned.next, { state: 'TO_IN_REVIEW', holderUserId: 'eng-1' });
    assert.equal(returned.event, 'TO_RETURNED_TO_ENGINEER');

    const byEngineer = transitionCustomCable(created, 'return_to_engineer', engineer, { reason: 'x' });
    assert.equal(byEngineer.ok, false);
    if (!byEngineer.ok) assert.equal(byEngineer.code, 'FORBIDDEN');
    const noReason = transitionCustomCable(created, 'return_to_engineer', manager, { reason: ' ' });
    assert.equal(noReason.ok, false);
    if (!noReason.ok) assert.equal(noReason.code, 'REASON_REQUIRED');
    const wrongState = transitionCustomCable({ state: 'TO_IN_REVIEW', holderUserId: 'eng-1' }, 'return_to_engineer', manager, { reason: 'x' });
    assert.equal(wrongState.ok, false);
    const noHolder = transitionCustomCable({ state: 'CABLE_CREATED', holderUserId: null }, 'return_to_engineer', manager, { reason: 'x' });
    assert.equal(noHolder.ok, false);
    if (!noHolder.ok) assert.equal(noHolder.code, 'ASSIGNEE_REQUIRED');
  });

  it('Costing can return the cable to the Technical Office with a reason; it can then be reassigned', () => {
    const inCosting: CustomCableSnapshot = { state: 'COSTING_IN_PROGRESS', holderUserId: null };
    const noReason = transitionCustomCable(inCosting, 'return_to_to', costing);
    assert.equal(noReason.ok, false);
    const returned = run(inCosting, 'return_to_to', costing, 'BOM line missing');
    assert.equal(returned.next.state, 'RETURNED_TO_TO');
    assert.equal(returned.event, 'COSTING_RETURNED_TO_TO');
    const reassigned = transitionCustomCable(returned.next, 'assign', manager, { assigneeUserId: 'eng-1' });
    assert.equal(reassigned.ok, true);
    if (reassigned.ok) assert.deepEqual(reassigned.next, { state: 'TO_IN_REVIEW', holderUserId: 'eng-1' });
  });

  it('role separation: each stage is only available to its own department', () => {
    assert.equal(transitionCustomCable({ state: 'COSTING_IN_PROGRESS', holderUserId: null }, 'complete_costing', sales).ok, false);
    assert.equal(transitionCustomCable({ state: 'COSTING_IN_PROGRESS', holderUserId: null }, 'complete_costing', engineer).ok, false);
    assert.equal(transitionCustomCable({ state: 'SALES_READY', holderUserId: null }, 'notify_customer', costing).ok, false);
    assert.equal(transitionCustomCable(start, 'take', costing).ok, false);
    assert.equal(transitionCustomCable(start, 'take', sales).ok, false);
  });

  it('terminal states accept no further action', () => {
    for (const state of ['REJECTED', 'CUSTOMER_NOTIFIED'] as const) {
      for (const action of ['take', 'release', 'mark_cable_created', 'approve', 'return_to_engineer', 'reject', 'complete_costing', 'return_to_to', 'notify_customer'] as const) {
        const r = transitionCustomCable({ state, holderUserId: null }, action, { ...manager, canWorkCosting: true, canWorkSales: true }, { reason: 'x' });
        assert.equal(r.ok, false, `${state}/${action}`);
      }
    }
  });

  it('customer-facing labels and drum-optimization gate', () => {
    assert.equal(customCableCustomerStatusLabel('SUBMITTED_TO_TO'), 'Pending Technical Office');
    assert.equal(customCableCustomerStatusLabel('COSTING_IN_PROGRESS'), 'In pricing');
    assert.equal(customCableCustomerStatusLabel('CUSTOMER_NOTIFIED'), 'Ready — awaiting your approval');
    assert.equal(customCableIsApprovedForUse('CABLE_CREATED'), false);
    assert.equal(customCableIsApprovedForUse('COSTING_IN_PROGRESS'), true);
    assert.equal(customCableIsApprovedForUse('REJECTED'), false);
  });

  describe('STANDARD costing approval', () => {
    const costingManager: CustomCableActor = { ...costing, userId: 'k2', canApproveCosting: true };
    it('standardCompleteCostingNeedsApproval', () => {
      const r = transitionCustomCable({ state: 'COSTING_IN_PROGRESS', holderUserId: null, processCode: 'STANDARD_WORKFLOW' }, 'complete_costing', costing);
      assert.deepEqual(r, { ok: true, next: { state: 'COSTING_APPROVAL', holderUserId: null }, event: 'COSTING_TO_COSTING_APPROVAL' });
    });
    it('a Costing manager completing a STANDARD request goes straight to Sales', () => {
      const r = transitionCustomCable({ state: 'COSTING_IN_PROGRESS', holderUserId: null, processCode: 'STANDARD_WORKFLOW' }, 'complete_costing', costingManager);
      assert.deepEqual(r, { ok: true, next: { state: 'SALES_READY', holderUserId: null }, event: 'COSTING_TO_SALES' });
    });
    it('VIP and legacy null still go straight to Sales', () => {
      for (const processCode of ['VIP_FAST_TRACK', null]) {
        const r = transitionCustomCable({ state: 'COSTING_IN_PROGRESS', holderUserId: null, processCode }, 'complete_costing', costing);
        assert.equal(r.ok && r.next.state, 'SALES_READY');
        assert.equal(r.ok && r.event, 'COSTING_TO_SALES');
      }
    });
    it('only a Costing manager approves costing', () => {
      const snap: CustomCableSnapshot = { state: 'COSTING_APPROVAL', holderUserId: null, processCode: 'STANDARD_WORKFLOW' };
      assert.equal(transitionCustomCable(snap, 'approve_costing', costing).ok, false);
      const r = transitionCustomCable(snap, 'approve_costing', costingManager);
      assert.equal(r.ok && r.next.state, 'SALES_READY');
      assert.equal(r.ok && r.event, 'COSTING_TO_SALES');
    });
    it('return_costing needs a reason and goes back to costing', () => {
      const snap: CustomCableSnapshot = { state: 'COSTING_APPROVAL', holderUserId: null, processCode: 'STANDARD_WORKFLOW' };
      const denied = transitionCustomCable(snap, 'return_costing', costingManager);
      assert.equal(denied.ok === false && denied.code, 'REASON_REQUIRED');
      const r = transitionCustomCable(snap, 'return_costing', costingManager, { reason: 'Copper price outdated' });
      assert.equal(r.ok && r.next.state, 'COSTING_IN_PROGRESS');
      assert.equal(r.ok && r.event, 'COSTING_APPROVAL_RETURNED');
    });
    it('COSTING_MANAGER role maps to canApproveCosting', () => {
      assert.equal(customCableActorFrom({ id: 'k2', roles: ['COSTING_MANAGER'] }).canApproveCosting, true);
      assert.equal(customCableActorFrom({ id: 'k1', roles: ['COSTING_USER'] }).canApproveCosting, false);
    });
  });
});

describe('supervisor assign', () => {
  const toEngineer: CustomCableActor = { ...engineer, canDistributeWork: true, canApproveCosting: false, supervisedEngineerIds: [] };
  const sup: CustomCableActor = { ...toEngineer, userId: 's1', supervisedEngineerIds: ['e1'] };
  it('supervisor assigns an engineer of the team', () => {
    const r = transitionCustomCable({ state: 'SUBMITTED_TO_TO', holderUserId: null }, 'assign', sup, { assigneeUserId: 'e1' });
    assert.deepEqual(r.ok && r.next, { state: 'TO_IN_REVIEW', holderUserId: 'e1' });
    assert.equal(r.ok && r.event, 'TO_ASSIGNED_TO_ENGINEER');
  });
  it('assigning to oneself sends no notification', () => {
    const r = transitionCustomCable({ state: 'SUBMITTED_TO_TO', holderUserId: null }, 'assign', manager, { assigneeUserId: 'mgr-1' });
    assert.equal(r.ok && r.event, null);
  });
  it('assigning outside the team is NOT_IN_TEAM', () => {
    const r = transitionCustomCable({ state: 'SUBMITTED_TO_TO', holderUserId: null }, 'assign', sup, { assigneeUserId: 'e7' });
    assert.equal(r.ok === false && r.code, 'NOT_IN_TEAM');
  });
  it('an approver may reassign a request already in review', () => {
    const r = transitionCustomCable({ state: 'TO_IN_REVIEW', holderUserId: 'e1' }, 'assign', manager, { assigneeUserId: 'e2' });
    assert.deepEqual(r.ok && r.next, { state: 'TO_IN_REVIEW', holderUserId: 'e2' });
  });
  it('assign needs an assignee and a Technical Office state', () => {
    assert.equal(transitionCustomCable({ state: 'SUBMITTED_TO_TO', holderUserId: null }, 'assign', sup, {}).ok, false);
    assert.equal(transitionCustomCable({ state: 'CABLE_CREATED', holderUserId: 'e1' }, 'assign', sup, { assigneeUserId: 'e1' }).ok, false);
  });
});
