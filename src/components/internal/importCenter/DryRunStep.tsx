import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Button, EmptyState } from '../../ui';
import { downloadReport, startDryRun } from '../../../services/importCenterApiService';
import { DifferenceSummary, EntityTable, TotalsRow } from './ResultTables';
import { Note } from '../masterData/MasterParts';
import { JobStatus, errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

export const DryRunStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, watchJob, activeJob, goTo } = props;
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
    <WizardPage
      step="dryrun"
      props={props}
      error={error}
      hint="Plans the whole import exactly as execution would, without writing anything. Approval and execution require a current dry run."
      actions={
        <>
          {dry ? <Button onClick={() => goTo('approval')}>Continue to Approval</Button> : null}
          {canRun ? <Button variant={dry ? 'secondary' : 'primary'} disabled={running} onClick={() => void onRun()}>{dry ? 'Re-run dry run' : 'Start dry run'}</Button> : null}
          {dry ? <Button variant="secondary" leadingIcon={Download} onClick={() => void downloadReport(token, batchId, 'dry-run').catch((e) => setError(errorMessage(e)))}>Dry-run CSV</Button> : null}
        </>
      }
    >
      <JobStatus job={activeJob?.type === 'IMPORT_DRY_RUN' ? activeJob : null} />
      {!dry && !running ? <EmptyState title="No dry run yet for this batch." hint="A dry run writes nothing." /> : null}
      {dry ? (
        <>
          <TotalsRow totals={dry.totals} />
          <EntityTable entities={dry.entities} />
          <DifferenceSummary entities={dry.entities} />
          <Note tone="success">
            Computed {new Date(dry.at).toLocaleString()} in {(dry.durationMs / 1000).toFixed(1)} s against database <strong>{dry.masterSnapshot?.databaseName ?? 'unknown'}</strong> ({dry.masterSnapshot?.cableMasterCount ?? '?'} cables,{' '}
            {dry.masterSnapshot?.drumMasterCount ?? '?'} drums, {dry.masterSnapshot?.rawMaterialCount ?? '?'} raw materials).
          </Note>
        </>
      ) : null}
    </WizardPage>
  );
};
