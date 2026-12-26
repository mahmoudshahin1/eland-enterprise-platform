import React, { useState } from 'react';
import { Button, Card, Field, KeyFacts, Textarea } from '../../ui';
import { approveBatch, rejectBatch, submitBatch } from '../../../services/importCenterApiService';
import { Note } from '../masterData/MasterParts';
import { approvalView, LIFECYCLE_LABEL } from './importCenterLogic';
import { TotalsRow } from './ResultTables';
import { errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

export const ApprovalStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, currentUserId, refresh, goTo } = props;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const b = detail.batch;
  const dry = b.metricsJson?.dryRun;
  const view = approvalView({
    lifecycleStatus: b.lifecycleStatus,
    submittedById: b.submittedById,
    currentUserId,
    canCreate: caps.canCreate,
    canApprove: caps.canApprove,
    hasDryRun: Boolean(dry),
  });

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
      after?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const by = (who: string | null | undefined, at: string | null | undefined, nobody: string) => `${who ?? nobody}${at ? ` on ${new Date(at).toLocaleString()}` : ''}`;

  return (
    <WizardPage
      step="approval"
      props={props}
      error={error}
      hint="Maker-checker: the person who submits a batch cannot approve it."
      actions={b.lifecycleStatus === 'VALIDATED' && view.canSubmit ? <Button disabled={busy} onClick={() => void run(() => submitBatch(token, batchId))}>Submit for approval</Button> : undefined}
    >
      {b.lifecycleStatus === 'REJECTED' ? <Note tone="error">Rejected: {b.rejectionReason ?? 'no reason recorded'}</Note> : null}
      {b.lifecycleStatus === 'VALIDATED' && !view.canSubmit ? (
        <Note tone="warning">{!caps.canCreate ? 'You do not have permission to submit.' : 'A current dry run is required before submitting.'}</Note>
      ) : null}
      {b.lifecycleStatus === 'AWAITING_APPROVAL' && !caps.canApprove ? <Note>Waiting for an approver.</Note> : null}
      {dry ? <TotalsRow totals={dry.totals} /> : <Note>Run a dry run before submitting.</Note>}

      <div className={`grid grid-cols-1 items-start gap-4 ${view.showDecision ? 'lg:grid-cols-2' : ''}`}>
        <Card title="Approval">
          <KeyFacts
            label="Approval"
            className={view.showDecision ? '[&_dl]:lg:grid-cols-2' : ''}
            facts={[
              { label: 'Batch', value: b.batchNumber },
              { label: 'Status', value: LIFECYCLE_LABEL[b.lifecycleStatus] },
              { label: 'Submitted by', value: by(b.submittedById, b.submittedAt, 'not submitted') },
              { label: 'Approved by', value: by(b.approvedBy, b.approvedAt, '-') },
              { label: 'File-set fingerprint', value: <span className="break-all text-[13px] font-medium">{b.stagedFingerprint ?? 'set on submit'}</span> },
            ]}
          />
        </Card>
        {view.showDecision ? (
          <Card title="Decision">
            <div className="space-y-3">
              {view.blockedReason ? <Note tone="warning" role="status" testId="maker-blocked">{view.blockedReason}</Note> : null}
              <Field label="Reason" htmlFor="import-decision-reason" hint="Required to reject; optional note for approval.">
                <Textarea id="import-decision-reason" aria-label="Decision reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} disabled={!view.canDecide} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button disabled={!view.canDecide || busy} onClick={() => void run(() => approveBatch(token, batchId, reason.trim() || undefined), () => goTo('report'))}>Approve</Button>
                <Button variant="secondary" disabled={!view.canDecide || busy || reason.trim().length === 0} onClick={() => void run(() => rejectBatch(token, batchId, reason.trim()))}>Reject</Button>
              </div>
              {view.canDecide && reason.trim().length === 0 ? <p className="eq-muted">Enter a reason to enable Reject.</p> : null}
            </div>
          </Card>
        ) : null}
      </div>
    </WizardPage>
  );
};
