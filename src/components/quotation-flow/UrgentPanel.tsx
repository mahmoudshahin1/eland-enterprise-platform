import React, { useCallback, useEffect, useState } from 'react';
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

  if (!state) return error ? <p className="text-[13px] text-red-700" role="alert">{error}</p> : null;
  const r = state.request;
  if (!r && !state.canRequest) return null;
  const text = r ? urgentDecisionText(r) : null;

  return (
    <section className="eq-card space-y-2 p-3 text-[13px]" aria-label="Urgent" data-testid="urgent-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-brand-900">Urgent</span>
        {r ? (
          <span
            className={`rounded border px-2 py-0.5 text-[12px] font-semibold ${r.status === 'APPROVED' ? 'border-green-600 text-green-700' : r.status === 'REJECTED' ? 'border-red-400 text-red-700' : 'border-amber-500 text-amber-700'}`}
            data-testid="urgent-status"
          >
            {URGENT_STATUS_LABEL[r.status]}
          </span>
        ) : (
          <span className="text-slate-600" data-testid="urgent-status">Not requested</span>
        )}
        {state.canRequest && mode === 'idle' && (
          <button type="button" className="eq-btn2 ml-auto" onClick={() => setMode('request')} data-testid="urgent-request-open">
            Request Urgent
          </button>
        )}
        {state.canDecide && mode === 'idle' && r && (
          <span className="ml-auto flex gap-2">
            <button type="button" className="eq-btn" disabled={busy} onClick={() => void run(() => quotationFlowApi.decideUrgent(token, inquiryId, r.id, { approve: true }))} data-testid="urgent-approve">
              Approve Urgent
            </button>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => setMode('reject')} data-testid="urgent-reject">
              Reject Urgent
            </button>
          </span>
        )}
      </div>
      {r && (
        <p className="text-slate-700" data-testid="urgent-summary">
          Requested by {r.requestedByName ?? 'Sales'}: {r.reason}
        </p>
      )}
      {text && <p className={r?.status === 'PENDING' ? 'text-amber-800' : 'text-slate-700'} data-testid="urgent-note">{text}</p>}
      {!r && state.cannotRequestReason && <p className="text-slate-600" data-testid="urgent-cannot">{state.cannotRequestReason}</p>}
      {(mode === 'request' || mode === 'reject') && (
        <div className="space-y-2" data-testid={mode === 'request' ? 'urgent-request-form' : 'urgent-reject-form'}>
          <label className="block font-semibold" htmlFor="urgent-reason">
            {mode === 'request' ? 'Why is it urgent?' : 'Why is it rejected?'}
          </label>
          <textarea
            id="urgent-reason"
            className="w-full rounded border border-brand-200 p-2"
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            data-testid="urgent-reason"
          />
          <div className="flex gap-2">
            <button
              type="button"
              className="eq-btn"
              disabled={busy || !reason.trim()}
              onClick={() =>
                void run(() =>
                  mode === 'request' ? quotationFlowApi.requestUrgent(token, inquiryId, reason.trim()) : quotationFlowApi.decideUrgent(token, inquiryId, r!.id, { approve: false, reason: reason.trim() })
                )
              }
              data-testid="urgent-send"
            >
              {mode === 'request' ? 'Send request' : 'Reject Urgent'}
            </button>
            <button type="button" className="eq-btn2" onClick={() => { setMode('idle'); setReason(''); }}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-red-700" role="alert" data-testid="urgent-error">{error}</p>}
    </section>
  );
};
