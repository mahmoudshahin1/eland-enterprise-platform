import React, { useEffect, useState } from 'react';
import {
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  type MarketRegion,
  type QuotationFlowDetail,
  type QuotationPriority,
} from '../../services/quotationFlowApiService';

/** Region and priority can be set by Sales only on the current version before it is sent. */
export function canEditRouting(
  detail: Pick<QuotationFlowDetail, 'isCurrent' | 'toStatus' | 'stage' | 'availableActions' | 'sendToTechnicalOfficeBlockedReason'>,
  isSales: boolean
) {
  // Only the quotation's Sales owner sends it, so only they set its region and priority (item 0).
  if (detail.sendToTechnicalOfficeBlockedReason) return false;
  return detail.isCurrent && detail.stage === 'SALES' && detail.toStatus === 'NOT_SENT' && (isSales || detail.availableActions.includes('send_to_technical_office'));
}

const fieldCls = 'eq-input w-full';

/**
 * Region (needed to send) and priority of a version not sent yet. Shown only while canEditRouting allows it; the
 * server checks the same rule on save.
 */
export const SalesRoutingPanel: React.FC<{
  token: string;
  detail: QuotationFlowDetail;
  isSales: boolean;
  /** Called after a save, with the notice to show. */
  onSaved: (notice: string) => void;
}> = ({ token, detail, isSales, onSaved }) => {
  const [region, setRegion] = useState<MarketRegion | ''>(detail.marketRegion ?? '');
  const [priority, setPriority] = useState<QuotationPriority>(detail.priority);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRegion(detail.marketRegion ?? '');
    setPriority(detail.priority);
    setError(null);
  }, [detail.inquiryId, detail.marketRegion, detail.priority]);

  if (!canEditRouting(detail, isSales)) return null;
  const changed = region !== (detail.marketRegion ?? '') || priority !== detail.priority;

  const save = async () => {
    if (!region) return;
    setBusy(true);
    setError(null);
    try {
      await quotationFlowApi.setRouting(token, detail.inquiryId, { marketRegion: region, priority });
      onSaved('Region and priority saved.');
    } catch (e) {
      setError(flowErrorMessage(e, 'The region and priority were not saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="eq-panel eq-panel-pad flex flex-wrap items-end gap-3" data-testid="sales-path-routing">
      <label className="eq-label min-w-0 flex-1 basis-44">
        <span>Region (needed to send)</span>
        <select className={fieldCls} value={region} onChange={(e) => setRegion(e.target.value as MarketRegion | '')}>
          <option value="">Choose…</option>
          {MARKET_REGIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </label>
      <label className="eq-label min-w-0 flex-1 basis-44">
        <span>Priority</span>
        <select className={fieldCls} value={priority} onChange={(e) => setPriority(e.target.value === 'URGENT' ? 'URGENT' : 'NORMAL')}>
          <option value="NORMAL">Normal</option>
          <option value="URGENT">Urgent</option>
        </select>
      </label>
      <button type="button" className="eq-btn2" disabled={!region || !changed || busy} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save region and priority'}
      </button>
      {error && <p className="w-full text-[14px] text-error-600" role="alert">{error}</p>}
    </div>
  );
};
