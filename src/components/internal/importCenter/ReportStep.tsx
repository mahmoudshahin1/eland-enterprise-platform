import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Badge, Button, Card } from '../../ui';
import { downloadReport, executeBatch, rollbackBatch, type PromotionResultDto } from '../../../services/importCenterApiService';
import { ConfirmDialog, Note, RemoveButton } from '../masterData/MasterParts';
import { sentence } from '../masterData/masterDataWords';
import { confirmRollbackText, LIFECYCLE_LABEL } from './importCenterLogic';
import { DifferenceSummary, EntityTable, TotalsRow } from './ResultTables';
import { JobStatus, errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

export const ReportStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, refresh, watchJob, activeJob } = props;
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

  const csv = (kind: Parameters<typeof downloadReport>[2], label: string) => (
    <Button size="sm" variant="secondary" leadingIcon={Download} onClick={() => void downloadReport(token, batchId, kind).catch((e) => setError(errorMessage(e)))}>{label}</Button>
  );

  return (
    <WizardPage
      step="report"
      props={props}
      error={error}
      hint="Execution writes the planned records and activates the dataset version. It runs in the background worker."
      actions={
        <>
          {canExecute ? (
            <Button disabled={busy || !b.stagedFingerprint} onClick={() => void run(() => executeBatch(token, batchId, { approvedBatchNumber: b.batchNumber, workbookSha256: b.stagedFingerprint as string }))}>Execute import</Button>
          ) : null}
          {canRollback ? <RemoveButton size="md" disabled={busy} onClick={() => setConfirmOpen(true)}>Roll back</RemoveButton> : null}
        </>
      }
    >
      {status === 'FAILED' ? (
        <Note tone="error">Import failed: {b.failureJson?.message ?? 'see the worker log'}</Note>
      ) : null}
      {status === 'ROLLED_BACK' ? <Note>This batch was rolled back; its records were removed.</Note> : null}
      {status === 'APPROVED' && !caps.canExecute ? <Note>Approved. Waiting for someone who may run it.</Note> : null}
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2">
            Import report
            <Badge tone={status === 'COMPLETED' ? 'success' : status === 'FAILED' ? 'error' : 'info'}>{LIFECYCLE_LABEL[status]}</Badge>
            {b.stageLabel ? <span className="eq-muted font-normal">{sentence(b.stageLabel)}</span> : null}
          </span>
        }
      >
        <div className="space-y-3">
          <JobStatus job={activeJob ?? detail.job} />
          {result ? (
            <p className="eq-muted">
              Completed {result.completedAt ? new Date(result.completedAt).toLocaleString() : ''} against database <strong>{result.masterSnapshot?.databaseName ?? 'unknown'}</strong>.
              {result.mastersChangedSinceDryRun ? ' Masters changed since the dry run.' : ''}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {csv('dry-run', 'Per-row outcome CSV')}
            {csv('validation', 'Validation CSV')}
            {csv('rejected', 'Rejected rows CSV')}
          </div>
        </div>
      </Card>
      {totals ? <TotalsRow totals={totals} executed={Boolean(result)} /> : null}
      {result ? (
        <>
          <EntityTable entities={result.entities} executed />
          <DifferenceSummary entities={result.entities} />
        </>
      ) : null}
      {confirmOpen ? (
        <ConfirmDialog
          title="Confirm rollback"
          question={<span data-testid="rollback-confirm-text">{confirmRollbackText(totals, b.batchNumber)}</span>}
          confirmLabel="Roll back batch"
          onConfirm={() => void run(() => rollbackBatch(token, batchId))}
          onClose={() => setConfirmOpen(false)}
        />
      ) : null}
    </WizardPage>
  );
};
