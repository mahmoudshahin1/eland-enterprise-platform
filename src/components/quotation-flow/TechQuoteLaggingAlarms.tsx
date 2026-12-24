import React from 'react';
import type { TechnicalQuotation } from '../../services/quotationFlowApiService';
import { formatKg } from './TechQuoteHelpers';

/**
 * R13-7B: what lagging means for the quotation as a whole: the alarms for a lagged weight or size that is missing, the mark that
 * a total is understated because of it, and that lagging has no price yet (Costing computes without it). Shown on the Cables tab.
 */
export const TechQuoteLaggingAlarms: React.FC<{ technical: Pick<TechnicalQuotation, 'lagging'> }> = ({ technical }) => {
  const lagging = technical.lagging;
  if (!lagging || (!lagging.anyLagged && lagging.issues.length === 0)) return null;
  return (
    <section className="space-y-1 border border-[#ccdcec] bg-[#f8fbff] px-3 py-2 text-[12px]" aria-label="Lagging" data-testid="techquote-lagging-alarms">
      <p className="font-semibold text-[#002f60]">
        Lagging is on for some drums
        {lagging.grossWeightKg !== null && (
          <span className="ml-2 font-normal text-slate-700" data-testid="techquote-lagging-gross">
            Gross weight with the lagging used: {formatKg(lagging.grossWeightKg)}
            {lagging.understated ? ' (understated)' : ''}
          </span>
        )}
      </p>
      {lagging.issues.length > 0 && (
        <ul className="space-y-0.5" data-testid="techquote-lagging-issues">
          {lagging.issues.map((i) => (
            <li key={`${i.code}-${i.drumCode}`} className="font-semibold text-[#f05335]">
              Alarm: {i.message}
            </li>
          ))}
        </ul>
      )}
      {lagging.understated && (
        <p className="text-slate-700" data-testid="techquote-lagging-understated">
          A total is understated: where a lagged value is missing the value without lagging is used. Nothing is estimated.
        </p>
      )}
      {lagging.anyLagged && (
        <p className="text-slate-700" data-testid="techquote-lagging-notpriced">
          Notice: Lagging is not priced; Costing computes the cost without it.
        </p>
      )}
    </section>
  );
};
