import React, { useState } from 'react';
import { COIL_TYPES, COIL_TYPE_LABEL, type PackingRule } from '../../../domain/packing/packingTypes';
import { Badge, dateOnly, Field, inputClass, str, TextInput, textOrNull } from './PackingFields';
import type { PackingMaster } from './packingMasterApi';

/**
 * R13-7A: the packing rules: which cable is packed how. The 45 rows of the building wire sheet are here; an authorised user
 * adds, replaces (the old row is closed, the new one takes its place) or closes a rule. Nothing is deleted.
 */

const blank = { packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', itemCode: '', drumCode: '', sizeLabel: '', family: '', construction: '', pieceLengthM: '', piecesPerPallet: '', note: '' };

function formOf(r: PackingRule): typeof blank {
  return {
    packingKind: r.packingKind,
    coilType: r.coilType ?? 'PLYWOOD_SPOOL',
    itemCode: r.item?.code ?? '',
    drumCode: r.drumCode ?? '',
    sizeLabel: r.sizeLabel ?? '',
    family: r.family ?? '',
    construction: r.sourceTable === null ? r.construction ?? '' : '',
    pieceLengthM: str(r.pieceLengthM),
    piecesPerPallet: str(r.piecesPerPallet),
    note: '',
  };
}

export const PackingRulesSection: React.FC<{
  master: PackingMaster;
  busy: boolean;
  onAdd: (body: Record<string, unknown>) => Promise<boolean>;
  onReplace: (id: string, body: Record<string, unknown>) => Promise<boolean>;
  onClose: (id: string) => Promise<boolean>;
}> = ({ master, busy, onAdd, onReplace, onClose }) => {
  const canEdit = master.access.canEdit;
  const [showClosed, setShowClosed] = useState(false);
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState<{ id: string | null; f: typeof blank } | null>(null);
  const isOpen = (r: PackingRule) => !r.validTo || Date.parse(r.validTo) > Date.now();
  const rules = master.rules.filter((r) => (showClosed || isOpen(r)) && (!filter || `${r.sizeLabel} ${r.item?.code ?? r.drumCode ?? ''} ${r.family ?? ''}`.toLowerCase().includes(filter.toLowerCase())));
  const set = (k: keyof typeof blank) => (v: string) => setForm((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));

  const submit = async () => {
    if (!form) return;
    const f = form.f;
    const body = {
      packingKind: f.packingKind,
      coilType: f.packingKind === 'COIL' ? f.coilType : null,
      itemCode: f.packingKind === 'COIL' ? textOrNull(f.itemCode) : null,
      drumCode: f.packingKind === 'DRUM' ? textOrNull(f.drumCode) : null,
      sizeLabel: textOrNull(f.sizeLabel),
      family: textOrNull(f.family),
      construction: textOrNull(f.construction),
      pieceLengthM: textOrNull(f.pieceLengthM),
      piecesPerPallet: textOrNull(f.piecesPerPallet),
      note: textOrNull(f.note),
    };
    const ok = form.id ? await onReplace(form.id, body) : await onAdd(body);
    if (ok) setForm(null);
  };

  return (
    <section className="space-y-2 border border-[#ccdcec] bg-white p-3" data-testid="packing-rules" aria-label="Packing rules">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-bold text-[#0050a2]">Packing rules ({master.rules.filter(isOpen).length} open)</h3>
        <div className="flex flex-wrap items-center gap-3">
          <input className={`${inputClass} w-44`} aria-label="Filter the packing rules" placeholder="Filter by size or code" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <label className="flex items-center gap-1 text-[12px]"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed rules</label>
          {canEdit && !form && <button type="button" className="eq-btn2" onClick={() => setForm({ id: null, f: blank })} data-testid="packing-rule-add">Add rule</button>}
        </div>
      </div>
      <div className="max-h-[28rem] overflow-auto">
        <table className="eq-table w-full text-[12px]" data-testid="packing-rules-table">
          <thead>
            <tr><th className="text-left">Sheet table</th><th className="text-left">Size</th><th className="text-left">Construction</th><th className="text-left">Packing</th><th className="text-left">Type</th><th className="text-right">Piece length (m)</th><th className="text-right">Per pallet</th><th className="text-left">Valid</th>{canEdit && <th className="text-left">Actions</th>}</tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id} data-testid="packing-rule-row" className={isOpen(r) ? '' : 'text-slate-400'}>
                <td>{r.sourceTable ?? 'added'}</td>
                <td>{r.sizeLabel ?? r.family ?? 'range'}</td>
                <td>{r.construction ?? '-'}</td>
                <td className="font-semibold">{r.packingKind === 'DRUM' ? `Drum ${r.drumCode}` : r.item?.code}</td>
                <td>{r.coilType ? COIL_TYPE_LABEL[r.coilType] : 'Drum'}</td>
                <td className="text-right">{r.pieceLengthM ?? '-'}</td>
                <td className="text-right">{r.piecesPerPallet ?? '-'}</td>
                <td>{isOpen(r) ? <Badge tone="ok">Open</Badge> : <Badge tone="off">Closed {dateOnly(r.validTo)}</Badge>}</td>
                {canEdit && (
                  <td className="space-x-1">
                    {isOpen(r) && (
                      <>
                        <button type="button" className="eq-btn2" disabled={busy} onClick={() => setForm({ id: r.id, f: formOf(r) })} aria-label={`Change rule ${r.sizeLabel ?? ''} ${r.item?.code ?? r.drumCode ?? ''}`}>Change</button>
                        <button type="button" className="eq-btn2" disabled={busy} onClick={() => void onClose(r.id)} aria-label={`Close rule ${r.sizeLabel ?? ''} ${r.item?.code ?? r.drumCode ?? ''}`}>Close</button>
                      </>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form && canEdit && (
        <div className="grid grid-cols-1 gap-2 border-t border-[#e2ebf5] pt-2 md:grid-cols-3" data-testid="packing-rule-form">
          <Field label="Packing type">
            <select className={inputClass} aria-label="Packing type" value={form.f.packingKind} onChange={(e) => set('packingKind')(e.target.value)}>
              <option value="COIL">Coil or spool</option>
              <option value="DRUM">Drum</option>
            </select>
          </Field>
          {form.f.packingKind === 'COIL' ? (
            <>
              <Field label="Coil type">
                <select className={inputClass} aria-label="Coil type" value={form.f.coilType} onChange={(e) => set('coilType')(e.target.value)}>
                  {COIL_TYPES.map((t) => <option key={t} value={t}>{COIL_TYPE_LABEL[t]}</option>)}
                </select>
              </Field>
              <Field label="Spool or coil">
                <select className={inputClass} aria-label="Spool or coil" value={form.f.itemCode} onChange={(e) => set('itemCode')(e.target.value)}>
                  <option value="">Choose...</option>
                  {master.items.filter((i) => i.itemType === form.f.coilType).map((i) => <option key={i.code} value={i.code}>{i.label}</option>)}
                </select>
              </Field>
            </>
          ) : (
            <Field label="Drum">
              <select className={inputClass} aria-label="Drum" value={form.f.drumCode} onChange={(e) => set('drumCode')(e.target.value)}>
                <option value="">Choose...</option>
                {master.drums.map((d) => <option key={d.drumCode} value={d.drumCode}>{d.drumCode}{d.drumType ? ` (${d.drumType})` : ''}</option>)}
              </select>
            </Field>
          )}
          <TextInput label="Size (cores x conductor size)" value={form.f.sizeLabel} onChange={set('sizeLabel')} hint="For example 1x2.5" />
          <TextInput label="Family" value={form.f.family} onChange={set('family')} />
          <TextInput label="Construction" value={form.f.construction} onChange={set('construction')} hint="For example CU/PVC/PVC" />
          <TextInput label="Piece length (m)" value={form.f.pieceLengthM} onChange={set('pieceLengthM')} inputMode="decimal" />
          <TextInput label="Pieces per pallet" value={form.f.piecesPerPallet} onChange={set('piecesPerPallet')} inputMode="numeric" />
          <TextInput label="Note" value={form.f.note} onChange={set('note')} />
          <div className="flex gap-2 md:col-span-3">
            <button type="button" className="eq-btn2 font-semibold" disabled={busy} onClick={() => void submit()} data-testid="packing-rule-save">{form.id ? 'Save the changed rule' : 'Save rule'}</button>
            <button type="button" className="eq-btn2" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
};
