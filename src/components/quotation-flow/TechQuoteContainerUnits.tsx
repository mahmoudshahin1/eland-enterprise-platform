import React from 'react';
import type { StudyPlanView, StudyUnitView } from '../../services/quotationFlowApiService';
import { formatKg } from './TechQuoteHelpers';

/**
 * R13-8A: the drums and pallets of the plan on screen, each with the container it is in, its size and weight, and, for a drum, its
 * stacking answer: CAN STACK, CANNOT STACK or NOT CHECKED (calculated from size and weight; the reasons and the missing values on hover and below).
 */

export const STACK_WORDS = { CAN_STACK: 'CAN STACK', CANNOT_STACK: 'CANNOT STACK', NOT_CHECKED: 'NOT CHECKED' } as const;
const STACK_TONE = { CAN_STACK: 'text-green-800', CANNOT_STACK: 'text-accent-700', NOT_CHECKED: 'text-amber-700' } as const;

export const StackWord: React.FC<{ result: keyof typeof STACK_WORDS }> = ({ result }) => <span className={`font-bold ${STACK_TONE[result]}`}>{STACK_WORDS[result]}</span>;

export const TechQuoteContainerUnits: React.FC<{ plan: StudyPlanView; units: StudyUnitView[] }> = ({ plan, units }) => {
  const containerOf = new Map<string, number>();
  const layerOf = new Map<string, number>();
  plan.arrangement.containers.forEach((c, i) => c.units.forEach((u) => (containerOf.set(u.unitId, i + 1), layerOf.set(u.unitId, u.layer))));
  const answer = new Map(plan.unitStacking.map((s) => [s.unitId, s]));
  const label = new Map(units.map((u) => [u.id, `${u.label} (line ${u.lineNumber})`]));
  return (
    <div className="overflow-x-auto rounded-panel border border-line bg-white">
    <h3 className="px-[18px] py-3 text-[15px] font-semibold text-ink">Drums and pallets</h3>
    <table className="eq-table text-[13px]" data-testid="techquote-container-drums">
      <thead>
        <tr>
          <th className="text-left">Line</th>
          <th className="text-left">Drum or pallet</th>
          <th className="text-right">Container</th>
          <th className="text-right">Layer</th>
          <th className="text-right">Length × width (mm)</th>
          <th className="text-right">Gross weight</th>
          <th className="text-left">Stacking</th>
        </tr>
      </thead>
      <tbody>
        {units.map((u) => {
          const s = answer.get(u.id);
          const why = s ? [...s.reasons, ...s.missing.map((m) => `Missing: ${m}`)].join(' ') : '';
          return (
            <tr key={u.id} data-testid="techquote-container-unit" data-kind={u.kind}>
              <td>{u.lineNumber}</td>
              <td className="font-semibold text-ink">
                {u.label}
                {u.lagged ? ' (lagged)' : ''}
                {u.missing.length > 0 && (
                  <span className="ml-1 font-normal text-amber-700" title={u.missing.join(' ')}>
                    · data missing
                  </span>
                )}
              </td>
              <td className="text-right tabular-nums">{containerOf.get(u.id) ?? '—'}</td>
              <td className="text-right tabular-nums">{layerOf.get(u.id) ?? '—'}</td>
              <td className="text-right tabular-nums">
                {u.lengthMm !== null && u.widthMm !== null ? `${Math.round(u.lengthMm)} × ${Math.round(u.widthMm)}` : 'not known'}
              </td>
              <td className="text-right tabular-nums">{u.grossWeightKg === null ? 'not known' : formatKg(u.grossWeightKg)}</td>
              <td title={why || undefined} data-testid="techquote-container-unit-stacking">
                {u.kind === 'PALLET' ? (
                  <span className="text-slate-500">Pallets are not stacked</span>
                ) : s ? (
                  <>
                    <StackWord result={s.result} />
                    {s.role === 'UPPER' && s.withUnitId ? <span className="text-slate-500"> · on {label.get(s.withUnitId)}</span> : null}
                    {s.role === 'LOWER' && s.withUnitId ? <span className="text-slate-500"> · carries {label.get(s.withUnitId)}</span> : null}
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
};
