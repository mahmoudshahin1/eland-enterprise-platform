import React from 'react';
import { CUTTING_TONE_CLASS, cuttingProgress, formatMetres } from './TechQuoteHelpers';

const BAR_CLASS = {
  complete: 'bg-green-600',
  left: 'bg-[#f05335]',
  over: 'bg-[#0050a2]',
  unset: 'bg-slate-300',
} as const;

/** The live bar: cut X of Y, Z left, with a warning when the drums are over or under the required length. */
export const TechQuoteCuttingProgress: React.FC<{ cutM: number; requiredM: number | null | undefined }> = ({ cutM, requiredM }) => {
  const p = cuttingProgress(cutM, requiredM);
  return (
    <div className="space-y-1" data-testid="techquote-cutting-progress">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold text-[#002f60] tabular-nums">
          Cut {formatMetres(p.cutM)} of {formatMetres(p.requiredM)}
        </span>
        <span className={`font-semibold tabular-nums ${CUTTING_TONE_CLASS[p.tone]}`}>
          {p.tone === 'left' ? `${formatMetres(p.leftM)} left` : p.tone === 'over' ? `${formatMetres(p.overM)} over` : p.label}
        </span>
      </div>
      <div className="h-2 w-full border border-[#ccdcec] bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent}>
        <div className={`h-full ${BAR_CLASS[p.tone]}`} style={{ width: `${p.percent}%` }} />
      </div>
      {p.tone === 'left' && p.cutM > 0 && (
        <p className="text-[12px] text-[#f05335]" role="status">Under the required length: {formatMetres(p.leftM)} still to cut.</p>
      )}
      {p.tone === 'over' && (
        <p className="text-[12px] text-[#0050a2]" role="status">Over the required length by {formatMetres(p.overM)}.</p>
      )}
    </div>
  );
};
