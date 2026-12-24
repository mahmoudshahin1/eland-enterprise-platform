import React, { useState } from 'react';
import { Badge, Button, Modal } from '../../ui';
import { downloadReport, executeBatch, rollbackBatch, type PromotionResultDto } from '../../../services/importCenterApiService';
import { confirmRollbackText } from './importCenterLogic';
import { DifferenceSummary, EntityTable, TotalsRow } from './ResultTables';
import { ErrorBanner, JobStatus, Section, errorMessage, type StepProps } from './shared';

export const ReportStep: React.FC<StepProps> = ({ token, batchId, detail, caps, refresh, watchJob, activeJob }) => {
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const b = detail.batch;
  const result: PromotionResultDto | undefined = b.metricsJson?.promotionResult;
  const status = b.lifecycleStatus;
  const rollingBack = b.stageLabel === 'ROLLING_BACK';
  const canExecute = status === 'APPROVED' && caps.canExecute;
  const canRollback = (status === 'COMPLETED' || status === 'FAILED') && caps.canRollback && !rollingBack;
  const totals = result?.totals ?? b.metricsJson?.dryRun?.totals ?? null;

  const run = async (fn: () => Promise<{ jobId: string }>) => {
    setBusy(true);
    setError(null);
    try {
      const { jobId } = await fn();
      watchJob(jobId);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Section
        title="Import report"
        hint="Execution writes the planned records and activates the dataset version. It runs in the background worker."
        actions={
          <>
            {canExecute ? (
              <Button
                disabled={busy || !b.stagedFingerprint}
                onClick={() => void run(() => executeBatch(token, batchId, { approvedBatchNumber: b.batchNumber, workbookSha256: b.stagedFingerprint as string }))}
              >
                Execute import
              </Button>
            ) : null}
            {canRollback ? (
              <Button variant="accent" disabled={busy} onClick={() => setConfirmOpen(true)}>
                Roll back
              </Button>
            ) : null}
          </>
        }
      >
        <ErrorBanner message={error} />
        <div className="flex items-center gap-2 text-[13px]">
          <Badge tone={status === 'COMPLETED' ? 'success' : status === 'FAILED' ? 'error' : 'info'}>{status}</Badge>
          {b.stageLabel ? <span className="text-slate-600">{b.stageLabel}</span> : null}
        </div>
        {status === 'APPROVED' && !caps.canExecute ? <p className="text-[13px] text-slate-600">Approved. Waiting for someone with IMPORT_BATCH: EXECUTE to run it.</p> : null}
        <JobStatus job={activeJob ?? detail.job} />
        {status === 'FAILED' ? (
          <p role="alert" className="border border-error-100 bg-error-50 px-3 py-2 text-[13px] text-error-600">
            Import failed: {b.failureJson?.message ?? 'see the worker log'} {b.failureJson?.code ? `(${b.failureJson.code})` : ''}
          </p>
        ) : null}
        {status === 'ROLLED_BACK' ? <p className="text-[13px] text-slate-700">This batch was rolled back; its records were removed.</p> : null}
        {totals ? <TotalsRow totals={totals} executed={Boolean(result)} /> : null}
        {result ? (
          <>
            <EntityTable entities={result.entities} executed />
            <DifferenceSummary entities={result.entities} />
            <p className="text-[12px] text-slate-600">
              Completed {result.completedAt ? new Date(result.completedAt).toLocaleString() : ''} against database <strong>{result.masterSnapshot?.databaseName ?? 'unknown'}</strong>.
              {result.mastersChangedSinceDryRun ? ' Masters changed since the dry run.' : ''}
            </p>
          </>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => void downloadReport(token, batchId, 'dry-run').catch((e) => setError(errorMessage(e)))}>
            Per-row outcome CSV
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void downloadReport(token, batchId, 'validation').catch((e) => setError(errorMessage(e)))}>
            Validation CSV
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void downloadReport(token, batchId, 'rejected').catch((e) => setError(errorMessage(e)))}>
            Rejected rows CSV
          </Button>
        </div>
      </Section>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm rollback"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              disabled={busy}
              onClick={() => {
                setConfirmOpen(false);
                void run(() => rollbackBatch(token, batchId));
              }}
            >
              Roll back batch
            </Button>
          </div>
        }
      >
        <p className="text-[14px]" data-testid="rollback-confirm-text">
          {confirmRollbackText(totals, b.batchNumber)}
        </p>
      </Modal>
    </div>
  );
};
