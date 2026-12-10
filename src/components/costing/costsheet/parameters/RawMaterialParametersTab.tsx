import React, { useState } from 'react';
import type { RawMaterialParameterRow } from '../../../../services/costSheetParametersApiService';
import { useCostSheetTable } from './useCostSheetTable';
import { Cell, CONTROL, CurrencySelect, Feedback, fromPercent, isNumber, SAVE_BTN, TableFrame, Th, toPercent } from './ParamCommon';

interface Draft {
  rawMaterialCode: string;
  addon: string;
  addonCurrency: string;
  clearance: string;
  clearancePct: string;
  factor: string;
}

const EMPTY: Draft = { rawMaterialCode: '', addon: '0', addonCurrency: '', clearance: '0', clearancePct: '0', factor: '1' };

const toDraft = (r: RawMaterialParameterRow): Draft => ({
  rawMaterialCode: r.rawMaterialCode,
  addon: String(r.addon),
  addonCurrency: r.addonCurrency ?? '',
  clearance: String(r.clearance),
  clearancePct: toPercent(r.clearancePct),
  factor: String(r.factor),
});

const valid = (d: Draft) => d.rawMaterialCode.trim() !== '' && isNumber(d.addon) && isNumber(d.clearance) && isNumber(d.clearancePct) && isNumber(d.factor) && Number(d.factor) > 0;

const body = (d: Draft) => ({
  rawMaterialCode: d.rawMaterialCode.trim(),
  addon: Number(d.addon),
  addonCurrency: d.addonCurrency || null,
  clearance: Number(d.clearance),
  clearancePct: fromPercent(d.clearancePct),
  factor: Number(d.factor),
});

const Row: React.FC<{
  initial: Draft;
  description?: string;
  currencies: readonly string[];
  saving: boolean;
  isNew?: boolean;
  onSave: (draft: Draft) => Promise<boolean>;
}> = ({ initial, description, currencies, saving, isNew, onSave }) => {
  const [d, setD] = useState(initial);
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const dirty = isNew || JSON.stringify(d) !== JSON.stringify(initial);
  return (
    <tr className="border-t border-slate-100">
      <Cell className="min-w-[200px]">
        {isNew ? (
          <input aria-label="Raw material code" className={CONTROL} placeholder="Raw material code" value={d.rawMaterialCode} onChange={(e) => set({ rawMaterialCode: e.target.value })} />
        ) : (
          <>
            <span className="font-mono text-xs">{d.rawMaterialCode}</span>
            <span className="block max-w-[260px] truncate text-[11px] text-slate-500">{description}</span>
          </>
        )}
      </Cell>
      <Cell>
        <input aria-label="Add-on per tonne" inputMode="decimal" className={`${CONTROL} text-right`} value={d.addon} onChange={(e) => set({ addon: e.target.value })} />
      </Cell>
      <Cell>
        <CurrencySelect label="Add-on currency" value={d.addonCurrency} currencies={currencies} allowEmpty onChange={(v) => set({ addonCurrency: v })} />
      </Cell>
      <Cell>
        <input aria-label="Clearance per tonne" inputMode="decimal" className={`${CONTROL} text-right`} value={d.clearance} onChange={(e) => set({ clearance: e.target.value })} />
      </Cell>
      <Cell>
        <input aria-label="Clearance percent" inputMode="decimal" className={`${CONTROL} text-right`} value={d.clearancePct} onChange={(e) => set({ clearancePct: e.target.value })} />
      </Cell>
      <Cell>
        <input aria-label="Factor" inputMode="decimal" className={`${CONTROL} text-right`} value={d.factor} onChange={(e) => set({ factor: e.target.value })} />
      </Cell>
      <Cell className="text-right">
        <button
          type="button"
          className={SAVE_BTN}
          disabled={saving || !dirty || !valid(d)}
          onClick={async () => {
            if ((await onSave(d)) && isNew) setD(EMPTY);
          }}
        >
          {isNew ? 'Add' : 'Save'}
        </button>
      </Cell>
    </tr>
  );
};

/** Per raw-material premium add-on, clearance and factor used by the CostSheet estimate. */
export const RawMaterialParametersTab: React.FC<{ token: string | null; currencies: readonly string[] }> = ({ token, currencies }) => {
  const table = useCostSheetTable<RawMaterialParameterRow[]>(token, 'raw-material-parameters', []);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        Add-on and clearance are per tonne of material. Clearance % is a percentage of the material price; factor is a multiplier (1.05 = +5 %). A material without a row uses add-on 0, clearance 0 and factor 1.
      </p>
      <Feedback error={table.error} notice={table.notice} />
      <TableFrame>
        <thead className="bg-slate-50">
          <tr>
            <Th>Raw material</Th>
            <Th right>Add-on / tonne</Th>
            <Th>Add-on currency</Th>
            <Th right>Clearance / tonne</Th>
            <Th right>Clearance %</Th>
            <Th right>Factor</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          <Row
            key="new"
            isNew
            initial={EMPTY}
            currencies={currencies}
            saving={table.saving === 'new'}
            onSave={(d) => table.save('new', body(d))}
          />
          {table.data.map((r) => (
            <Row
              key={`${r.id}:${r.addon}:${r.clearance}:${r.clearancePct}:${r.factor}:${r.addonCurrency}`}
              initial={toDraft(r)}
              description={r.description}
              currencies={currencies}
              saving={table.saving === r.id}
              onSave={(d) => table.save(r.id, body(d))}
            />
          ))}
        </tbody>
      </TableFrame>
      {!table.loading && table.data.length === 0 && <p className="text-xs text-slate-500">No raw-material cost parameters are configured yet.</p>}
    </div>
  );
};
