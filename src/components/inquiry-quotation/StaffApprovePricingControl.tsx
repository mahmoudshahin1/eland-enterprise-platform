import React, { useState } from 'react';
import { approveQuotationPricing } from '../../services/commercialPricingApiService';

/**
 * COSTING_MANAGER-only control on the staff inquiry screen.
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
    try {
      await approveQuotationPricing(jwtToken, quotationId);
      setDone(true);
      await onApproved?.();
    } catch {
      /* Server message is enough in network log; no error banner on the demo path. */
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
    </div>
  );
}
