import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decideCopyToNewVersion } from './inquiryVersioning';
import { keepServerOwnedPortalMetadata } from './inquiryPortalLifecycle';
import {
  availableFlowActions,
  compareBoxRows,
  computeFlowCounters,
  containerStudyShownByDefault,
  flowActorRoles,
  flowWriteLockedReason,
  FlowRuleError,
  isCairoWorkingDay,
  planFlowTransition,
  readFlowLockMeta,
  flowPricingBlockedReason,
  sendToTechnicalOfficeRefusedReason,
  isSentOnTechnicalOfficePath,
  workingDaysBetween,
  whereNowLabel,
  versionWhereNowLabel,
  type FlowState,
} from './quotationFlow';

const sales = flowActorRoles({ roles: ['SALES_REPRESENTATIVE'] });
const engineer = flowActorRoles({ roles: ['TECHNICAL_OFFICE_ENGINEER'] });
const manager = flowActorRoles({ roles: ['TECHNICAL_OFFICE_MANAGER'] });
const procurement = flowActorRoles({ roles: ['PROCUREMENT_USER'] });
const costing = flowActorRoles({ roles: ['COSTING_USER'] });

const notSent: FlowState = { stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null };
const inBox: FlowState = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, roundNo: 1 };
const working: FlowState = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'eng1', lastHolderUserId: 'eng1', roundNo: 1 };

function rejects(fn: () => unknown, code: string) {
  assert.throws(fn, (err: unknown) => err instanceof FlowRuleError && err.code === code);
}

describe('quotation flow transitions', () => {
  it('Sales sends to the box; after Return to Sales the resend lands in the box unassigned, a new version keeps the earlier routing (R13-3, D1)', () => {
    const t = planFlowTransition(notSent, { action: 'send_to_technical_office', actorUserId: 's1', roles: sales });
    assert.deepEqual(t.next, { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, lastHolderUserId: null, roundNo: 1 });
    assert.equal(t.startsRound, true);
    const back = planFlowTransition(
      { stage: 'SALES', toStatus: 'RETURNED_TO_SALES', holderUserId: null, lastHolderUserId: 'eng1', roundNo: 1 },
      { action: 'send_to_technical_office', actorUserId: 's1', roles: sales, previousEngineerId: 'eng1' }
    );
    // D1: the resubmission goes to the Shared Box, unassigned; the engineer who returned it stays in history only.
    assert.equal(back.next.toStatus, 'IN_BOX');
    assert.equal(back.next.holderUserId, null);
    assert.equal(back.next.lastHolderUserId, 'eng1');
    assert.equal(back.next.roundNo, 2);
    // A new version (nothing returned) keeps today's routing to the earlier engineer.
    const newVersion = planFlowTransition(notSent, { action: 'send_to_technical_office', actorUserId: 's1', roles: sales, previousEngineerId: 'eng1' });
    assert.equal(newVersion.next.toStatus, 'IN_PROGRESS');
    assert.equal(newVersion.next.holderUserId, 'eng1');
  });

  it('only Sales sends; an engineer cannot', () => {
    rejects(() => planFlowTransition(notSent, { action: 'send_to_technical_office', actorUserId: 'e', roles: engineer }), 'FORBIDDEN');
  });

  it('Take needs the box and no holder; the manager assigns', () => {
    const taken = planFlowTransition(inBox, { action: 'take', actorUserId: 'eng1', roles: engineer });
    assert.equal(taken.next.holderUserId, 'eng1');
    assert.equal(taken.next.toStatus, 'IN_PROGRESS');
    rejects(() => planFlowTransition(working, { action: 'take', actorUserId: 'eng2', roles: engineer }), 'INVALID_STATE');
    rejects(() => planFlowTransition(inBox, { action: 'assign', actorUserId: 'eng1', roles: engineer, targetUserId: 'eng2' }), 'FORBIDDEN');
    rejects(() => planFlowTransition(inBox, { action: 'assign', actorUserId: 'm', roles: manager }), 'ASSIGNEE_REQUIRED');
    const assigned = planFlowTransition(inBox, { action: 'assign', actorUserId: 'm', roles: manager, targetUserId: 'eng2' });
    assert.equal(assigned.next.holderUserId, 'eng2');
  });

  it('read-only until Take: another engineer cannot hold, release or return it', () => {
    rejects(() => planFlowTransition(working, { action: 'hold', actorUserId: 'eng2', roles: engineer, comment: 'x' }), 'FORBIDDEN');
    rejects(() => planFlowTransition(working, { action: 'release', actorUserId: 'eng2', roles: engineer }), 'FORBIDDEN');
    rejects(() => planFlowTransition(inBox, { action: 'return_to_sales', actorUserId: 'eng2', roles: engineer, comment: 'x' }), 'FORBIDDEN');
  });

  it('Hold, Return to Sales, Reject, Procurement and Return to box need a comment', () => {
    for (const action of ['hold', 'return_to_sales', 'send_to_procurement', 'return_to_box'] as const) {
      rejects(() => planFlowTransition(working, { action, actorUserId: 'eng1', roles: engineer, comment: '  ' }), 'REASON_REQUIRED');
    }
    const back = planFlowTransition(working, { action: 'return_to_box', actorUserId: 'eng1', roles: engineer, comment: 'Out sick' });
    assert.equal(back.next.toStatus, 'IN_BOX');
    assert.equal(back.next.holderUserId, null);
  });

  it('Procurement answers available or not available, and it goes back to the engineer', () => {
    const atProc = planFlowTransition(working, { action: 'send_to_procurement', actorUserId: 'eng1', roles: engineer, comment: 'Need copper tape' }).next;
    assert.equal(atProc.stage, 'PROCUREMENT');
    rejects(() => planFlowTransition(atProc, { action: 'procurement_reply', actorUserId: 'p', roles: procurement, comment: 'ok' }), 'VALIDATION_FAILED');
    rejects(() => planFlowTransition(atProc, { action: 'procurement_reply', actorUserId: 'e', roles: engineer, answer: 'AVAILABLE', comment: 'ok' }), 'FORBIDDEN');
    const back = planFlowTransition(atProc, { action: 'procurement_reply', actorUserId: 'p', roles: procurement, answer: 'NOT_AVAILABLE', comment: 'Eight weeks' }).next;
    assert.equal(back.stage, 'TECHNICAL_OFFICE');
    assert.equal(back.toStatus, 'IN_PROGRESS');
    assert.equal(back.holderUserId, 'eng1');
  });

  it('Release goes to Costing; Costing finishes back to Sales', () => {
    const released = planFlowTransition(working, { action: 'release', actorUserId: 'eng1', roles: engineer }).next;
    assert.equal(released.stage, 'COSTING');
    assert.equal(released.toStatus, 'RELEASED');
    const done = planFlowTransition(released, { action: 'costing_complete', actorUserId: 'c', roles: costing }).next;
    assert.equal(done.stage, 'SALES');
    assert.equal(done.toStatus, 'RELEASED');
  });

  it('Sales question to Costing comes back to Sales with the answer', () => {
    rejects(() => planFlowTransition(notSent, { action: 'send_to_costing', actorUserId: 's', roles: sales }), 'REASON_REQUIRED');
    const q = planFlowTransition(notSent, { action: 'send_to_costing', actorUserId: 's', roles: sales, comment: 'Copper price?' }).next;
    assert.equal(q.stage, 'COSTING_QUESTION');
    const a = planFlowTransition(q, { action: 'costing_reply', actorUserId: 'c', roles: costing, comment: 'Updated today' }).next;
    assert.equal(a.stage, 'SALES');
    assert.equal(a.toStatus, 'NOT_SENT');
  });

  it('lists the buttons each person sees', () => {
    assert.deepEqual(availableFlowActions(inBox, 'eng1', engineer), ['take']);
    assert.ok(availableFlowActions(working, 'eng1', engineer).includes('release'));
    assert.deepEqual(availableFlowActions(working, 'eng2', engineer), []);
    assert.ok(availableFlowActions(inBox, 'm', manager).includes('assign'));
  });
});

describe('write lock while the quotation is away from Sales', () => {
  const meta = (lock: object) => ({ quotationFlowLock: { inquiryId: 'inq1', ...lock } });

  it('belongs to the version it was written for, not to a copy', () => {
    assert.equal(readFlowLockMeta(meta({ stage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT' }), 'inq2'), null);
    assert.ok(readFlowLockMeta(meta({ stage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT' }), 'inq1'));
  });

  it('only the holder changes it at the Technical Office; Sales waits', () => {
    const lock = readFlowLockMeta(meta({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'eng1', sentOnce: true }), 'inq1');
    assert.equal(flowWriteLockedReason(lock, { id: 'eng1', roles: ['TECHNICAL_OFFICE_ENGINEER'] }), null);
    assert.match(flowWriteLockedReason(lock, { id: 'eng2', roles: ['TECHNICAL_OFFICE_ENGINEER'] }) || '', /Take the quotation first/);
    assert.match(flowWriteLockedReason(lock, { id: 's1', roles: ['SALES_REPRESENTATIVE'] }) || '', /with the Technical Office/);
    assert.equal(flowWriteLockedReason(lock, { id: 'a', roles: ['SYSTEM_ADMINISTRATOR'] }), null);
  });

  it('back with Sales after being sent: changes go in a new version', () => {
    const lock = readFlowLockMeta(meta({ stage: 'SALES', toStatus: 'RETURNED_TO_SALES', sentOnce: true }), 'inq1');
    assert.match(flowWriteLockedReason(lock, { id: 's1', roles: ['SALES_REPRESENTATIVE'] }) || '', /new version/);
    const fresh = readFlowLockMeta(meta({ stage: 'SALES', toStatus: 'NOT_SENT', sentOnce: false }), 'inq1');
    assert.equal(flowWriteLockedReason(fresh, { id: 's1', roles: ['SALES_REPRESENTATIVE'] }), null);
  });
});

describe('working-day counters (Sunday to Thursday, Cairo)', () => {
  // 2026-12-13 is a Sunday. 08:00 Cairo = 06:00 UTC in December.
  const at = (iso: string) => new Date(iso);

  it('Friday and Saturday are not working days', () => {
    assert.equal(isCairoWorkingDay(at('2026-12-18T10:00:00Z')), false); // Friday
    assert.equal(isCairoWorkingDay(at('2026-12-19T10:00:00Z')), false); // Saturday
    assert.equal(isCairoWorkingDay(at('2026-12-20T10:00:00Z')), true); // Sunday
  });

  it('a Thursday-to-Sunday wait counts only the working hours', () => {
    // Thursday 12:00 Cairo → Sunday 12:00 Cairo = half of Thursday + half of Sunday = 1 day.
    assert.equal(Math.round(workingDaysBetween(at('2026-12-17T10:00:00Z'), at('2026-12-20T10:00:00Z')) * 100) / 100, 1);
  });

  it('the Technical Office counter leaves out hold and Procurement, and turns red after 3 days', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'take', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: '2026-12-13T08:00:00Z' },
      { action: 'hold', toStage: 'TECHNICAL_OFFICE', toStatus: 'ON_HOLD', createdAt: '2026-12-14T06:00:00Z' },
      { action: 'resume', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: '2026-12-15T06:00:00Z' },
    ];
    const c = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-16T06:00:00Z') });
    // Sunday→Monday (1 day) + Tuesday→Wednesday (1 day); Monday→Tuesday was on hold.
    assert.equal(c.technicalOfficeWorkingDays, 2);
    assert.equal(c.holdWorkingDays, 1);
    assert.equal(c.technicalOfficeTone, 'ON_TIME');
    const later = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-20T12:00:00Z') });
    assert.equal(later.technicalOfficeTone, 'LATE');
  });

  it('returned to Sales stops the round; sending again restarts it from zero', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'return_to_sales', toStage: 'SALES', toStatus: 'RETURNED_TO_SALES', createdAt: '2026-12-15T06:00:00Z' },
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-16T06:00:00Z' },
    ];
    const c = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-16T18:00:00Z') });
    assert.equal(c.technicalOfficeWorkingDays, 0.5);
    assert.equal(c.departmentWorkingDays.SALES, 1);
    assert.equal(c.departmentWorkingDays.TECHNICAL_OFFICE, 2.5);
    assert.equal(c.totalWorkingDays, 3.5);
  });

  it('released in time is green', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', createdAt: '2026-12-14T06:00:00Z' },
    ];
    const c = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-20T06:00:00Z') });
    assert.equal(c.technicalOfficeTone, 'DONE');
    assert.equal(c.technicalOfficeWorkingDays, 1);
  });
});

describe('box and region helpers', () => {
  it('urgent first, then the oldest', () => {
    const rows = [
      { id: 'a', priority: 'NORMAL' as const, stageEnteredAt: '2026-12-10T00:00:00Z' },
      { id: 'b', priority: 'URGENT' as const, stageEnteredAt: '2026-12-15T00:00:00Z' },
      { id: 'c', priority: 'URGENT' as const, stageEnteredAt: '2026-12-12T00:00:00Z' },
    ];
    assert.deepEqual(rows.sort(compareBoxRows).map((r) => r.id), ['c', 'b', 'a']);
  });

  it('container study shows by default for export only', () => {
    assert.equal(containerStudyShownByDefault('LOCAL'), false);
    assert.equal(containerStudyShownByDefault('EXPORT_AFRICA'), true);
    assert.equal(containerStudyShownByDefault(null), false);
  });

  it('a copy to a new version by Sales stops the round like a return', () => {
    const at = (iso: string) => new Date(iso);
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'new_version', toStage: 'SALES', toStatus: 'NOT_SENT', createdAt: '2026-12-14T06:00:00Z' },
    ];
    const c = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-16T06:00:00Z') });
    // The round stopped at 1 day when Sales copied it, and does not grow while the new version is with Sales.
    assert.equal(c.technicalOfficeWorkingDays, 1);
    assert.equal(c.departmentWorkingDays.TECHNICAL_OFFICE, 1);
    assert.equal(c.departmentWorkingDays.SALES, 2);
  });

  it('pricing waits for the release and Costing done; versions never on the path are not affected', () => {
    assert.equal(flowPricingBlockedReason(null), null);
    const lock = { inquiryId: 'i1', stage: 'TECHNICAL_OFFICE' as const, toStatus: 'IN_PROGRESS' as const, holderUserId: 'u1', sentOnce: true };
    assert.match(flowPricingBlockedReason(lock) ?? '', /cannot be priced/);
    assert.equal(flowPricingBlockedReason({ ...lock, stage: 'COSTING', toStatus: 'RELEASED' }), null);
    // A V2 configuration quotation, released but not costed yet: Sales waits for Costing done.
    const v2 = { requireCostingDone: true };
    assert.match(flowPricingBlockedReason(lock, v2) ?? '', /not been released/);
    assert.match(flowPricingBlockedReason({ ...lock, stage: 'COSTING', toStatus: 'RELEASED' }, v2) ?? '', /Costing has not finished/);
    assert.equal(flowPricingBlockedReason({ ...lock, stage: 'SALES', toStatus: 'RELEASED' }, v2), null);
    assert.equal(flowPricingBlockedReason({ ...lock, stage: 'COSTING_QUESTION', toStatus: 'RELEASED' }, v2), null);
    assert.equal(flowPricingBlockedReason(null, v2), null);
  });

  it('the client cannot write or clear the path lock in the inquiry metadata', () => {
    const lock = { inquiryId: 'i1', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, sentOnce: true };
    const kept = keepServerOwnedPortalMetadata({ quotationFlowLock: lock }, { quotationFlowLock: null, notes: 'x' });
    assert.deepEqual(kept.quotationFlowLock, lock);
    const added = keepServerOwnedPortalMetadata({}, { quotationFlowLock: lock });
    assert.equal('quotationFlowLock' in added, false);
  });

  it('a sent version is copied to a new version even though its status is still Draft', () => {
    const sent = { id: 'v1', versionNo: 1, isCurrent: true, status: 'DRAFT', commercialMetadata: { quotationFlowLock: { inquiryId: 'v1', stage: 'SALES', toStatus: 'RETURNED_TO_SALES', holderUserId: null, sentOnce: true } } };
    assert.equal(isSentOnTechnicalOfficePath(sent), true);
    const plain = decideCopyToNewVersion({ source: sent, family: [sent], mode: 'STAFF' });
    assert.equal(plain.ok, false, 'without the path rule a Draft is edited in place');
    const onPath = decideCopyToNewVersion({ source: sent, family: [sent], mode: 'STAFF', sentOnPath: isSentOnTechnicalOfficePath });
    assert.deepEqual(onPath, { ok: true, nextVersionNo: 2 });
    // A Draft never sent is still edited in place.
    const draft = { id: 'v1', versionNo: 1, isCurrent: true, status: 'DRAFT', commercialMetadata: {} };
    assert.equal(decideCopyToNewVersion({ source: draft, family: [draft], mode: 'STAFF', sentOnPath: isSentOnTechnicalOfficePath }).ok, false);
  });
});

describe('Only the Sales owner sends to the Technical Office (item 0)', () => {
  const notSent: FlowState = { stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null };
  const salesManager = flowActorRoles({ roles: ['SALES_MANAGER'] });
  const admin = flowActorRoles({ roles: ['SYSTEM_ADMINISTRATOR'] });

  it('refuses a Sales user, the Sales manager included, who is not the owner', () => {
    for (const roles of [sales, salesManager]) {
      assert.throws(
        () => planFlowTransition(notSent, { action: 'send_to_technical_office', actorUserId: 'u', roles, salesOwner: false }),
        (err: unknown) => err instanceof FlowRuleError && err.code === 'FORBIDDEN' && /Sales owner sends it/.test(err.message)
      );
      assert.equal(availableFlowActions(notSent, 'u', roles, { salesOwner: false }).includes('send_to_technical_office'), false);
      assert.equal(availableFlowActions(notSent, 'u', roles, { salesOwner: true }).includes('send_to_technical_office'), true);
    }
  });

  it('keeps the administrator override and leaves non-Sales roles refused as before', () => {
    assert.equal(sendToTechnicalOfficeRefusedReason(admin, false), null);
    assert.equal(sendToTechnicalOfficeRefusedReason(sales, true), null);
    assert.match(String(sendToTechnicalOfficeRefusedReason(engineer, true)), /Only Sales sends/);
  });
});

describe('Where now after the offer (clean-install finding)', () => {
  const released = { stage: 'SALES' as const, toStatus: 'RELEASED' as const };
  it('shows the offer once Sales issued it, and closed or cancelled inquiries', () => {
    assert.equal(whereNowLabel(released), 'Back with Sales after costing');
    assert.equal(whereNowLabel(released, null, 'READY_FOR_COMMERCIAL'), 'Back with Sales after costing');
    assert.equal(whereNowLabel(released, null, 'QUOTED'), 'Offer issued · waiting for the customer');
    assert.equal(whereNowLabel({ stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }, null, 'QUOTED'), 'Offer issued · waiting for the customer');
    assert.equal(whereNowLabel(released, null, 'QUOTED', 'ACCEPTED'), 'Offer accepted · Sales Order not created yet');
    assert.equal(whereNowLabel(released, null, 'QUOTED', 'REJECTED'), 'Offer rejected by the customer');
    assert.equal(whereNowLabel(released, null, 'QUOTED', 'ORDERED'), 'Sales Order created');
    assert.equal(whereNowLabel(released, null, 'CLOSED'), 'Closed');
    assert.equal(whereNowLabel(released, null, 'CANCELLED'), 'Cancelled');
  });
  it('a quotation at another department keeps its place', () => {
    assert.equal(whereNowLabel({ stage: 'COSTING', toStatus: 'RELEASED' }, null, 'QUOTED'), 'Costing');
    assert.equal(whereNowLabel({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' }, null, 'QUOTED'), 'Technical Office box');
  });
});

describe('where a version is now, from its own lock (Block 2)', () => {
  it('reads the lock of this version; a version never sent is with Sales', () => {
    const meta = (lock: Record<string, unknown>) => ({ quotationFlowLock: lock });
    assert.equal(versionWhereNowLabel({}, 'q1'), 'With Sales');
    assert.equal(versionWhereNowLabel(meta({ inquiryId: 'q1', stage: 'SALES', toStatus: 'RELEASED' }), 'q1'), 'Back with Sales after costing');
    assert.equal(versionWhereNowLabel(meta({ inquiryId: 'q1', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' }), 'q1'), 'Technical Office box');
    // A copy carries the old version's lock: the new version is a draft with Sales.
    assert.equal(versionWhereNowLabel(meta({ inquiryId: 'q0', stage: 'COSTING', toStatus: 'RELEASED' }), 'q1'), 'With Sales');
  });
});
