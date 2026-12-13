import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BatchDetailDto } from '../../../services/importCenterApiService';
import {
  approvalView,
  buildMappingPayload,
  confirmRollbackText,
  defaultStepFor,
  formatBytes,
  heldReasonLabel,
  isStepEnabled,
  isTargetDisabledForColumn,
  mappingChip,
  shouldPoll,
  sumDifferences,
} from './importCenterLogic';

const detail = (over: Partial<BatchDetailDto['batch']> = {}, extra: Partial<BatchDetailDto> = {}): BatchDetailDto =>
  ({
    batch: { id: 'b', batchNumber: 'IC-1', lifecycleStatus: 'DRAFT', metricsJson: null, stageLabel: null, ...over },
    files: [{ id: 'f', fileName: 'a.xlsx', sizeBytes: 1, sha256: 'x' }],
    sheets: [],
    counts: null,
    job: null,
    masterSnapshot: null,
    ...extra,
  }) as unknown as BatchDetailDto;

describe('approvalView (maker-checker)', () => {
  const base = { lifecycleStatus: 'AWAITING_APPROVAL' as const, submittedById: 'maker', canCreate: true, canApprove: true, hasDryRun: true };
  it('the maker sees the controls disabled with the reason', () => {
    const v = approvalView({ ...base, currentUserId: 'maker' });
    assert.equal(v.showDecision, true);
    assert.equal(v.canDecide, false);
    assert.match(v.blockedReason ?? '', /different approver/);
  });
  it('a different approver can decide', () => {
    const v = approvalView({ ...base, currentUserId: 'checker' });
    assert.equal(v.canDecide, true);
    assert.equal(v.blockedReason, null);
  });
  it('without APPROVE permission the decision controls are hidden', () => {
    assert.equal(approvalView({ ...base, currentUserId: 'checker', canApprove: false }).showDecision, false);
  });
  it('submit needs CREATE, a VALIDATED batch and a dry run', () => {
    const v = { ...base, lifecycleStatus: 'VALIDATED' as const, currentUserId: 'maker' };
    assert.equal(approvalView(v).canSubmit, true);
    assert.equal(approvalView({ ...v, hasDryRun: false }).canSubmit, false);
    assert.equal(approvalView({ ...v, canCreate: false }).canSubmit, false);
  });
});

describe('mapping rules', () => {
  it('D1: a Material No. column can never target itemCode or customerCode', () => {
    assert.equal(isTargetDisabledForColumn(true, 'itemCode'), true);
    assert.equal(isTargetDisabledForColumn(true, 'customerCode'), true);
    assert.equal(isTargetDisabledForColumn(true, 'materialNumber'), false);
    assert.equal(isTargetDisabledForColumn(false, 'itemCode'), false);
  });
  it('an unconfirmed ambiguous proposal is left out of the payload; confirmed or edited ones are sent', () => {
    const rows = [
      { key: 'a', target: 'x', ambiguous: false, confirmed: false, saved: false, edited: false },
      { key: 'b', target: null, ambiguous: true, confirmed: false, saved: false, edited: false },
      { key: 'c', target: 'y', ambiguous: true, confirmed: true, saved: false, edited: true },
      { key: 'd', target: null, ambiguous: false, confirmed: false, saved: false, edited: false },
    ];
    assert.deepEqual(
      buildMappingPayload(rows).map((r) => r.sourceColumnKey),
      ['a', 'c', 'd']
    );
  });
  it('chips: CONFIRMED / PROPOSED / AMBIGUOUS / UNMAPPED', () => {
    const r = { key: 'k', target: 't', ambiguous: false, confirmed: false, saved: false, edited: false };
    assert.equal(mappingChip({ ...r, saved: true }), 'CONFIRMED');
    assert.equal(mappingChip(r), 'PROPOSED');
    assert.equal(mappingChip({ ...r, target: null, ambiguous: true }), 'AMBIGUOUS');
    assert.equal(mappingChip({ ...r, target: null }), 'UNMAPPED');
  });
});

describe('step gating and polling', () => {
  it('only Upload is open before a file exists', () => {
    assert.equal(isStepEnabled('upload', null), true);
    assert.equal(isStepEnabled('structure', null), false);
    assert.equal(defaultStepFor(detail({}, { files: [] })), 'upload');
  });
  it('Relationships needs a staged batch; Approval needs a dry run; Report needs an approved batch', () => {
    assert.equal(isStepEnabled('relationships', detail()), false);
    assert.equal(isStepEnabled('relationships', detail({ lifecycleStatus: 'VALIDATED' })), true);
    assert.equal(isStepEnabled('approval', detail({ lifecycleStatus: 'VALIDATED' })), false);
    assert.equal(isStepEnabled('approval', detail({ lifecycleStatus: 'VALIDATED', metricsJson: { dryRun: {} as never } })), true);
    assert.equal(isStepEnabled('report', detail({ lifecycleStatus: 'AWAITING_APPROVAL' })), false);
    assert.equal(isStepEnabled('report', detail({ lifecycleStatus: 'APPROVED' })), true);
  });
  it('opens on the step matching the lifecycle', () => {
    assert.equal(defaultStepFor(detail()), 'structure');
    assert.equal(defaultStepFor(detail({ lifecycleStatus: 'VALIDATED' })), 'dryrun');
    assert.equal(defaultStepFor(detail({ lifecycleStatus: 'AWAITING_APPROVAL' })), 'approval');
    assert.equal(defaultStepFor(detail({ lifecycleStatus: 'COMPLETED' })), 'report');
  });
  it('polls while a job runs, while queued/processing, and while rolling back', () => {
    assert.equal(shouldPoll(detail(), null), false);
    assert.equal(shouldPoll(detail(), { status: 'RUNNING' } as never), true);
    assert.equal(shouldPoll(detail({ lifecycleStatus: 'PROCESSING' }), null), true);
    assert.equal(shouldPoll(detail({ lifecycleStatus: 'COMPLETED', stageLabel: 'ROLLING_BACK' }), null), true);
    assert.equal(shouldPoll(detail({ lifecycleStatus: 'COMPLETED' }), { status: 'SUCCEEDED' } as never), false);
  });
});

describe('labels and summaries', () => {
  it('names the real held reasons and falls back readably', () => {
    assert.match(heldReasonLabel('HELD_NEW_CABLE_NEEDS_CODES'), /itemCode/);
    assert.equal(heldReasonLabel('HELD_SOMETHING_NEW'), 'something new');
  });
  it('sums master differences across entities', () => {
    assert.deepEqual(sumDifferences({ a: { differences: { VALUE: 2, COSMETIC: 1 } }, b: { differences: { VALUE: 3 } }, c: {} }), { VALUE: 5, COSMETIC: 1 });
  });
  it('the rollback confirmation states the counts and the batch', () => {
    const t = confirmRollbackText({ toInsert: 1234, toUpdate: 0, unchanged: 5, held: 7 }, 'IC-9');
    assert.match(t, /IC-9/);
    assert.match(t, /1,234 record/);
    assert.match(t, /7 held/);
  });
  it('formats bytes', () => {
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  });
});
