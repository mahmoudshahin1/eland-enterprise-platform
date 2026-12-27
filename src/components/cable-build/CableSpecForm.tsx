import React from 'react';
import { CABLE_PARAM_FIELDS, type CableParamKey, type CableParams } from '../../domain/cableLibrary/cableParameters';

export type CableSpecDraft = Partial<Record<CableParamKey, string>>;

/** Text values for the inputs from stored parameters. */
export function specDraftFrom(params: CableParams | null | undefined): CableSpecDraft {
  const out: CableSpecDraft = {};
  for (const f of CABLE_PARAM_FIELDS) {
    const v = params?.[f.key];
    if (v !== undefined && v !== null && v !== '') out[f.key] = String(v);
  }
  return out;
}

/** The draft as parameters (empty values left out); the server cleans them again. */
export function paramsFromDraft(draft: CableSpecDraft): CableParams {
  const out: Record<string, string | number> = {};
  for (const f of CABLE_PARAM_FIELDS) {
    const raw = (draft[f.key] ?? '').trim();
    if (!raw) continue;
    if (f.kind === 'number') {
      const n = Number(raw.replace(',', '.'));
      if (Number.isFinite(n) && n > 0) out[f.key] = n;
    } else out[f.key] = f.key === 'conductor' ? raw.toUpperCase() : raw;
  }
  return out as CableParams;
}

const HINT: Partial<Record<CableParamKey, string>> = { conductor: 'CU or AL', voltage: '0.6/1', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC' };

export interface CableSpecFormProps {
  draft: CableSpecDraft;
  onChange: (next: CableSpecDraft) => void;
  /** Shows the tolerance input when given. */
  tolerance?: string;
  onToleranceChange?: (value: string) => void;
  disabled?: boolean;
  /** Two fields a row, as in the cable window. */
  wide?: boolean;
}

/** The cable's specs, one input per parameter, plus the length tolerance. */
export const CableSpecForm: React.FC<CableSpecFormProps> = ({ draft, onChange, tolerance, onToleranceChange, disabled, wide }) => (
  <div className={wide ? 'grid gap-x-4 gap-y-3 sm:grid-cols-2' : 'grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4 lg:grid-cols-7'} data-testid="cable-spec-form">
    {CABLE_PARAM_FIELDS.map((f) => (
      <label key={f.key} className={wide ? 'eq-label' : 'block'}>
        <span className={wide ? undefined : 'block text-[12px] text-slate-500'}>
          {f.label}
          {f.unit ? ` (${f.unit})` : ''}
        </span>
        <input
          type={f.kind === 'number' ? 'number' : 'text'}
          min={f.kind === 'number' ? 0 : undefined}
          step="any"
          className={wide ? 'eq-input w-full' : 'w-full border border-line px-2 py-1 focus:border-brand-500 focus:outline-none'}
          value={draft[f.key] ?? ''}
          placeholder={HINT[f.key]}
          aria-label={f.label}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, [f.key]: e.target.value })}
        />
      </label>
    ))}
    {onToleranceChange && (
      <label className={wide ? 'eq-label' : 'block'}>
        <span className={wide ? undefined : 'block text-[12px] text-slate-500'}>Tolerance (%)</span>
        <input
          type="number"
          min={0}
          max={100}
          step="any"
          className={wide ? 'eq-input w-full' : 'w-full border border-line px-2 py-1 focus:border-brand-500 focus:outline-none'}
          value={tolerance ?? ''}
          aria-label="Tolerance"
          disabled={disabled}
          onChange={(e) => onToleranceChange(e.target.value)}
        />
      </label>
    )}
  </div>
);
