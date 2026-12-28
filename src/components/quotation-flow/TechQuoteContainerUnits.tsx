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
  const whyOf = (u: StudyUnitView) => {
    const s = answer.get(u.id);
    return s ? [...s.reasons, ...s.missing.map((m) => `Missing: ${m}`)].join(' ') : '';
  };
  const partnerOf = (u: StudyUnitView) => {
    const s = answer.get(u.id);
    return s?.withUnitId ? label.get(s.withUnitId) ?? '' : '';
  };
  // Drums that read the same on every column are one row with a count.
  const groups = new Map<string, StudyUnitView[]>();
  for (const u of units) {
    const s = answer.get(u.id);
    const key = JSON.stringify([u.lineNumber, u.kind, u.label, u.lagged, containerOf.get(u.id), layerOf.get(u.id), u.lengthMm, u.widthMm, u.grossWeightKg, u.missing, s?.result, s?.role, partnerOf(u), whyOf(u)]);
    groups.set(key, [...(groups.get(key) ?? []), u]);
  }
  const drums = units.filter((u) => u.kind !== 'PALLET');
  const pallets = units.length - drums.length;
  const answers = drums.map((u) => answer.get(u.id)?.result);
  const can = answers.filter((r) => r === 'CAN_STACK').length;
  const notChecked = answers.filter((r) => r === 'NOT_CHECKED').length;
  const stackWords = drums.length === 0 ? '' : can > 0 ? `${can} can be stacked` : notChecked > 0 ? `${notChecked} not checked for stacking` : 'none can be stacked';
  const summary = [
    `${drums.length} drum${drums.length === 1 ? '' : 's'}`,
    pallets > 0 ? `${pallets} pallet${pallets === 1 ? '' : 's'}` : '',
    plan.stacked ? 'stacked two high' : 'one layer',
    stackWords,
  ].filter(Boolean).join(', ');
  return (
    <details className="overflow-x-auto rounded-panel border border-line bg-white" data-testid="techquote-container-units">
    <summary className="cursor-pointer px-[18px] py-3 text-[15px] font-semibold text-ink">
      Drums and pallets <span className="text-[13px] font-normal text-muted">{summary}</span>
    </summary>
    <table className="eq-table text-[13px]" data-testid="techquote-container-drums">
      <thead>
        <tr>
          <th className="text-left">Line</th>
          <th className="text-left">Drum or pallet</th>
          <th className="text-right">Count</th>
          <th className="text-right">Container</th>
          <th className="text-right">Layer</th>
          <th className="text-right">Length × width (mm)</th>
          <th className="text-right">Gross weight each</th>
          <th className="text-left">Stacking</th>
        </tr>
      </thead>
      <tbody>
        {[...groups.values()].map((same) => {
          const u = same[0];
          const s = answer.get(u.id);
          const why = whyOf(u);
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
              <td className="text-right tabular-nums" data-testid="techquote-container-unit-count">{same.length}</td>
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
    </details>
  );
};
