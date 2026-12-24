import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BatchDetailDto, BatchSummary, Capabilities } from '../../../services/importCenterApiService';
import { ApprovalStep } from './ApprovalStep';
import { BatchTable } from './BatchList';
import { ReportStep } from './ReportStep';
import { DifferenceSummary, EntityTable } from './ResultTables';
import type { StepProps } from './shared';

const dry = {
  fingerprint: 'fp',
  rowCount: 10,
  at: '2026-12-13T10:00:00Z',
  durationMs: 1200,
  entities: {
    c2_cable: { rows: 10, toInsert: 2, toUpdate: 0, unchanged: 3, held: { HELD_NEW_CABLE_NEEDS_CODES: 5 }, differences: { VALUE: 4, ROUNDING: 1 } },
  },
  targets: {},
  totals: { toInsert: 2, toUpdate: 0, unchanged: 3, held: 5 },
  held: { HELD_NEW_CABLE_NEEDS_CODES: 5 },
};

const caps = (over: Partial<Capabilities> = {}): Capabilities => ({ canCreate: true, canView: true, canApprove: true, canExecute: true, canRollback: false, canManageProfiles: false, ...over });

function props(status: string, over: Partial<StepProps> = {}, batch: Record<string, unknown> = {}): StepProps {
  const detail = {
    batch: {
      id: 'b1',
      batchNumber: 'IC-1',
      lifecycleStatus: status,
      submittedById: 'maker',
      stagedFingerprint: 'fp',
      stageLabel: null,
      failureJson: null,
      metricsJson: { dryRun: dry },
      ...batch,
    },
    files: [],
    sheets: [],
    counts: null,
    job: null,
    masterSnapshot: null,
  } as unknown as BatchDetailDto;
  return { token: 't', batchId: 'b1', detail, caps: caps(), currentUserId: 'checker', refresh: async () => undefined, watchJob: () => undefined, activeJob: null, goTo: () => undefined, ...over };
}

describe('ApprovalStep', () => {
  it('the maker sees Approve/Reject disabled and the maker-checker reason', () => {
    const html = renderToStaticMarkup(<ApprovalStep {...props('AWAITING_APPROVAL', { currentUserId: 'maker' })} />);
    assert.match(html, /data-testid="maker-blocked"/);
    assert.match(html, /different approver/);
    assert.match(html, /<button[^>]*disabled=""[^>]*>Approve<\/button>/);
    assert.match(html, /<button[^>]*disabled=""[^>]*>Reject<\/button>/);
  });

  it('a different approver gets Approve enabled; Reject stays disabled until a reason is typed', () => {
    const html = renderToStaticMarkup(<ApprovalStep {...props('AWAITING_APPROVAL')} />);
    assert.doesNotMatch(html, /maker-blocked/);
    assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*>Approve<\/button>/);
    assert.match(html, /<button[^>]*disabled=""[^>]*>Reject<\/button>/);
    assert.match(html, /Enter a reason to enable Reject/);
  });

  it('without APPROVE there are no decision controls; the maker still sees Submit when VALIDATED', () => {
    const noApprove = renderToStaticMarkup(<ApprovalStep {...props('AWAITING_APPROVAL', { caps: caps({ canApprove: false }) })} />);
    assert.doesNotMatch(noApprove, />Approve</);
    assert.match(noApprove, /Waiting for an approver/);
    const validated = renderToStaticMarkup(<ApprovalStep {...props('VALIDATED')} />);
    assert.match(validated, /Submit for approval/);
  });

  it('shows the rejection reason on a rejected batch', () => {
    const html = renderToStaticMarkup(<ApprovalStep {...props('REJECTED', {}, { rejectionReason: 'wrong file' })} />);
    assert.match(html, /Rejected: wrong file/);
  });
});

describe('ReportStep', () => {
  const done = { totals: dry.totals, entities: dry.entities, targets: {}, held: dry.held, durationMs: 1, masterSnapshot: { databaseName: 'energya_dev' }, completedAt: '2026-12-13T10:05:00Z' };

  it('Execute is offered to an EXECUTE holder on an APPROVED batch only', () => {
    assert.match(renderToStaticMarkup(<ReportStep {...props('APPROVED')} />), /Execute import/);
    assert.doesNotMatch(renderToStaticMarkup(<ReportStep {...props('APPROVED', { caps: caps({ canExecute: false }) })} />), /Execute import/);
    assert.doesNotMatch(renderToStaticMarkup(<ReportStep {...props('AWAITING_APPROVAL')} />), /Execute import/);
  });

  it('Rollback button appears only with ROLLBACK permission on a COMPLETED batch', () => {
    const completed = { metricsJson: { dryRun: dry, promotionResult: done } };
    assert.doesNotMatch(renderToStaticMarkup(<ReportStep {...props('COMPLETED', {}, completed)} />), /Roll back/);
    assert.match(renderToStaticMarkup(<ReportStep {...props('COMPLETED', { caps: caps({ canRollback: true }) }, completed)} />), /Roll back/);
    assert.doesNotMatch(renderToStaticMarkup(<ReportStep {...props('APPROVED', { caps: caps({ canRollback: true }) })} />), /Roll back/);
  });

  it('the final report shows counts, held reasons, the master database and download links', () => {
    const html = renderToStaticMarkup(<ReportStep {...props('COMPLETED', {}, { metricsJson: { dryRun: dry, promotionResult: done } })} />);
    assert.match(html, /energya_dev/);
    assert.match(html, /5 x New cable: itemCode/);
    assert.match(html, /Per-row outcome CSV/);
    assert.match(html, /Rejected rows CSV/);
  });

  it('a failed batch shows the failure message', () => {
    const html = renderToStaticMarkup(<ReportStep {...props('FAILED', {}, { failureJson: { message: 'worker crashed', code: 'X1' } })} />);
    assert.match(html, /Import failed: worker crashed/);
  });
});

describe('result tables and batch list', () => {
  it('EntityTable lists per-entity counts and held reasons; DifferenceSummary covers all five kinds', () => {
    const html = renderToStaticMarkup(<EntityTable entities={dry.entities} />);
    assert.match(html, /Cables/);
    assert.match(html, /5 x New cable/);
    const diff = renderToStaticMarkup(<DifferenceSummary entities={dry.entities} />);
    for (const label of ['Value', 'Rounding', 'Cosmetic', 'Master derived', 'Master empty']) assert.match(diff, new RegExp(label));
  });

  it('BatchTable shows status, uploader, approver and the master snapshot database', () => {
    const batches = [
      {
        id: 'b1',
        batchNumber: 'IC-1',
        sourceFile: 'a.xlsx',
        importedBy: 'maker',
        importedDate: '2026-12-13T09:00:00Z',
        lifecycleStatus: 'COMPLETED',
        approvedBy: 'checker',
        completedAt: null,
        masterDatabase: 'energya_dev',
        failureMessage: null,
      },
      { id: 'b2', batchNumber: 'IC-2', sourceFile: 'b.xlsx', importedBy: 'maker', importedDate: '2026-12-13T09:00:00Z', lifecycleStatus: 'DRAFT', approvedBy: null, completedAt: null, masterDatabase: null, failureMessage: null },
    ] as unknown as BatchSummary[];
    const html = renderToStaticMarkup(<BatchTable batches={batches} onOpen={() => undefined} />);
    assert.match(html, /Master database/);
    assert.match(html, /energya_dev/);
    assert.match(html, /not staged/);
    assert.match(html, /Completed/);
    assert.match(html, /checker/);
  });
});
