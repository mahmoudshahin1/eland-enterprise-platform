/** Under a reviewed cable: what the file says, to correct; and, when it differs from the master, both beside each other with the choice. */
import React from 'react';
import type { ReviewCable } from '../../../services/cableLibraryApiService';
import { Badge } from '../../ui/Badge';
import { isEditable, sumKg, type CableDraft } from './cableUploadModel';

const Difference: React.FC<{ d: NonNullable<ReviewCable['difference']>; now: string }> = ({ d, now }) => (
  <table className="eq-table max-w-2xl bg-white text-[12px]" data-testid="cable-review-difference">
    <thead><tr><th>What differs</th><th className="eq-num">{now}</th><th className="eq-num">In the file</th></tr></thead>
    <tbody>
      {d.changed.map((l) => <tr key={`c${l.code}${l.uom}`}><td>{l.code}</td><td className="eq-num">{l.from} {l.uom}</td><td className="eq-num font-semibold">{l.to} {l.uom}</td></tr>)}
      {d.added.map((l) => <tr key={`a${l.code}${l.uom}`}><td>{l.code}</td><td className="eq-num">—</td><td className="eq-num font-semibold">{l.quantity} {l.uom}</td></tr>)}
      {d.removed.map((l) => <tr key={`r${l.code}${l.uom}`}><td>{l.code}</td><td className="eq-num">{l.quantity} {l.uom}</td><td className="eq-num font-semibold">Not in the file</td></tr>)}
      {d.weight && <tr><td>Weight</td><td className="eq-num">{d.weight.from} kg/km</td><td className="eq-num font-semibold">{d.weight.to} kg/km</td></tr>}
      {d.diameter && <tr><td>Diameter</td><td className="eq-num">{d.diameter.from} mm</td><td className="eq-num font-semibold">{d.diameter.to} mm</td></tr>}
    </tbody>
  </table>
);

const FIELD = 'eq-input h-8 py-0 text-[12px]';

export const CableReviewBom: React.FC<{ d: CableDraft; onChange: (next: CableDraft) => void }> = ({ d, onChange }) => {
  const { cable } = d;
  const editable = isEditable(d);
  // The cable is not in the master yet and only its line uses it: the file is compared with the line's own design.
  const own = Boolean(cable.ownOfLine);
  const setLine = (i: number, patch: Partial<CableDraft['lines'][number]>) => onChange({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  return (
    <div className="space-y-3 bg-brand-surface p-3 text-[12px]" data-testid={`cable-review-open-${cable.materialNumber}`}>
      {cable.reasons.length > 0 && (
        <div className="border-l-4 border-warning-500 bg-warning-50 px-3 py-2">
          <ul className="m-0 list-disc pl-5">{cable.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          {cable.state === 'CHECK' && (
            <label className="mt-2 inline-flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={d.checked} onChange={(e) => onChange({ ...d, checked: e.target.checked })} aria-label={`${cable.materialNumber} is checked`} /> I checked this cable; the figures below are right
            </label>
          )}
        </div>
      )}
      {cable.note && <p className="text-slate-600">{cable.note}</p>}
      {cable.difference && (
        <div className="space-y-2">
          <Difference d={cable.difference} now={own ? 'On the line' : 'In master'} />
          <div className="flex flex-wrap gap-4 font-semibold" role="radiogroup" aria-label={`BOM of ${cable.materialNumber}`}>
            <label className="inline-flex items-center gap-2"><input type="radio" name={`bom-${cable.materialNumber}`} checked={d.useBom === 'MASTER'} onChange={() => onChange({ ...d, useBom: 'MASTER' })} aria-label={`${own ? "Keep the line's" : "Use the master's"} BOM for ${cable.materialNumber}`} /> {own ? <>Keep the line&apos;s</> : <>Use the master&apos;s</>}</label>
            <label className="inline-flex items-center gap-2"><input type="radio" name={`bom-${cable.materialNumber}`} checked={d.useBom === 'FILE'} onChange={() => onChange({ ...d, useBom: 'FILE' })} aria-label={`Use the file's BOM for ${cable.materialNumber}`} /> Use the file&apos;s</label>
          </div>
          {d.useBom === 'FILE' && !own && <p className="text-slate-600">This quotation uses the file&apos;s. The Cable Master changes only when a manager or Section Head adds it.</p>}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {cable.state !== 'IN_MASTER' && !cable.difference && (
          <label className="eq-label min-w-[280px] flex-1">Description<input className={FIELD} value={d.description} disabled={!editable} onChange={(e) => onChange({ ...d, description: e.target.value })} aria-label={`Description of ${cable.materialNumber}`} /></label>
        )}
        <label className="eq-label">Weight (kg/km)<input className={`${FIELD} w-28 text-right`} inputMode="decimal" value={d.weight} disabled={!editable} onChange={(e) => onChange({ ...d, weight: e.target.value })} aria-label={`Weight of ${cable.materialNumber}`} /></label>
        <label className="eq-label">Diameter (mm)<input className={`${FIELD} w-24 text-right`} inputMode="decimal" value={d.diameter} disabled={!editable} onChange={(e) => onChange({ ...d, diameter: e.target.value })} aria-label={`Diameter of ${cable.materialNumber}`} /></label>
        <span className="pb-2 text-slate-600">The kg materials add up to {sumKg(d)} kg/km.</span>
      </div>
      <table className="eq-table bg-white text-[12px]">
        <thead><tr><th>Material</th><th>Description</th><th className="eq-num">Quantity per km</th><th>Unit</th>{editable && <th><span className="sr-only">Remove</span></th>}</tr></thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i}>
              <td>
                <span className="inline-flex items-center gap-2">
                  {editable ? <input className={`${FIELD} w-28`} value={l.code} onChange={(e) => setLine(i, { code: e.target.value })} aria-label={`Material ${i + 1} of ${cable.materialNumber}`} /> : <span className="font-semibold">{l.code}</span>}
                  {l.isNew && <Badge tone="info">New material</Badge>}
                </span>
              </td>
              <td>{l.description ?? '—'}</td>
              <td className="eq-num">{editable ? <input className={`${FIELD} w-24 text-right`} inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} aria-label={`Quantity ${i + 1} of ${cable.materialNumber}`} /> : l.quantity}</td>
              <td>{editable ? <select className={FIELD} value={l.uom} onChange={(e) => setLine(i, { uom: e.target.value })} aria-label={`Unit ${i + 1} of ${cable.materialNumber}`}>{['kg', 'm2', 'pcs'].map((u) => <option key={u}>{u}</option>)}</select> : l.uom}</td>
              {editable && <td><button type="button" className="text-brand-500 underline" onClick={() => onChange({ ...d, lines: d.lines.filter((_, j) => j !== i) })} aria-label={`Remove material ${i + 1} of ${cable.materialNumber}`}>Remove</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {editable && <button type="button" className="text-brand-500 underline" onClick={() => onChange({ ...d, lines: [...d.lines, { code: '', description: null, quantity: '', uom: 'kg', isNew: false }] })}>Add a material</button>}
    </div>
  );
};
