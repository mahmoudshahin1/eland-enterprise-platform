import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { getCustomCableDetailApi, type CustomCableDetailDto } from '../../services/customCableRequestApiService';
import { requiresCostingApproval, type CustomCableAction } from '../../domain/customCableWorkflow';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { RequestMessageTabs } from '../technical-office/RequestMessageTabs';
import { RequestCommentsPanel } from '../technical-office/RequestCommentsPanel';
import { CableSpecs, RequestFacts } from './CustomCableDrawerSections';
import { TaskSection, TaskWorkspace } from '../ui/TaskWorkspace';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { CostingInputsForm } from './CostingInputsForm';
import { useCostingRun } from './useCostingRun';
import { CostSheetBreakdownView } from '../costing/costsheet/CostSheetBreakdownView';
import { CostSheetGatesList } from '../costing/costsheet/CostSheetGatesList';

interface Props {
  requestId: string;
  token: string | null;
  statusLabel: (state: string) => string;
  /** Costing manager / administrator: completes straight to Sales and approves submitted costings. */
  canApproveCosting: boolean;
  /** Runs the transition through the queue handler (reloads the list); rejects with the API error. */
  onTransition: (action: CustomCableAction, reason?: string) => Promise<void>;
  /** A calculation was stored: the queue refreshes its list. */
  onCalculated: () => void;
  onClose: () => void;
}

/** Right-hand drawer of one request in the Costing queue: inputs, CostSheet estimate, gates and the stage actions. */
export const CostingRequestDrawer: React.FC<Props> = ({ requestId, token, statusLabel, canApproveCosting, onTransition, onCalculated, onClose }) => {
  const [detail, setDetail] = useState<CustomCableDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setDetail(await getCustomCableDetailApi(token, requestId));
      setError(null);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setError(
        status === 404 || status === 403
          ? 'This request is no longer in Costing (it moved to the next stage or is outside your scope).'
          : err instanceof Error
            ? err.message
            : 'Could not load the request.'
      );
    }
  }, [token, requestId]);

  useEffect(() => {
    setDetail(null);
    setNotice(null);
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const request = detail?.request;
  const costing = useCostingRun({
    token,
    inquiryId: request?.inquiryId ?? null,
    lineId: request?.lineId ?? null,
    lineCosted: Boolean(request?.lineCosted),
    onCalculated: () => {
      onCalculated();
      void load();
    },
  });

  const run = async (action: CustomCableAction, text?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await onTransition(action, text);
      // The drawer stays open on the record so the user sees the new state (the queue list refreshed already).
      await load();
      setNotice(
        action === 'complete_costing'
          ? 'Costing completed.'
          : action === 'approve_costing'
            ? 'Costing approved — the cable is with Sales now.'
            : action === 'return_costing'
              ? 'Returned for rework.'
              : 'Returned to the Technical Office.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The action failed.');
    } finally {
      setBusy(false);
    }
  };

  const state = request?.state;
  const inCosting = state === 'COSTING_IN_PROGRESS';
  const awaitingApproval = state === 'COSTING_APPROVAL';
  const submitsForApproval = requiresCostingApproval(request?.processCode) && !canApproveCosting;
  const defaultInputs = detail?.costingInputs
    ? {
        currency: detail.costingInputs.currency,
        costingDate: detail.costingInputs.costingDate,
        ...(detail.costingInputs.copperUsdPerMt != null ? { copperUsdPerMt: detail.costingInputs.copperUsdPerMt } : {}),
        ...(detail.costingInputs.aluminiumUsdPerMt != null ? { aluminiumUsdPerMt: detail.costingInputs.aluminiumUsdPerMt } : {}),
      }
    : {};
  const actions: ActionBarAction[] = [
    {
      id: 'run_costing',
      label: costing.costed ? 'Re-run Costing' : 'Run Costing',
      kind: 'primary',
      hidden: !inCosting,
      disabled: !request?.inquiryId || !request?.lineId || costing.busy,
      hint: 'This request has no inquiry line to cost',
      onClick: () => costing.calculate(defaultInputs),
    },
    {
      id: 'complete_costing',
      label: submitsForApproval ? 'Complete / Submit for Approval' : 'Complete Costing → Sales',
      kind: 'accent',
      hidden: !inCosting,
      disabled: !costing.costed,
      hint: 'Run costing first',
      onClick: () => run('complete_costing'),
    },
    { id: 'approve_costing', label: 'Approve Costing', kind: 'primary', hidden: !(awaitingApproval && canApproveCosting), onClick: () => run('approve_costing') },
    {
      id: 'return_to_to',
      label: 'Return to TO',
      kind: 'danger',
      hidden: !inCosting,
      reason: { confirmLabel: 'Confirm return to Technical Office', onConfirm: (r) => run('return_to_to', r) },
    },
    {
      id: 'return_costing',
      label: 'Return for Rework',
      kind: 'danger',
      hidden: !(awaitingApproval && canApproveCosting),
      reason: { confirmLabel: 'Confirm return for rework', onConfirm: (r) => run('return_costing', r) },
    },
  ];
  const gates = costing.preview?.gates;
  const blocked = costing.preview?.blockingReasons?.length ? costing.preview.blockingReasons : [];

  return (
    <TaskWorkspace
      testId="costing-drawer"
      ariaLabel="Costing request"
      kicker="Costing task"
      title={request?.requestNumber ?? 'Request'}
      subtitle={request ? `${request.inquiryNumber || '—'} · line ${request.lineNumber ?? '—'} · ${request.customerName || ''} · ${statusLabel(request.state)}` : ''}
      badges={request ? <ProcessBadge processCode={request.processCode} /> : null}
      onClose={onClose}
      actionBar={
        <ActionBar
          title="What to do now · Costing"
          status={request ? statusLabel(request.state) : null}
          actions={actions}
          busy={busy || costing.busy}
          error={detail ? error || costing.error : null}
          notice={notice}
          emptyText={awaitingApproval ? 'Only the Costing manager or an administrator can approve costing.' : undefined}
          testId="costing-action-bar"
        />
      }
      sections={detail && request ? ['Costing inputs', 'CostSheet estimate', 'Request', 'Cable', 'Messages'] : undefined}
      main={
        <>
          {error && !detail && (
            <p role="alert" className="flex items-start gap-1.5 border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-xs">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </p>
          )}
          {!detail && !error && <p className="text-xs text-[#3373b5]">Loading request...</p>}
          {detail && request && (
            <>
              <TaskSection title="Costing inputs">
                {detail.costingInputs ? (
                  <CostingInputsForm
                    inputs={detail.costingInputs}
                    busy={costing.busy}
                    disabled={!inCosting || !request.inquiryId || !request.lineId}
                    recalculate={costing.costed}
                    onCalculate={(overrides) => void costing.calculate(overrides)}
                  />
                ) : (
                  <p className="text-xs text-[#3373b5]">Costing inputs are not available for your role.</p>
                )}
                {costing.error && (
                  <p role="alert" className="flex items-start gap-1.5 border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-xs">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {costing.error}
                  </p>
                )}
              </TaskSection>
              <TaskSection title="CostSheet estimate">
                {gates && gates.length > 0 && <CostSheetGatesList gates={gates} />}
                {costing.preview ? (
                  <>
                    {blocked.length > 0 && !costing.preview.costSheet?.result && (
                      <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-[#b93a22]">
                        {blocked.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    )}
                    <CostSheetBreakdownView preview={costing.preview} />
                  </>
                ) : (
                  <p className="text-xs text-[#3373b5]">{inCosting ? 'Calculate to see the CostSheet estimate and the gate status.' : 'No estimate in this state.'}</p>
                )}
              </TaskSection>
            </>
          )}
        </>
      }
      side={
        detail && request ? (
          <>
            <TaskSection title="Request">
              <RequestFacts detail={detail} statusLabel={statusLabel(request.state)} />
              {request.lastReason && <p className="text-[12px] text-[#b93a22]">Note: {request.lastReason}</p>}
            </TaskSection>
            <TaskSection title="Cable">
              <CableSpecs cable={detail.cable} />
            </TaskSection>
            {canApproveCosting && (
              <TaskSection title="Messages">
                <RequestMessageTabs requestId={requestId} token={token}>
                  <RequestCommentsPanel requestId={requestId} token={token} />
                </RequestMessageTabs>
              </TaskSection>
            )}
          </>
        ) : undefined
      }
    />
  );
};
