import React from 'react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import type { LaggingRowView } from '../../domain/lagging/lineLaggingView';
import { formatMetres } from './TechQuoteHelpers';
import { TechQuoteLaggingToggle } from './TechQuoteLaggingToggle';

/** R13-7B: one drum row's Lagging toggle, from the server's resolved rows. */
export interface DrumLaggingControl {
  disabled: boolean;
  onToggle: (row: LaggingRowView) => void;
  onReset: (row: LaggingRowView) => void;
}

/** The drums saved on a cable, beside its drum count: "2 × EWD630 @ 400 m", each with its Lagging switch under it. */
export const TechQuoteDrumSummary: React.FC<{ line: TechnicalLine; lagging?: DrumLaggingControl }> = ({ line, lagging }) => {
  const rows = (line.drumSchedule?.rows ?? []).filter((r) => r.drumCode && Number(r.noOfDrums) > 0);
  if (rows.length === 0) return null;
  return (
    <div className="space-y-1 text-[12px] text-muted" data-testid="techquote-drum-summary">
      {rows.map((r, i) => {
        const lag = line.lagging?.rows.find((x) => x.key === drumRowKey(r.drumCode, Number(r.cuttingLengthM)));
        return (
          <div key={`${r.drumCode}-${i}`} className="tabular-nums" data-testid="techquote-drum-chip">
            <span className="block whitespace-nowrap">
              {Number(r.noOfDrums)} × {r.drumCode} @ {formatMetres(Number(r.cuttingLengthM))}
            </span>
            {lag && lagging && (
              <TechQuoteLaggingToggle
                subject={`drum ${r.drumCode} at ${formatMetres(Number(r.cuttingLengthM))}`}
                lagged={lag.lagged}
                changedHere={lag.changedHere}
                disabled={lagging.disabled}
                disabledReason="The quotation is read-only."
                onToggle={() => lagging.onToggle(lag)}
                onReset={() => lagging.onReset(lag)}
                testId="techquote-lagging-drum"
                compact
              />
            )}
            {lag?.lagged && !lagging && <span className="text-[12px] font-bold text-brand-500">lagged</span>}
          </div>
        );
      })}
    </div>
  );
};
