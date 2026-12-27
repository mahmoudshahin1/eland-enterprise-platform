import React from 'react';
import { NOT_ENTERED, drumSizeText, packingTypeOf } from '../../domain/packingType';
import type { TechnicalDrumInfo, TechnicalLine } from '../../services/quotationFlowApiService';
import {
  DIFFERENCE_CLASS,
  DIFFERENCE_WORD,
  formatKg,
  formatMetres,
  lengthDifference,
  physicalDrumRows,
  scheduleTotalM,
} from './TechQuoteHelpers';

/** The drums under one cable: one row per drum (a row of 3 drums gives drums 1, 2 and 3). */
export const TechQuoteDrumRows: React.FC<{ line: TechnicalLine; drums?: Record<string, TechnicalDrumInfo> }> = ({ line, drums }) => {
  const schedule = line.drumSchedule?.rows ?? [];
  if (schedule.length === 0) {
    return <p className="px-3 py-2 text-[12px] text-slate-500">No cutting lengths yet for this cable.</p>;
  }
  const { rows, total: drumTotal } = physicalDrumRows(line, drums);
  const total = scheduleTotalM(schedule);
  const diff = lengthDifference(total, line.requestedLengthMeters);
  const totalWeight = rows.every((r) => r.weightKg != null) ? rows.reduce((sum, r) => sum + (r.weightKg ?? 0), 0) : null;
  return (
    <div className="overflow-hidden rounded-panel border border-line bg-white">
    <table className="eq-table w-full text-[13px] max-md:!block max-md:[&_thead]:sr-only max-md:[&_tbody]:block max-md:[&_tr]:block max-md:[&_tr]:border-t max-md:[&_tr]:border-line max-md:[&_td]:!flex max-md:[&_td]:!h-auto max-md:[&_td]:justify-between max-md:[&_td]:gap-3 max-md:[&_td]:!border-0 max-md:[&_td]:!px-4 max-md:[&_td]:!py-1 max-md:[&_td:empty]:!hidden max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)]" data-testid="techquote-drum-rows">
      <thead>
        <tr>
          <th className="text-left">Drum No.</th>
          <th className="text-left">Drum code</th>
          <th className="text-left" title="Point at a drum type to read its size (flange x barrel x width) from the Drum Master">Type</th>
          <th className="text-right">Length</th>
          <th className="text-right">Tolerance</th>
          <th className="text-right" title="Empty drum (Drum Master) + cable weight × length">Weight</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.drumNo} data-testid="techquote-drum-row">
            <td data-label="Drum No." className="tabular-nums">{r.drumNo}</td>
            <td data-label="Drum code" className="font-semibold text-ink">
              {r.drumCode}
              {r.lagged && (
                <span className="ml-1.5 rounded-chip bg-tint px-2 py-0.5 text-[12px] font-semibold text-brand-500" data-testid="techquote-drum-lagged" title="This drum is lagged">
                  lagged
                </span>
              )}
            </td>
            <td data-label="Type" title={`Size (mm): ${drumSizeText({ flange: drums?.[r.drumCode]?.flangeMm, barrel: drums?.[r.drumCode]?.barrelMm, width: drums?.[r.drumCode]?.widthMm })}`}>{packingTypeOf({ drumCode: r.drumCode, drumType: r.drumType, description: drums?.[r.drumCode]?.description }) ?? NOT_ENTERED}</td>
            <td data-label="Length" className="text-right tabular-nums">{formatMetres(r.lengthM)}</td>
            <td data-label="Tolerance" className="text-right tabular-nums">{r.tolerancePercent == null ? '—' : `${r.tolerancePercent} %`}</td>
            <td data-label="Weight"
              className="text-right tabular-nums"
              title={r.understatedBy?.length ? `Understated: ${r.understatedBy.join('; ')}` : r.weightPartial ? 'Drum or cable weight is missing in the master data' : undefined}
            >
              {formatKg(r.weightKg)}
              {r.weightPartial || r.understatedBy?.length ? ' *' : ''}
            </td>
          </tr>
        ))}
        {drumTotal > rows.length && (
          <tr>
            <td colSpan={6} className="text-center text-slate-500">{drumTotal - rows.length} more drums not listed.</td>
          </tr>
        )}
        <tr className="bg-brand-50 font-semibold">
          <td colSpan={3}>
            {drumTotal} drum{drumTotal === 1 ? '' : 's'} {line.drumSchedule?.source === 'AUTO' ? '(suggested)' : '(set by hand)'}
          </td>
          <td className="text-right tabular-nums">
            {formatMetres(total)}{' '}
            {diff.tone !== 'unknown' && (
              <span className={DIFFERENCE_CLASS[diff.tone]}>
                ({diff.label} {DIFFERENCE_WORD[diff.tone]})
              </span>
            )}
          </td>
          <td />
          <td className="text-right tabular-nums">{formatKg(totalWeight)}</td>
        </tr>
      </tbody>
    </table>
    <p className="border-t border-line px-[18px] py-2.5 text-[13px] text-muted">
      Weight: empty drum (Drum Master) + cable weight × length.
      {rows.some((r) => r.understatedBy?.length) ? ` * Understated: ${[...new Set(rows.flatMap((r) => r.understatedBy ?? []))].join('; ')}.` : rows.some((r) => r.weightPartial) ? ' * Drum or cable weight is missing in the master data.' : ''}
    </p>
    </div>
  );
};
