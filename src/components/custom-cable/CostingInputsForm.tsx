import React, { useEffect, useState } from 'react';
import type { CustomCableDetailDto } from '../../services/customCableRequestApiService';
import type { CostingRunOverrides } from '../../services/commercialInquiryApiService';
import { BTN_PRIMARY } from './customCableButtonStyles';

type Inputs = NonNullable<CustomCableDetailDto['costingInputs']>;

const field = 'h-9 w-full rounded-field border border-slate-300 bg-white px-2 text-[13px] tabular-nums disabled:bg-slate-50';
const label = 'mb-1 block text-[11px] font-medium text-slate-600';

/** Currency, LME copper / aluminium (USD per MT) and costing date of one run, prefilled from the inquiry. */
export const CostingInputsForm: React.FC<{
  inputs: Inputs;
  busy: boolean;
  /** Read-only when the request is no longer in the Costing user's hands. */
  disabled: boolean;
  recalculate: boolean;
  onCalculate: (overrides: CostingRunOverrides) => void;
}> = ({ inputs, busy, disabled, recalculate, onCalculate }) => {
  const [currency, setCurrency] = useState(inputs.currency);
  const [copper, setCopper] = useState(inputs.copperUsdPerMt != null ? String(inputs.copperUsdPerMt) : '');
  const [aluminium, setAluminium] = useState(inputs.aluminiumUsdPerMt != null ? String(inputs.aluminiumUsdPerMt) : '');
  const [date, setDate] = useState(inputs.costingDate);

  useEffect(() => {
    setCurrency(inputs.currency);
    setCopper(inputs.copperUsdPerMt != null ? String(inputs.copperUsdPerMt) : '');
    setAluminium(inputs.aluminiumUsdPerMt != null ? String(inputs.aluminiumUsdPerMt) : '');
    setDate(inputs.costingDate);
  }, [inputs]);

  const invalid = (value: string) => value.trim() !== '' && !(Number(value) > 0);
  const hasError = invalid(copper) || invalid(aluminium) || !date;

  const submit = () => {
    const overrides: CostingRunOverrides = { currency, costingDate: date };
    if (copper.trim()) overrides.copperUsdPerMt = Number(copper);
    if (aluminium.trim()) overrides.aluminiumUsdPerMt = Number(aluminium);
    onCalculate(overrides);
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
        <label>
          <span className={label}>Quote currency</span>
          <select className={field} value={currency} disabled={disabled || busy} onChange={(e) => setCurrency(e.target.value)}>
            {inputs.currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={label}>Costing date</span>
          <input type="date" className={field} value={date} disabled={disabled || busy} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          <span className={label}>LME copper (USD/MT)</span>
          <input
            inputMode="decimal"
            className={field}
            value={copper}
            placeholder="Market default"
            disabled={disabled || busy}
            aria-invalid={invalid(copper)}
            onChange={(e) => setCopper(e.target.value)}
          />
        </label>
        <label>
          <span className={label}>LME aluminium (USD/MT)</span>
          <input
            inputMode="decimal"
            className={field}
            value={aluminium}
            placeholder="Market default"
            disabled={disabled || busy}
            aria-invalid={invalid(aluminium)}
            onChange={(e) => setAluminium(e.target.value)}
          />
        </label>
      </div>
      {!disabled && (
        <button type="button" className={`${BTN_PRIMARY} h-9 px-4`} disabled={busy || hasError} onClick={submit}>
          {busy ? 'Calculating...' : recalculate ? 'Recalculate' : 'Calculate'}
        </button>
      )}
    </div>
  );
};
