import React, { useCallback, useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { flowErrorMessage, quotationFlowApi, type UrgentRequestRow, type UrgentState } from '../../services/quotationFlowApiService';

export const URGENT_STATUS_LABEL: Record<UrgentRequestRow['status'], string> = { PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Rejected' };

/** One line of words about a decision (who, and on what basis). */
export function urgentDecisionText(r: UrgentRequestRow): string | null {
  if (r.status === 'PENDING') return r.note;
  const who = r.decidedByName ?? 'A manager';
  if (r.status === 'APPROVED') {
    return r.decisionBasis === 'ADMIN_REGION_WITHOUT_MANAGER' ? `Approved by ${who} as administrator (the region has no Sales Manager).` : `Approved by ${who}.`;
  }
  return `Rejected by ${who}: ${r.rejectionReason ?? ''}`.trim();
}

interface Props {
  token: string;
  inquiryId: string;
  /** Called after a request or a decision, so the page reloads what depends on it. */
  onChanged?: () => void;
  /** Bumped by the page when it reloads, so the panel reads the state again. */
  reloadKey?: number;
  /** Called with the state each time it is read, so the page can follow it (the Technical Office Release button). */
  onState?: (state: UrgentState) => void;
}

/**
 * R13-5 (D7): the Urgent request of one quotation.
 * - the Sales owner presses Request Urgent and gives a reason;
 * - the Sales Manager of the quotation's region (an administrator only where the region has none) presses Approve or Reject;
 * - everyone else on the quotation sees the state.
 * The server decides every one of those; the buttons only appear when it says the reader may.
 */
export const UrgentPanel: React.FC<Props> = ({ token, inquiryId, onChanged, reloadKey, onState }) => {
  const [state, setState] = useState<UrgentState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'idle' | 'request' | 'reject'>('idle');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    quotationFlowApi
      .urgentState(token, inquiryId)
      .then((s) => {
        setState(s);
        onState?.(s);
      })
      .catch((e) => setError(flowErrorMessage(e, 'The Urgent state could not be loaded.')));
  }, [token, inquiryId, onState]);

  useEffect(() => {
    setState(null);
    setError(null);
    setMode('idle');
    setReason('');
    load();
  }, [load, reloadKey]);

  const run = async (action: () => Promise<UrgentState>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      setState(next);
      onState?.(next);
      setMode('idle');
      setReason('');
      onChanged?.();
    } catch (e) {
      setError(flowErrorMessage(e, 'That did not go through.'));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return error ? <p className="text-[13px] text-error-600" role="alert">{error}</p> : null;
  const r = state.request;
  if (!r && !state.canRequest) return null;
  const text = r ? urgentDecisionText(r) : null;

  return (
    <section className="eq-panel eq-panel-pad space-y-2 break-words text-[14px]" aria-label="Urgent" data-testid="urgent-panel">
      <h2 className="text-[14px] font-bold text-ink">Urgent</h2>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-8 w-8 flex-none place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
          <Clock className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          {r && (
            <p className="font-semibold text-ink" data-testid="urgent-summary">
              Requested by {r.requestedByName ?? 'Sales'}: {r.reason}
            </p>
          )}
          {text && <p className={r?.status === 'PENDING' ? 'text-near' : 'text-muted'} data-testid="urgent-note">{text}</p>}
        </div>
        {r ? (
          <span
            className={`rounded-chip px-[9px] py-0.5 text-[12px] font-semibold ${r.status === 'APPROVED' ? 'bg-success-50 text-success-500' : r.status === 'REJECTED' ? 'bg-error-50 text-error-600' : 'bg-near-tint text-near'}`}
            data-testid="urgent-status"
          >
            {URGENT_STATUS_LABEL[r.status]}
          </span>
        ) : (
          <span className="text-muted" data-testid="urgent-status">Not requested</span>
        )}
        {state.canRequest && mode === 'idle' && (
          <button type="button" className="eq-btn2 ml-auto" onClick={() => setMode('request')} data-testid="urgent-request-open">
            Request Urgent
          </button>
        )}
        {state.canDecide && mode === 'idle' && r && (
          <span className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="eq-btn" disabled={busy} onClick={() => void run(() => quotationFlowApi.decideUrgent(token, inquiryId, r.id, { approve: true }))} data-testid="urgent-approve">
              Approve Urgent
            </button>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => setMode('reject')} data-testid="urgent-reject">
              Reject Urgent
            </button>
          </span>
        )}
      </div>
      {!r && state.cannotRequestReason && <p className="text-muted" data-testid="urgent-cannot">{state.cannotRequestReason}</p>}
      {/* The reason is asked in a window, as the final design draws it. */}
      <Modal
        open={mode !== 'idle'}
        onClose={() => { if (!busy) { setMode('idle'); setReason(''); } }}
        keepOnOutsidePress={Boolean(reason.trim())}
        widthClassName="max-w-[500px]"
        title={
          <>
            {mode === 'reject' ? 'Reject Urgent' : 'Request Urgent'}
            <span className="block text-[13px] font-normal text-muted">
              {mode === 'reject' && r ? `Requested by ${r.requestedByName ?? 'Sales'}: ${r.reason}` : `Urgent: ${r ? URGENT_STATUS_LABEL[r.status] : 'Not requested'}`}
            </span>
          </>
        }
        footer={
          <>
            <button
              type="button"
              className={mode === 'reject' ? 'eq-btn2 !border-transparent !text-late' : 'eq-btn'}
              disabled={busy || !reason.trim()}
              onClick={() =>
                void run(() =>
                  mode === 'request' ? quotationFlowApi.requestUrgent(token, inquiryId, reason.trim()) : quotationFlowApi.decideUrgent(token, inquiryId, r!.id, { approve: false, reason: reason.trim() })
                )
              }
              data-testid="urgent-send"
            >
              {mode === 'reject' ? 'Reject Urgent' : 'Send request'}
            </button>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => { setMode('idle'); setReason(''); }}>
              Cancel
            </button>
          </>
        }
      >
        <div className="space-y-2" data-testid={mode === 'reject' ? 'urgent-reject-form' : 'urgent-request-form'}>
          <label className="block text-[13px] font-semibold text-ink" htmlFor="urgent-reason">
            {mode === 'reject' ? 'Why is it rejected?' : 'Why is it urgent?'}
          </label>
          <textarea
            id="urgent-reason"
            className="eq-input w-full"
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            data-testid="urgent-reason"
          />
          {error && <p className="text-error-600" role="alert" data-testid="urgent-error">{error}</p>}
        </div>
      </Modal>
      {error && mode === 'idle' && <p className="text-error-600" role="alert" data-testid="urgent-error">{error}</p>}
    </section>
  );
};
