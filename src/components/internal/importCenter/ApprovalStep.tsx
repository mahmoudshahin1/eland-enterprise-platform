import React, { useState } from 'react';
import { Button, Field, Textarea } from '../../ui';
import { approveBatch, rejectBatch, submitBatch } from '../../../services/importCenterApiService';
import { approvalView } from './importCenterLogic';
import { TotalsRow } from './ResultTables';
import { ErrorBanner, Section, errorMessage, type StepProps } from './shared';

export const ApprovalStep: React.FC<StepProps> = ({ token, batchId, detail, caps, currentUserId, refresh, goTo }) => {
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

  return (
    <Section title="Approval" hint="Maker-checker: the person who submits a batch cannot approve it.">
      <ErrorBanner message={error} />
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] md:grid-cols-2">
        <div><dt className="inline font-semibold">Batch: </dt><dd className="inline">{b.batchNumber}</dd></div>
        <div><dt className="inline font-semibold">Status: </dt><dd className="inline">{b.lifecycleStatus}</dd></div>
        <div><dt className="inline font-semibold">Submitted by: </dt><dd className="inline">{b.submittedById ?? 'not submitted'}{b.submittedAt ? ` on ${new Date(b.submittedAt).toLocaleString()}` : ''}</dd></div>
        <div><dt className="inline font-semibold">Approved by: </dt><dd className="inline">{b.approvedBy ?? '-'}{b.approvedAt ? ` on ${new Date(b.approvedAt).toLocaleString()}` : ''}</dd></div>
        <div className="md:col-span-2"><dt className="inline font-semibold">File-set fingerprint: </dt><dd className="inline break-all text-[11px]">{b.stagedFingerprint ?? 'set on submit'}</dd></div>
      </dl>
      {dry ? <TotalsRow totals={dry.totals} /> : <p className="text-[13px] text-slate-600">Run a dry run before submitting.</p>}
      {b.lifecycleStatus === 'REJECTED' ? (
        <p role="alert" className="border border-error-100 bg-error-50 px-3 py-2 text-[13px] text-error-600">
          Rejected: {b.rejectionReason ?? 'no reason recorded'}
        </p>
      ) : null}

      {b.lifecycleStatus === 'VALIDATED' ? (
        view.canSubmit ? (
          <Button disabled={busy} onClick={() => void run(() => submitBatch(token, batchId))}>
            Submit for approval
          </Button>
        ) : (
          <p className="text-[13px] text-slate-600">
            {!caps.canCreate ? 'You do not have permission to submit (IMPORT_BATCH: CREATE).' : 'A current dry run is required before submitting.'}
          </p>
        )
      ) : null}

      {b.lifecycleStatus === 'AWAITING_APPROVAL' && !caps.canApprove ? (
        <p className="text-[13px] text-slate-600">Waiting for an approver (IMPORT_BATCH: APPROVE).</p>
      ) : null}

      {view.showDecision ? (
        <div className="space-y-2">
          {view.blockedReason ? (
            <p role="status" data-testid="maker-blocked" className="border border-warning-100 bg-warning-50 px-3 py-2 text-[13px] text-warning-700">
              {view.blockedReason}
            </p>
          ) : null}
          <Field label="Reason" hint="Required to reject; optional note for approval.">
            <Textarea aria-label="Decision reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} disabled={!view.canDecide} />
          </Field>
          <div className="flex gap-2">
            <Button disabled={!view.canDecide || busy} onClick={() => void run(() => approveBatch(token, batchId, reason.trim() || undefined), () => goTo('report'))}>
              Approve
            </Button>
            <Button variant="accent" disabled={!view.canDecide || busy || reason.trim().length === 0} onClick={() => void run(() => rejectBatch(token, batchId, reason.trim()))}>
              Reject
            </Button>
          </div>
          {view.canDecide && reason.trim().length === 0 ? <p className="text-[12px] text-slate-500">Enter a reason to enable Reject.</p> : null}
        </div>
      ) : null}
    </Section>
  );
};
