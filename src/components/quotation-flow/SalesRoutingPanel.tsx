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

const fieldCls = 'border border-[#ccdcec] bg-white px-2 py-1.5 text-[13px]';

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
    <div className="eq-card flex flex-wrap items-end gap-3 p-3" data-testid="sales-path-routing">
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block font-semibold text-[#002f60]">Region (needed to send)</span>
        <select className={fieldCls} value={region} onChange={(e) => setRegion(e.target.value as MarketRegion | '')}>
          <option value="">Choose…</option>
          {MARKET_REGIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </label>
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block font-semibold text-[#002f60]">Priority</span>
        <select className={fieldCls} value={priority} onChange={(e) => setPriority(e.target.value === 'URGENT' ? 'URGENT' : 'NORMAL')}>
          <option value="NORMAL">Normal</option>
          <option value="URGENT">Urgent</option>
        </select>
      </label>
      <button type="button" className="eq-btn2" disabled={!region || !changed || busy} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save region and priority'}
      </button>
      {error && <p className="w-full text-[13px] text-red-700" role="alert">{error}</p>}
    </div>
  );
};
