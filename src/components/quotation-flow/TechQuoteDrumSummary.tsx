import React from 'react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import type { LaggingRowView } from '../../domain/lagging/lineLaggingView';
import { formatMetres, lineDrumCount, scheduleTotalM } from './TechQuoteHelpers';
import { TechQuoteLaggingToggle } from './TechQuoteLaggingToggle';

/** R13-7B: one drum row's Lagging toggle, from the server's resolved rows. */
export interface DrumLaggingControl {
  disabled: boolean;
  onToggle: (row: LaggingRowView) => void;
  onReset: (row: LaggingRowView) => void;
}

/**
 * The drums saved on a cable, in one line under it: "2 × EWD630 @ 400 m · 1 × EWD800 @ 250 m".
 * The full list (one row per drum, with weights) opens from the row's arrow.
 */
export const TechQuoteDrumSummary: React.FC<{ line: TechnicalLine; open: boolean; onToggle: () => void; lagging?: DrumLaggingControl }> = ({ line, open, onToggle, lagging }) => {
  const rows = (line.drumSchedule?.rows ?? []).filter((r) => r.drumCode && Number(r.noOfDrums) > 0);
  if (rows.length === 0) return null;
  const drums = lineDrumCount(line);
  const source = line.drumSchedule?.source === 'AUTO' ? 'chosen automatically' : 'set by hand';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-700" data-testid="techquote-drum-summary">
      <span className="font-semibold text-[#002f60]">
        {drums} drum{drums === 1 ? '' : 's'}, {formatMetres(scheduleTotalM(rows))}
      </span>
      {rows.map((r, i) => {
        const lag = line.lagging?.rows.find((x) => x.key === drumRowKey(r.drumCode, Number(r.cuttingLengthM)));
        return (
          <span key={`${r.drumCode}-${i}`} className="inline-flex flex-wrap items-center gap-1.5 border border-[#ccdcec] bg-white px-1.5 py-0.5 tabular-nums" data-testid="techquote-drum-chip">
            <span>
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
            {lag?.lagged && !lagging && <span className="text-[10px] font-bold uppercase text-[#0050a2]">lagged</span>}
          </span>
        );
      })}
      <span className="text-slate-500">({source})</span>
      <button type="button" className="text-[#0050a2] underline" onClick={onToggle} aria-expanded={open}>
        {open ? 'Hide each drum' : 'Show each drum'}
      </button>
    </div>
  );
};
