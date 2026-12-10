import React, { useState } from 'react';
import type { DrumPriceRow, IncotermInsuranceRow, VolumeTierRow } from '../../../../services/costSheetParametersApiService';
import { useCostSheetTable } from './useCostSheetTable';
import { Cell, CONTROL, CurrencySelect, Feedback, fromPercent, isNumber, SAVE_BTN, TableFrame, Th, toPercent } from './ParamCommon';

/* ---------------------------------------------------------------- Volume tiers */

const TierRow: React.FC<{ row: VolumeTierRow | null; saving: boolean; onSave: (body: Record<string, unknown>) => Promise<boolean> }> = ({ row, saving, onSave }) => {
  const [min, setMin] = useState(row ? String(row.minMeters) : '');
  const [adj, setAdj] = useState(row ? toPercent(row.adjFraction) : '');
  const [active, setActive] = useState(row?.active ?? true);
  const valid = isNumber(min) && Number(min) >= 0 && isNumber(adj);
  const dirty = !row || String(row.minMeters) !== min || toPercent(row.adjFraction) !== adj || row.active !== active;
  return (
    <tr className="border-t border-slate-100">
      <Cell>
        <input aria-label="Minimum order meters" inputMode="decimal" className={`${CONTROL} text-right`} value={min} onChange={(e) => setMin(e.target.value)} />
      </Cell>
      <Cell>
        <input aria-label="Add-on adjustment percent" inputMode="decimal" className={`${CONTROL} text-right`} value={adj} onChange={(e) => setAdj(e.target.value)} />
      </Cell>
      <Cell>
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>
      </Cell>
      <Cell className="text-right">
        <button
          type="button"
          className={SAVE_BTN}
          disabled={saving || !valid || !dirty}
          onClick={async () => {
            const ok = await onSave({ id: row?.id, minMeters: Number(min), adjFraction: fromPercent(adj), active });
            if (ok && !row) {
              setMin('');
              setAdj('');
            }
          }}
        >
          {row ? 'Save' : 'Add'}
        </button>
      </Cell>
    </tr>
  );
};

export const VolumeTiersTab: React.FC<{ token: string | null }> = ({ token }) => {
  const table = useCostSheetTable<VolumeTierRow[]>(token, 'volume-tiers', []);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        The material add-on is scaled by the adjustment of the tier with the largest minimum order length that does not exceed the order (-2 = 2 % discount).
      </p>
      <Feedback error={table.error} notice={table.notice} />
      <TableFrame>
        <thead className="bg-slate-50">
          <tr>
            <Th right>Minimum order (m)</Th>
            <Th right>Add-on adjustment (%)</Th>
            <Th>Status</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          <TierRow key="new" row={null} saving={table.saving === 'new'} onSave={(b) => table.save('new', b)} />
          {table.data.map((r) => (
            <TierRow key={`${r.id}:${r.minMeters}:${r.adjFraction}:${r.active}`} row={r} saving={table.saving === r.id} onSave={(b) => table.save(r.id, b)} />
          ))}
        </tbody>
      </TableFrame>
    </div>
  );
};

/* ---------------------------------------------------------------- Drum prices */

const DrumRow: React.FC<{ row: DrumPriceRow; currencies: readonly string[]; saving: boolean; onSave: (body: Record<string, unknown>) => Promise<boolean> }> = ({ row, currencies, saving, onSave }) => {
  const [price, setPrice] = useState(row.unitPrice != null ? String(row.unitPrice) : '');
  const [currency, setCurrency] = useState(row.priceCurrency ?? '');
  const valid = price.trim() === '' || (isNumber(price) && Number(price) >= 0);
  const dirty = price !== (row.unitPrice != null ? String(row.unitPrice) : '') || currency !== (row.priceCurrency ?? '');
  return (
    <tr className="border-t border-slate-100">
      <Cell>
        <span className="font-mono text-xs">{row.drumCode}</span>
      </Cell>
      <Cell>
        <span className="block max-w-[320px] truncate text-xs text-slate-600">{row.description}</span>
      </Cell>
      <Cell>
        <input aria-label={`Price of drum ${row.drumCode}`} inputMode="decimal" className={`${CONTROL} text-right`} value={price} placeholder="Not priced" onChange={(e) => setPrice(e.target.value)} />
      </Cell>
      <Cell>
        <CurrencySelect label={`Currency of drum ${row.drumCode}`} value={currency} currencies={currencies} allowEmpty onChange={setCurrency} />
      </Cell>
      <Cell className="text-right">
        <button
          type="button"
          className={SAVE_BTN}
          disabled={saving || !valid || !dirty || (price.trim() !== '' && !currency)}
          title={price.trim() !== '' && !currency ? 'Choose the price currency' : ''}
          onClick={() => void onSave({ drumCode: row.drumCode, unitPrice: price.trim() === '' ? null : Number(price), priceCurrency: price.trim() === '' ? null : currency })}
        >
          Save
        </button>
      </Cell>
    </tr>
  );
};

export const DrumPricesTab: React.FC<{ token: string | null; currencies: readonly string[] }> = ({ token, currencies }) => {
  const table = useCostSheetTable<DrumPriceRow[]>(token, 'drum-prices', []);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">Price of one empty drum. A drum without a price is costed at 0 and flagged as a warning on the costing gates.</p>
      <Feedback error={table.error} notice={table.notice} />
      <TableFrame>
        <thead className="bg-slate-50">
          <tr>
            <Th>Drum</Th>
            <Th>Description</Th>
            <Th right>Price per drum</Th>
            <Th>Currency</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {table.data.map((r) => (
            <DrumRow key={`${r.drumCode}:${r.unitPrice}:${r.priceCurrency}`} row={r} currencies={currencies} saving={table.saving === r.drumCode} onSave={(b) => table.save(r.drumCode, b)} />
          ))}
        </tbody>
      </TableFrame>
      {!table.loading && table.data.length === 0 && <p className="text-xs text-slate-500">No active drums.</p>}
    </div>
  );
};

/* ---------------------------------------------------------------- Incoterm insurance */

const encode = (value: boolean | null) => (value === null ? 'UNKNOWN' : value ? 'CHARGED' : 'NOT_CHARGED');

const IncotermRow: React.FC<{ row: IncotermInsuranceRow; saving: boolean; onSave: (body: Record<string, unknown>) => Promise<boolean> }> = ({ row, saving, onSave }) => {
  const [value, setValue] = useState(encode(row.insuranceCharged));
  return (
    <tr className="border-t border-slate-100">
      <Cell>
        <span className="font-mono text-xs">{row.code}</span>
      </Cell>
      <Cell>{row.name}</Cell>
      <Cell>
        <select aria-label={`Insurance for ${row.code}`} className={CONTROL} value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="CHARGED">Insurance charged</option>
          <option value="NOT_CHARGED">Not charged</option>
          <option value="UNKNOWN">Not set (treated as charged)</option>
        </select>
      </Cell>
      <Cell className="text-right">
        <button
          type="button"
          className={SAVE_BTN}
          disabled={saving || value === encode(row.insuranceCharged) || value === 'UNKNOWN'}
          title={value === 'UNKNOWN' ? 'Choose charged or not charged' : ''}
          onClick={() => void onSave({ code: row.code, insuranceCharged: value === 'CHARGED' })}
        >
          Save
        </button>
      </Cell>
    </tr>
  );
};

export const IncotermInsuranceTab: React.FC<{ token: string | null }> = ({ token }) => {
  const table = useCostSheetTable<IncotermInsuranceRow[]>(token, 'incoterm-insurance', []);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">Whether insurance is added to the selling value for each incoterm. The rate itself is in Estimate settings.</p>
      <Feedback error={table.error} notice={table.notice} />
      <TableFrame>
        <thead className="bg-slate-50">
          <tr>
            <Th>Incoterm</Th>
            <Th>Name</Th>
            <Th>Insurance</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {table.data.map((r) => (
            <IncotermRow key={`${r.code}:${r.insuranceCharged}`} row={r} saving={table.saving === r.code} onSave={(b) => table.save(r.code, b)} />
          ))}
        </tbody>
      </TableFrame>
    </div>
  );
};
