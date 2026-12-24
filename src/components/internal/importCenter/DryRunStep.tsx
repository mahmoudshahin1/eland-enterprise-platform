import React, { useState } from 'react';
import { Button } from '../../ui';
import { downloadReport, startDryRun } from '../../../services/importCenterApiService';
import { DifferenceSummary, EntityTable, TotalsRow } from './ResultTables';
import { ErrorBanner, JobStatus, Section, errorMessage, type StepProps } from './shared';

export const DryRunStep: React.FC<StepProps> = ({ token, batchId, detail, caps, watchJob, activeJob, goTo }) => {
  const [error, setError] = useState<string | null>(null);
  const dry = detail.batch.metricsJson?.dryRun;
  const status = detail.batch.lifecycleStatus;
  const canRun = caps.canCreate && ['VALIDATED', 'AWAITING_APPROVAL', 'APPROVED'].includes(status);
  const running = activeJob?.type === 'IMPORT_DRY_RUN' && (activeJob.status === 'QUEUED' || activeJob.status === 'RUNNING');

  const onRun = async () => {
    setError(null);
    try {
      const { jobId } = await startDryRun(token, batchId);
      watchJob(jobId);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="space-y-4">
      <Section
        title="Dry run"
        hint="Plans the whole import exactly as execution would, without writing anything. Approval and execution require a current dry run."
        actions={
          <>
            {canRun ? (
              <Button size="sm" disabled={running} onClick={() => void onRun()}>
                {dry ? 'Re-run dry run' : 'Start dry run'}
              </Button>
            ) : null}
            {dry ? (
              <>
                <Button size="sm" variant="secondary" onClick={() => void downloadReport(token, batchId, 'dry-run').catch((e) => setError(errorMessage(e)))}>
                  Dry-run CSV
                </Button>
                <Button size="sm" variant="secondary" onClick={() => goTo('approval')}>
                  Continue to Approval
                </Button>
              </>
            ) : null}
          </>
        }
      >
        <ErrorBanner message={error} />
        <JobStatus job={activeJob?.type === 'IMPORT_DRY_RUN' ? activeJob : null} />
        {!dry && !running ? <p className="text-[13px] text-slate-600">No dry run yet for this batch.</p> : null}
        {dry ? (
          <>
            <p className="text-[12px] text-slate-600">
              Computed {new Date(dry.at).toLocaleString()} in {(dry.durationMs / 1000).toFixed(1)} s against database{' '}
              <strong>{dry.masterSnapshot?.databaseName ?? 'unknown'}</strong> ({dry.masterSnapshot?.cableMasterCount ?? '?'} cables, {dry.masterSnapshot?.drumMasterCount ?? '?'} drums,{' '}
              {dry.masterSnapshot?.rawMaterialCount ?? '?'} raw materials).
            </p>
            <TotalsRow totals={dry.totals} />
            <EntityTable entities={dry.entities} />
            <DifferenceSummary entities={dry.entities} />
          </>
        ) : null}
      </Section>
    </div>
  );
};
