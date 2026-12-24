import React, { useCallback, useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type UrgentRequestRow } from '../../services/quotationFlowApiService';

interface Props {
  token: string;
  onOpenQuotation: (inquiryId: string) => void;
  /** Called after a decision, so the list and the dashboard count reload. */
  onChanged?: () => void;
}

/**
 * R13-5: the Urgent requests that wait for this Sales Manager (or, with no Sales Manager for the region, for an
 * administrator). Shown above the list the "Waiting for my approval" chip opens; the same query feeds the chip's count.
 */
export const UrgentRequestsPanel: React.FC<Props> = ({ token, onOpenQuotation, onChanged }) => {
  const [rows, setRows] = useState<UrgentRequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    quotationFlowApi
      .urgentRequests(token)
      .then((r) => setRows(r.requests))
      .catch((e) => setError(flowErrorMessage(e, 'The Urgent requests could not be loaded.')));
  }, [token]);
  useEffect(load, [load]);

  const decide = async (row: UrgentRequestRow, approve: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await quotationFlowApi.decideUrgent(token, row.inquiryId, row.id, approve ? { approve } : { approve, reason: reason.trim() });
      setRejecting(null);
      setReason('');
      load();
      onChanged?.();
    } catch (e) {
      setError(flowErrorMessage(e, 'That did not go through.'));
    } finally {
      setBusy(false);
    }
  };

  if (!rows && !error) return null;
  if (rows && rows.length === 0 && !error) return null;
  return (
    <section className="eq-card m-3 space-y-2 p-3 text-[13px]" aria-label="Urgent requests waiting for you" data-testid="urgent-requests-panel">
      <h3 className="font-semibold text-brand-900">Urgent requests waiting for your decision ({rows?.length ?? 0})</h3>
      {error && <p className="text-red-700" role="alert">{error}</p>}
      <ul className="divide-y divide-[#ccdcec]">
        {(rows ?? []).map((row) => (
          <li key={row.id} className="space-y-1 py-2" data-testid="urgent-request-row">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="font-mono font-semibold text-[#0050a2] hover:underline" onClick={() => onOpenQuotation(row.inquiryId)} data-testid="urgent-request-open-quotation">
                {row.inquiryNumber} V{row.versionNo}
              </button>
              <span>{row.customerName}</span>
              <span className="text-slate-600">{row.regionLabel ?? 'No region'}</span>
              <span className="ml-auto flex gap-2">
                <button type="button" className="eq-btn" disabled={busy} onClick={() => void decide(row, true)} data-testid="urgent-request-approve">
                  Approve Urgent
                </button>
                <button type="button" className="eq-btn2" disabled={busy} onClick={() => setRejecting(rejecting === row.id ? null : row.id)} data-testid="urgent-request-reject">
                  Reject Urgent
                </button>
              </span>
            </div>
            <p className="text-slate-700">Requested by {row.requestedByName ?? 'Sales'}: {row.reason}</p>
            {row.note && <p className="text-amber-800">{row.note}</p>}
            {rejecting === row.id && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`urgent-reject-${row.id}`}>Reason</label>
                <input id={`urgent-reject-${row.id}`} className="h-8 min-w-[240px] flex-1 rounded border border-brand-200 px-2" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it rejected?" data-testid="urgent-request-reject-reason" />
                <button type="button" className="eq-btn" disabled={busy || !reason.trim()} onClick={() => void decide(row, false)} data-testid="urgent-request-reject-confirm">
                  Reject
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
