import React from 'react';
import { CheckCircle2, Package, Sparkles } from 'lucide-react';
import type { StudyOptionView, StudyPlanView, StudyUnitView } from '../../services/quotationFlowApiService';
import { formatKg } from './TechQuoteHelpers';

/** R13-8A: the plans the study offers, the state of the plan on screen, its totals and the drums and pallets it carries. */

export const STATE_WORDS: Record<'PRELIMINARY' | 'FINAL', string> = { PRELIMINARY: 'Preliminary: not verified', FINAL: 'Final: verified' };

export const StateBadge: React.FC<{ state: 'PRELIMINARY' | 'FINAL' | null; legacy?: boolean; testId?: string }> = ({ state, legacy, testId = 'techquote-container-state' }) => {
  if (legacy) return <span className="border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700" data-testid={testId}>Legacy plan, not verified</span>;
  if (!state) return null;
  const final = state === 'FINAL';
  return (
    <span
      className={`border px-2 py-0.5 text-[11px] font-semibold ${final ? 'border-green-700 bg-green-50 text-green-800' : 'border-amber-500 bg-amber-50 text-amber-800'}`}
      data-testid={testId}
    >
      {STATE_WORDS[state]}
    </span>
  );
};

const optionTypeKey = (o: StudyOptionView) => (o.mixed ? 'MIXED' : o.key.replace('SINGLE-', ''));

const avg = (plan: StudyPlanView, pick: (c: StudyPlanView['containers'][number]) => number | null) => {
  const values = plan.containers.map(pick).filter((v): v is number => v !== null);
  return values.length ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : null;
};

/** The plans on offer: the study's own (mixed) plan and one for each container type that can be planned. */
export const TechQuoteContainerCards: React.FC<{ options: StudyOptionView[]; selected: string; onSelect: (key: string) => void }> = ({ options, selected, onSelect }) => (
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Container plan">
    {options.map((o) => {
      const isSelected = o.key === selected;
      const weight = avg(o.plan, (c) => c.weightLoadPct);
      const length = avg(o.plan, (c) => c.lengthLoadPct);
      return (
        <button
          type="button"
          key={o.key}
          role="radio"
          aria-checked={isSelected}
          onClick={() => onSelect(o.key)}
          className={`relative space-y-2 border-2 p-3 text-start ${isSelected ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-[#ccdcec] bg-white hover:border-[#0050a2]'}`}
          data-testid={`techquote-container-type-${optionTypeKey(o)}`}
        >
          {o.recommended && (
            <span className="absolute -top-2.5 right-3 flex items-center gap-1 bg-green-700 px-2 py-0.5 text-[10px] font-bold text-white">
              <Sparkles className="h-2.5 w-2.5" /> Recommended
            </span>
          )}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className={`h-4 w-4 ${isSelected ? 'text-[#0050a2]' : 'text-slate-500'}`} />
              <p className="text-[12px] font-bold text-[#002f60]">{o.mixed ? 'Mixed container types' : `All ${optionTypeKey(o)}`}</p>
            </div>
            {isSelected && <CheckCircle2 className="h-4 w-4 text-[#0050a2]" />}
          </div>
          <div className="flex items-center justify-between bg-slate-50 px-2 py-1 text-[12px]">
            <span>Containers</span>
            <span className="font-bold tabular-nums" data-testid={`techquote-container-count-${optionTypeKey(o)}`}>
              {o.plan.mix}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-1 border-t border-[#e3ebf4] pt-1 text-[11px]">
            <dt className="text-slate-500">Weight load</dt>
            <dd className="text-right font-semibold tabular-nums">{weight === null ? '—' : `${weight}%`}</dd>
            <dt className="text-slate-500">Length load</dt>
            <dd className="text-right font-semibold tabular-nums">{length === null ? '—' : `${length}%`}</dd>
          </dl>
          <p className="text-[11px] text-slate-600">{o.plan.state === 'FINAL' ? 'Final: verified' : 'Preliminary: not verified'}{o.stacked ? ' · can be stacked' : ''}</p>
        </button>
      );
    })}
  </div>
);

/** What goes in the containers of the plan on screen. */
export const TechQuoteContainerTotals: React.FC<{ plan: StudyPlanView; units: StudyUnitView[] }> = ({ plan, units }) => {
  const drums = units.filter((u) => u.kind === 'DRUM').length;
  const pallets = units.filter((u) => u.kind === 'PALLET').length;
  const weights = units.map((u) => u.grossWeightKg);
  const known = weights.every((w) => typeof w === 'number');
  const items: Array<[string, string]> = [
    ['Containers', plan.mix || '—'],
    ['Drums', String(drums)],
    ['Pallets', String(pallets)],
    ['Gross weight', known ? formatKg(weights.reduce<number>((s, w) => s + (w as number), 0)) : 'not all known'],
    ['Layers', plan.containers.some((c) => c.layers === 2) ? 'Two (stacked)' : 'One'],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-testid="techquote-container-totals">
      {items.map(([label, value]) => (
        <div key={label} className="border border-[#ccdcec] bg-white px-3 py-2">
          <dt className="text-[10px] font-semibold uppercase text-slate-500">{label}</dt>
          <dd className="text-[14px] font-bold tabular-nums text-[#002f60]">{value}</dd>
        </div>
      ))}
    </dl>
  );
};
