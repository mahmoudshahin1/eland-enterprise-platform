import React, { useState } from 'react';
import { COIL_TYPES, COIL_TYPE_LABEL } from '../../../domain/packing/packingTypes';
import { Field, inputClass, str, TextInput, textOrNull } from './PackingFields';
import type { PackingMaster } from './packingMasterApi';

/** R13-7A: spools, coils and air coils. An air coil has our own id ("AIR-230x40"), never an invented factory code. Empty weights stay empty until entered. */
export const PackingItemsSection: React.FC<{
  master: PackingMaster;
  busy: boolean;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
  onRetire: (code: string) => Promise<boolean>;
}> = ({ master, busy, onSave, onRetire }) => {
  const canEdit = master.access.canEdit;
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ code: '', itemType: 'PLYWOOD_SPOOL', outerDiameterMm: '', barrelMm: '', heightMm: '', emptyWeightKg: '' });
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const open = master.items.filter((i) => !i.validTo || Date.parse(i.validTo) > Date.now());

  const saveWeight = (i: PackingMaster['items'][number]) =>
    onSave({ code: i.code, itemType: i.itemType, label: i.label, outerDiameterMm: i.outerDiameterMm, barrelMm: i.barrelMm, heightMm: i.heightMm, emptyWeightKg: textOrNull(weights[i.code] ?? str(i.emptyWeightKg)) });

  const add = async () => {
    const ok = await onSave({
      code: f.code,
      itemType: f.itemType,
      outerDiameterMm: f.outerDiameterMm,
      barrelMm: textOrNull(f.barrelMm),
      heightMm: f.heightMm,
      emptyWeightKg: textOrNull(f.emptyWeightKg),
    });
    if (ok) {
      setAdding(false);
      setF({ code: '', itemType: 'PLYWOOD_SPOOL', outerDiameterMm: '', barrelMm: '', heightMm: '', emptyWeightKg: '' });
    }
  };

  return (
    <section className="space-y-2 border border-[#ccdcec] bg-white p-3" data-testid="packing-items" aria-label="Spools and coils">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-bold text-[#0050a2]">Spools and coils ({open.length})</h3>
        {canEdit && !adding && (
          <button type="button" className="eq-btn2" onClick={() => setAdding(true)} data-testid="packing-item-add">
            Add spool or coil
          </button>
        )}
      </div>
      <p className="text-[11px] text-slate-500">Spool sizes are outer diameter x barrel x height (mm); air coils are outer diameter x height. Empty weights are not in the sheet: enter them when known.</p>
      <div className="overflow-x-auto">
        <table className="eq-table w-full text-[12px]">
          <thead>
            <tr><th className="text-left">Code</th><th className="text-left">Type</th><th className="text-left">Size (mm)</th><th className="text-left">Empty weight (kg)</th>{canEdit && <th className="text-left">Actions</th>}</tr>
          </thead>
          <tbody>
            {open.map((i) => (
              <tr key={i.code} data-testid="packing-item-row">
                <td className="font-semibold">{i.code}</td>
                <td>{COIL_TYPE_LABEL[i.itemType]}</td>
                <td>{i.barrelMm ? `${i.outerDiameterMm} x ${i.barrelMm} x ${i.heightMm}` : `${i.outerDiameterMm} x ${i.heightMm}`}</td>
                <td>
                  {canEdit ? (
                    <input className={`${inputClass} w-24`} aria-label={`Empty weight of ${i.code}`} inputMode="decimal" value={weights[i.code] ?? str(i.emptyWeightKg)} disabled={busy} onChange={(e) => setWeights((w) => ({ ...w, [i.code]: e.target.value }))} placeholder="not set" />
                  ) : (
                    i.emptyWeightKg ?? 'not set'
                  )}
                </td>
                {canEdit && (
                  <td className="space-x-1">
                    <button type="button" className="eq-btn2" disabled={busy} onClick={() => void saveWeight(i)} aria-label={`Save weight of ${i.code}`}>Save weight</button>
                    <button type="button" className="eq-btn2" disabled={busy} onClick={() => void onRetire(i.code)} aria-label={`Retire ${i.code}`}>Retire</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && canEdit && (
        <div className="grid grid-cols-1 gap-2 border-t border-[#e2ebf5] pt-2 md:grid-cols-3" data-testid="packing-item-form">
          <TextInput label="Code" value={f.code} onChange={set('code')} hint="Factory code, or AIR-<diameter>x<height> for an air coil" />
          <Field label="Type">
            <select className={inputClass} aria-label="Type" value={f.itemType} onChange={(e) => set('itemType')(e.target.value)}>
              {COIL_TYPES.map((t) => <option key={t} value={t}>{COIL_TYPE_LABEL[t]}</option>)}
            </select>
          </Field>
          <TextInput label="Outer diameter (mm)" value={f.outerDiameterMm} onChange={set('outerDiameterMm')} inputMode="decimal" />
          <TextInput label="Barrel (mm)" value={f.barrelMm} onChange={set('barrelMm')} inputMode="decimal" hint="Spools only" />
          <TextInput label="Height (mm)" value={f.heightMm} onChange={set('heightMm')} inputMode="decimal" />
          <TextInput label="Empty weight (kg)" value={f.emptyWeightKg} onChange={set('emptyWeightKg')} inputMode="decimal" hint="Leave empty if not known" />
          <div className="flex gap-2 md:col-span-3">
            <button type="button" className="eq-btn2 font-semibold" disabled={busy} onClick={() => void add()} data-testid="packing-item-save">Save spool or coil</button>
            <button type="button" className="eq-btn2" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
};
