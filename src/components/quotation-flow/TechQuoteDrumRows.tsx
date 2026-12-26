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
    <table className="eq-table w-full text-[12px]" data-testid="techquote-drum-rows">
      <thead>
        <tr>
          <th className="text-left">Drum No.</th>
          <th className="text-left">Drum code</th>
          <th className="text-left">Packing type</th>
          <th className="text-left" title="Flange x barrel x width, from the Drum Master">Size (mm)</th>
          <th className="text-right">Length</th>
          <th className="text-right">Tolerance</th>
          <th className="text-right" title="Empty drum (Drum Master) + cable weight × length">Weight</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.drumNo} data-testid="techquote-drum-row">
            <td className="tabular-nums">{r.drumNo}</td>
            <td className="font-semibold text-[#002f60]">
              {r.drumCode}
              {r.lagged && (
                <span className="ml-1 border border-[#0050a2] px-1 text-[10px] font-bold uppercase text-[#0050a2]" data-testid="techquote-drum-lagged" title="This drum is lagged">
                  lagged
                </span>
              )}
            </td>
            <td>{packingTypeOf({ drumCode: r.drumCode, drumType: r.drumType, description: drums?.[r.drumCode]?.description }) ?? NOT_ENTERED}</td>
            <td className="whitespace-nowrap tabular-nums">{drumSizeText({ flange: drums?.[r.drumCode]?.flangeMm, barrel: drums?.[r.drumCode]?.barrelMm, width: drums?.[r.drumCode]?.widthMm })}</td>
            <td className="text-right tabular-nums">{formatMetres(r.lengthM)}</td>
            <td className="text-right tabular-nums">{r.tolerancePercent == null ? '—' : `${r.tolerancePercent} %`}</td>
            <td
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
            <td colSpan={7} className="text-center text-slate-500">{drumTotal - rows.length} more drums not listed.</td>
          </tr>
        )}
        <tr className="bg-[#f2f6fb] font-semibold">
          <td colSpan={4} className="text-right">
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
  );
};
