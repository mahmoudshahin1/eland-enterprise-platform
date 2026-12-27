import React from 'react';
import { AlertTriangle } from 'lucide-react';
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
    <section className="flex items-start gap-3 rounded-panel bg-warning-50 px-5 py-4 text-[13px] text-ink" aria-label="Lagging" data-testid="techquote-lagging-alarms">
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-warning-700" aria-hidden />
      <div>
        <p className="font-bold text-warning-700">Lagging is on for some drums</p>
        {lagging.grossWeightKg !== null && (
          <p data-testid="techquote-lagging-gross">
            Gross weight with the lagging used: {formatKg(lagging.grossWeightKg)}
            {lagging.understated ? ' (understated)' : ''}
          </p>
        )}
        <ul className="list-disc pl-5">
          {lagging.issues.length > 0 && (
            <li className="list-none">
              <ul className="list-disc" data-testid="techquote-lagging-issues">
                {lagging.issues.map((i) => (
                  <li key={`${i.code}-${i.drumCode}`}>Alarm: {i.message}</li>
                ))}
              </ul>
            </li>
          )}
          {lagging.understated && (
            <li data-testid="techquote-lagging-understated">A total is understated: where a lagged value is missing the value without lagging is used. Nothing is estimated.</li>
          )}
          {lagging.anyLagged && <li data-testid="techquote-lagging-notpriced">Notice: Lagging is not priced; Costing computes the cost without it.</li>}
        </ul>
      </div>
    </section>
  );
};
