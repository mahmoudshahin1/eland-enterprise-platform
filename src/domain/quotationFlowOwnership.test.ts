import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FLOW_LOCK_META_KEY,
  FlowRuleError,
  PLANNING_VIEW_ONLY,
  availableFlowActions,
  computeFlowCounters,
  currentDepartmentCounterDetailed,
  flowActorRoles,
  flowOwnerOf,
  flowWriteLockedReason,
  planFlowTransition,
  readFlowLockMeta,
  readOnlyBanner,
  regionClassification,
  type FlowState,
} from './quotationFlow';

/** R13-3: ownership by stage, Reject for the manager role only, Costing's return, D1 routing, Planning view-only, clock hours. */
const sales = flowActorRoles({ roles: ['SALES_REPRESENTATIVE'] });
const engineer = flowActorRoles({ roles: ['TECHNICAL_OFFICE_ENGINEER'] });
const manager = flowActorRoles({ roles: ['TECHNICAL_OFFICE_MANAGER'] });
const admin = flowActorRoles({ roles: ['SYSTEM_ADMINISTRATOR'] });
const costing = flowActorRoles({ roles: ['COSTING_USER'] });
const planning = flowActorRoles({ roles: ['PLANNING_USER'] });

const working: FlowState = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'eng1', lastHolderUserId: 'eng1', roundNo: 1 };
const inBox: FlowState = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, roundNo: 1 };
const atCosting: FlowState = { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null, lastHolderUserId: 'eng1', roundNo: 1 };

function refused(fn: () => unknown, code: string) {
  assert.throws(fn, (err: unknown) => err instanceof FlowRuleError && err.code === code);
}

describe('Reject belongs to the Technical Office manager role (R13-3, rule 3)', () => {
  const reject = { action: 'reject' as const, comment: 'We do not make it', rejectReasonCode: 'MISSING_TECHNICAL_DATA' };

  it('a manager with a reason and a comment closes the version as rejected', () => {
    const t = planFlowTransition(working, { ...reject, actorUserId: 'm1', roles: manager });
    assert.equal(t.next.stage, 'CLOSED');
    assert.equal(t.next.toStatus, 'REJECTED');
    // Also from the box, where nobody holds it yet.
    assert.equal(planFlowTransition(inBox, { ...reject, actorUserId: 'm1', roles: manager }).next.toStatus, 'REJECTED');
  });

  it('an administrator cannot reject', () => {
    refused(() => planFlowTransition(working, { ...reject, actorUserId: 'a1', roles: admin }), 'FORBIDDEN');
  });

  it('the holder engineer cannot reject', () => {
    refused(() => planFlowTransition(working, { ...reject, actorUserId: 'eng1', roles: engineer }), 'FORBIDDEN');
  });

  it('Sales, Costing and Planning cannot reject', () => {
    for (const roles of [sales, costing, planning]) refused(() => planFlowTransition(working, { ...reject, actorUserId: 'x', roles }), 'FORBIDDEN');
  });

  it('it needs a reason and a comment', () => {
    refused(() => planFlowTransition(working, { action: 'reject', actorUserId: 'm1', roles: manager, comment: 'x' }), 'REASON_REQUIRED');
    refused(() => planFlowTransition(working, { action: 'reject', actorUserId: 'm1', roles: manager, rejectReasonCode: '  ', comment: 'x' }), 'REASON_REQUIRED');
    refused(() => planFlowTransition(working, { action: 'reject', actorUserId: 'm1', roles: manager, rejectReasonCode: 'OTHER', comment: '  ' }), 'REASON_REQUIRED');
  });

  it('only the manager is offered Reject', () => {
    assert.ok(availableFlowActions(working, 'm1', manager).includes('reject'));
    assert.ok(!availableFlowActions(working, 'eng1', engineer).includes('reject'));
    assert.ok(!availableFlowActions(working, 'a1', admin).includes('reject'));
  });
});

describe('Return to Technical Office by Costing (R13-3, rule 7)', () => {
  it('Costing returns it into the Shared Box, unassigned, with the last holder kept in history', () => {
    const t = planFlowTransition(atCosting, { action: 'costing_return_to_technical_office', actorUserId: 'c1', roles: costing, comment: 'Wrong core size' });
    assert.equal(t.next.stage, 'TECHNICAL_OFFICE');
    assert.equal(t.next.toStatus, 'IN_BOX');
    assert.equal(t.next.holderUserId, null);
    assert.equal(t.next.lastHolderUserId, 'eng1');
  });

  it('an administrator may do it too', () => {
    const t = planFlowTransition(atCosting, { action: 'costing_return_to_technical_office', actorUserId: 'a1', roles: admin, comment: 'x' });
    assert.equal(t.next.toStatus, 'IN_BOX');
  });

  it('negative: no comment, wrong stage, or a Technical Office / Sales actor is refused', () => {
    refused(() => planFlowTransition(atCosting, { action: 'costing_return_to_technical_office', actorUserId: 'c1', roles: costing, comment: ' ' }), 'REASON_REQUIRED');
    refused(() => planFlowTransition(working, { action: 'costing_return_to_technical_office', actorUserId: 'c1', roles: costing, comment: 'x' }), 'INVALID_STATE');
    refused(() => planFlowTransition(atCosting, { action: 'costing_return_to_technical_office', actorUserId: 'm1', roles: manager, comment: 'x' }), 'FORBIDDEN');
    refused(() => planFlowTransition(atCosting, { action: 'costing_return_to_technical_office', actorUserId: 's1', roles: sales, comment: 'x' }), 'FORBIDDEN');
  });
});

describe('who owns the quotation, and the read-only banner (rules 8 and 9)', () => {
  it('one department owns it by stage', () => {
    assert.equal(flowOwnerOf({ stage: 'SALES' }).department, 'SALES');
    assert.equal(flowOwnerOf({ stage: 'TECHNICAL_OFFICE', holderUserId: 'eng1' }).userId, 'eng1');
    assert.equal(flowOwnerOf({ stage: 'PROCUREMENT' }).department, 'PROCUREMENT');
    assert.equal(flowOwnerOf({ stage: 'COSTING' }).department, 'COSTING');
    assert.equal(flowOwnerOf({ stage: 'COSTING_QUESTION' }).department, 'COSTING');
    assert.equal(flowOwnerOf({ stage: 'CLOSED' }).department, null);
  });

  it('a non-owner reads "Read only — owned by {department}"; the owner reads nothing', () => {
    const owner = flowOwnerOf({ stage: 'COSTING' });
    assert.equal(readOnlyBanner(owner, ['TECHNICAL_OFFICE']), 'Read only — owned by Costing');
    assert.equal(readOnlyBanner(owner, ['COSTING']), null);
    assert.equal(readOnlyBanner(flowOwnerOf({ stage: 'TECHNICAL_OFFICE' }), ['SALES']), 'Read only — owned by Technical Office');
  });

  it('the write lock follows the owner: the Technical Office is locked out at Costing, and Costing after it returns', () => {
    const atCostingLock = readFlowLockMeta({ [FLOW_LOCK_META_KEY]: { inquiryId: 'inq1', stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null, sentOnce: true } }, 'inq1');
    assert.match(flowWriteLockedReason(atCostingLock, { id: 'eng1', roles: ['TECHNICAL_OFFICE_ENGINEER'] }) || '', /Costing/);
    assert.match(flowWriteLockedReason(atCostingLock, { id: 'm1', roles: ['TECHNICAL_OFFICE_MANAGER'] }) || '', /Costing/);
    assert.equal(flowWriteLockedReason(atCostingLock, { id: 'c1', roles: ['COSTING_USER'] }), null);
    const returnedLock = readFlowLockMeta({ [FLOW_LOCK_META_KEY]: { inquiryId: 'inq1', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, sentOnce: true } }, 'inq1');
    assert.match(flowWriteLockedReason(returnedLock, { id: 'c1', roles: ['COSTING_USER'] }) || '', /Technical Office/);
  });

  it('Sales cannot change lines while the Technical Office owns it', () => {
    const lock = readFlowLockMeta({ [FLOW_LOCK_META_KEY]: { inquiryId: 'inq1', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'eng1', sentOnce: true } }, 'inq1');
    assert.match(flowWriteLockedReason(lock, { id: 's1', roles: ['SALES_REPRESENTATIVE'] }) || '', /Technical Office/);
    assert.match(flowWriteLockedReason(lock, { id: 'eng2', roles: ['TECHNICAL_OFFICE_ENGINEER'] }) || '', /Take the quotation first/);
  });
});

describe('Planning is view-only (rule 10)', () => {
  it('a Planning-only user is refused at every stage, also with no lock at all', () => {
    const planner = { id: 'p1', roles: ['PLANNING_USER'] };
    assert.equal(flowWriteLockedReason(null, planner), PLANNING_VIEW_ONLY);
    for (const stage of ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION', 'CLOSED'] as const) {
      const lock = readFlowLockMeta({ [FLOW_LOCK_META_KEY]: { inquiryId: 'i', stage, toStatus: 'IN_PROGRESS', holderUserId: 'p1', sentOnce: false } }, 'i');
      assert.ok(flowWriteLockedReason(lock, planner), stage);
    }
  });

  it('an administrator keeps the override, and a Planning user who also has another role keeps that role', () => {
    assert.equal(flowWriteLockedReason(null, { id: 'a', roles: ['SYSTEM_ADMINISTRATOR', 'PLANNING_USER'] }), null);
    assert.equal(flowWriteLockedReason(null, { id: 's', roles: ['SALES_REPRESENTATIVE', 'PLANNING_USER'] }), null);
  });

  it('Planning is never offered a workflow action', () => {
    for (const state of [inBox, working, atCosting]) assert.deepEqual(availableFlowActions(state, 'p1', planning), []);
  });
});

describe('the box a quotation lands in after Return to Sales (rule 2, D1)', () => {
  const returned: FlowState = { stage: 'SALES', toStatus: 'RETURNED_TO_SALES', holderUserId: null, lastHolderUserId: 'eng1', roundNo: 1 };

  it('positive: the resubmission lands in the box, unassigned, even when the engineer is known', () => {
    const t = planFlowTransition(returned, { action: 'send_to_technical_office', actorUserId: 's1', roles: sales, previousEngineerId: 'eng1' });
    assert.equal(t.next.toStatus, 'IN_BOX');
    assert.equal(t.next.holderUserId, null);
  });

  it('negative: any other resend keeps the earlier engineer', () => {
    const notSent: FlowState = { stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null };
    const t = planFlowTransition(notSent, { action: 'send_to_technical_office', actorUserId: 's1', roles: sales, previousEngineerId: 'eng1' });
    assert.equal(t.next.holderUserId, 'eng1');
  });
});

describe('classification comes from the region Sales set only (rule 4)', () => {
  it('maps each region and never infers a missing one', () => {
    assert.deepEqual(regionClassification('LOCAL'), { classification: 'Local', subLabel: null });
    assert.deepEqual(regionClassification('EXPORT_EUROPE'), { classification: 'Export', subLabel: 'Europe' });
    assert.deepEqual(regionClassification('EXPORT_AFRICA'), { classification: 'Export', subLabel: 'Africa' });
    assert.deepEqual(regionClassification(null), { classification: 'Region not set', subLabel: null });
    assert.deepEqual(regionClassification(undefined), { classification: 'Region not set', subLabel: null });
  });
});

describe('stage timers: clock hours beside working days, hold excluded (rule 12)', () => {
  const at = (iso: string) => new Date(iso);

  it('counts every clock hour in the stage and leaves hold out', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'take', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: '2026-12-13T08:00:00Z' },
      { action: 'hold', toStage: 'TECHNICAL_OFFICE', toStatus: 'ON_HOLD', createdAt: '2026-12-13T10:00:00Z' },
      { action: 'resume', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: '2026-12-13T16:00:00Z' },
    ];
    const c = currentDepartmentCounterDetailed({ createdAt: '2026-12-10T06:00:00Z', events, now: at('2026-12-13T18:00:00Z') });
    // 06:00→10:00 (4h) + 16:00→18:00 (2h); the six hours on hold are left out.
    assert.equal(c.department, 'TECHNICAL_OFFICE');
    assert.equal(c.clockHours, 6);
  });

  it('the round counters still work after the Costing return reopens the round', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', createdAt: '2026-12-14T06:00:00Z' },
      { action: 'costing_return_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-15T06:00:00Z' },
    ];
    const c = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-16T06:00:00Z') });
    assert.ok(c.technicalOfficeWorkingDays !== undefined);
    const now = currentDepartmentCounterDetailed({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-16T06:00:00Z') });
    assert.equal(now.department, 'TECHNICAL_OFFICE');
    assert.equal(now.clockHours, 24);
  });
});
