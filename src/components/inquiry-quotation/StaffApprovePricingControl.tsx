import React, { useState } from 'react';
import { approveQuotationPricing } from '../../services/commercialPricingApiService';

/**
 * The older Approve Pricing, kept for VIP and for a customer's own inquiry. A Sales quotation is approved in its offer
 * (QuotationSectionV2), where the server's rule decides who sees the button; it never shows this one.
 * Does not call GET /api/v2/inquiries/:id/quotation (that route 401s for costing).
 * Status/id come from the commercial inquiry payload the costing role can already load.
 */
export function StaffApprovePricingControl(props: {
  jwtToken: string | null;
  quotationId: string | null | undefined;
  commercialPricingStatus: string | null | undefined;
  onApproved?: () => void | Promise<void>;
}) {
  const { jwtToken, quotationId, commercialPricingStatus, onApproved } = props;
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const status = (commercialPricingStatus || '').toUpperCase();
  // FIX-2b: when the inquiry payload omits status but we have a quotation id (common for
  // COSTING_MANAGER who cannot GET v2/quotation), still offer Approve Pricing.
  const needsApproval =
    status === 'PRICING_APPROVAL_REQUIRED' ||
    status === 'PRICING_CALCULATED' ||
    (!status && Boolean(quotationId));
  const alreadyApproved = status === 'PRICING_APPROVED' || done;

  if (!quotationId) return null;
  if (!needsApproval && !alreadyApproved) return null;

  const onClick = async () => {
    if (!jwtToken || !quotationId || busy || alreadyApproved) return;
    setBusy(true);
    setRefusal(null);
    try {
      await approveQuotationPricing(jwtToken, quotationId);
      setDone(true);
      await onApproved?.();
    } catch (err) {
      setRefusal(err instanceof Error && err.message ? err.message : 'The pricing could not be approved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="approve-pricing-panel"
      className="rounded-none border border-amber-300 bg-amber-50 p-3.5 space-y-2 shadow-sm"
    >
      <p className="text-[11px] font-bold uppercase tracking-wide text-amber-900">Commercial pricing</p>
      <p className="text-xs text-slate-600 tabular-nums">Status: {status || '—'}</p>
      {alreadyApproved ? (
        <p className="text-xs font-semibold text-emerald-700">Pricing approved</p>
      ) : (
        <button
          type="button"
          data-testid="approve-pricing-button"
          disabled={busy || !jwtToken}
          onClick={() => void onClick()}
          className="rounded-none bg-brand-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? 'Approving…' : 'Approve Pricing'}
        </button>
      )}
      {refusal ? (
        <p role="alert" data-testid="approve-pricing-refusal" className="text-xs font-semibold text-red-700">
          {refusal}
        </p>
      ) : null}
    </div>
  );
}
