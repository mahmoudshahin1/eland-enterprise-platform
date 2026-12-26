import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { Row, RowList, RowNumber } from '../ui/Row';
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
    <section className="eq-panel eq-panel-pad space-y-3 text-[14px]" aria-label="Urgent requests waiting for you" data-testid="urgent-requests-panel">
      <h3 className="eq-h2">Urgent requests waiting for your decision ({rows?.length ?? 0})</h3>
      {error && <p className="text-error-600" role="alert">{error}</p>}
      <RowList>
        {(rows ?? []).map((row) => (
          <Row key={row.id} tone="hot" className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="urgent-request-row">
            <div className="min-w-0 flex-1 basis-[260px]">
              <RowNumber onClick={() => onOpenQuotation(row.inquiryId)} data-testid="urgent-request-open-quotation">
                {row.inquiryNumber} V{row.versionNo}
              </RowNumber>
              <p className="break-words text-[13px] text-muted">
                {row.customerName} · {row.regionLabel ?? 'No region'} · Requested by {row.requestedByName ?? 'Sales'}: {row.reason}
              </p>
              {row.note && <p className="break-words text-[13px] text-near">{row.note}</p>}
            </div>
            <span className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => void decide(row, true)} data-testid="urgent-request-approve">
                Approve Urgent
              </Button>
              <Button variant="secondary" disabled={busy} aria-expanded={rejecting === row.id} onClick={() => setRejecting(rejecting === row.id ? null : row.id)} data-testid="urgent-request-reject">
                Reject Urgent
              </Button>
            </span>
            {rejecting === row.id && (
              <div className="flex w-full flex-wrap items-end gap-2">
                <label className="eq-label min-w-[220px] flex-1">
                  <span>Reason</span>
                  <input className="eq-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it rejected?" data-testid="urgent-request-reject-reason" />
                </label>
                <Button variant="accent" disabled={busy || !reason.trim()} onClick={() => void decide(row, false)} data-testid="urgent-request-reject-confirm">
                  Reject
                </Button>
              </div>
            )}
          </Row>
        ))}
      </RowList>
    </section>
  );
};
