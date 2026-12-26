import React, { useEffect, useState } from 'react';
import type { EstimateSettingRow } from '../../../../services/costSheetParametersApiService';
import { useCostSheetTable } from './useCostSheetTable';
import { CONTROL, Feedback, fromPercent, isNumber, SAVE_BTN, toPercent } from './ParamCommon';

interface Draft {
  mohPct: string;
  finPct: string;
  gaPct: string;
  insuranceRate: string;
  fxBasis: 'SELL' | 'BUY';
  marginMode: 'MARGIN_ON_PRICE' | 'MARKUP_ON_COST';
  defaultMarginPct: string;
}

const EMPTY: Draft = { mohPct: '0', finPct: '0', gaPct: '0', insuranceRate: '0.3', fxBasis: 'SELL', marginMode: 'MARGIN_ON_PRICE', defaultMarginPct: '' };

const toDraft = (s: EstimateSettingRow | null): Draft =>
  s
    ? {
        mohPct: toPercent(s.mohPct),
        finPct: toPercent(s.finPct),
        gaPct: toPercent(s.gaPct),
        insuranceRate: toPercent(s.insuranceRate),
        fxBasis: s.fxBasis,
        marginMode: s.marginMode,
        defaultMarginPct: toPercent(s.defaultMarginPct),
      }
    : EMPTY;

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <label className="block">
    <span className="mb-1 block text-[11px] font-medium text-slate-600">{label}</span>
    {children}
    {hint && <span className="mt-0.5 block text-[11px] text-slate-500">{hint}</span>}
  </label>
);

/** Engine-wide defaults of the CostSheet estimate (one active row). Percentages are edited as percentages. */
export const EstimateSettingsTab: React.FC<{ token: string | null }> = ({ token }) => {
  const table = useCostSheetTable<EstimateSettingRow | null>(token, 'estimate-settings', null);
  const [d, setD] = useState<Draft>(EMPTY);
  useEffect(() => setD(toDraft(table.data)), [table.data]);
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const margin = d.defaultMarginPct.trim();
  const valid =
    [d.mohPct, d.finPct, d.gaPct, d.insuranceRate].every((v) => isNumber(v) && Number(v) >= 0) &&
    (margin === '' || (isNumber(margin) && Number(margin) >= 0 && (d.marginMode === 'MARKUP_ON_COST' || Number(margin) < 100)));

  return (
    <div className="space-y-3">
      <Feedback error={table.error} notice={table.notice} />
      <div className="grid max-w-3xl grid-cols-1 items-start gap-x-4 gap-y-3 rounded-panel border border-slate-200 bg-white p-4 md:grid-cols-3">
        <Field label="Manufacturing overhead (%)" hint="On material cost">
          <input className={`${CONTROL} text-right`} inputMode="decimal" value={d.mohPct} onChange={(e) => set({ mohPct: e.target.value })} />
        </Field>
        <Field label="Finance cost (%)" hint="On material cost">
          <input className={`${CONTROL} text-right`} inputMode="decimal" value={d.finPct} onChange={(e) => set({ finPct: e.target.value })} />
        </Field>
        <Field label="G&A and marketing (%)" hint="On material cost">
          <input className={`${CONTROL} text-right`} inputMode="decimal" value={d.gaPct} onChange={(e) => set({ gaPct: e.target.value })} />
        </Field>
        <Field label="Insurance rate (%)" hint="On the selling value, when the incoterm charges it">
          <input className={`${CONTROL} text-right`} inputMode="decimal" value={d.insuranceRate} onChange={(e) => set({ insuranceRate: e.target.value })} />
        </Field>
        <Field label="Exchange rate basis">
          <select className={CONTROL} value={d.fxBasis} onChange={(e) => set({ fxBasis: e.target.value as Draft['fxBasis'] })}>
            <option value="SELL">Sell rate</option>
            <option value="BUY">Buy rate</option>
          </select>
        </Field>
        <Field label="Margin mode">
          <select className={CONTROL} value={d.marginMode} onChange={(e) => set({ marginMode: e.target.value as Draft['marginMode'] })}>
            <option value="MARGIN_ON_PRICE">Margin on price</option>
            <option value="MARKUP_ON_COST">Markup on cost</option>
          </select>
        </Field>
        <Field label="Default margin (%)" hint="Used when no pricing rule applies">
          <input className={`${CONTROL} text-right`} inputMode="decimal" value={d.defaultMarginPct} placeholder="None" onChange={(e) => set({ defaultMarginPct: e.target.value })} />
        </Field>
        <div className="flex items-end md:col-span-2">
          <button
            type="button"
            className={SAVE_BTN}
            disabled={table.saving !== null || !valid}
            onClick={() =>
              void table.save('settings', {
                mohPct: fromPercent(d.mohPct),
                finPct: fromPercent(d.finPct),
                gaPct: fromPercent(d.gaPct),
                insuranceRate: fromPercent(d.insuranceRate),
                fxBasis: d.fxBasis,
                marginMode: d.marginMode,
                defaultMarginPct: margin === '' ? null : fromPercent(margin),
              })
            }
          >
            Save settings
          </button>
        </div>
      </div>
    </div>
  );
};
