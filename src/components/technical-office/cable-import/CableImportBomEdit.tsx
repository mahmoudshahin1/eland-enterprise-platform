/** The approver corrects a cable's BOM before adding it. What was uploaded is added first, as it was priced; this becomes the next version. */
import React from 'react';
import type { ImportRowReview } from '../../../services/cableImportApiService';

export interface BomDraft {
  weight: string;
  lines: Array<{ code: string; description: string; quantity: string; uom: string; stage: string }>;
}

/** The uploaded BOM (or, when the file gives none, the cable's own), ready to correct. */
export const draftOf = (review: ImportRowReview): BomDraft => ({
  weight: '',
  lines: review.bom.filter((l) => l.state !== 'REMOVED').map((l) => ({ code: l.rawMaterialCode, description: l.description ?? '', quantity: String(l.consumption ?? l.currentConsumption ?? ''), uom: String(l.uom ?? l.currentUom ?? 'kg').toLowerCase(), stage: l.processStage })),
});

const FIELD = 'eq-input h-8 py-0 text-[12px]';

export const CableImportBomEdit: React.FC<{ material: string; draft: BomDraft; disabled: boolean; onChange: (d: BomDraft) => void; onCancel: () => void }> = ({ material, draft, disabled, onChange, onCancel }) => {
  const set = (i: number, patch: Partial<BomDraft['lines'][number]>) => onChange({ ...draft, lines: draft.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const kg = Math.round(draft.lines.reduce((n, l) => n + (l.uom === 'kg' ? Number(l.quantity) || 0 : 0), 0) * 100) / 100;
  return (
    <div className="space-y-2 border border-[#0050a2] bg-[#f8fbfe] p-3 text-[12px]" data-testid={`bom-edit-${material}`}>
      <p><span className="font-semibold text-[#002f60]">Corrected BOM of {material}.</span> It is saved when you add the cable. A quotation already priced keeps its price, and Costing and Sales are told.</p>
      <table className="eq-table bg-white">
        <thead><tr><th>Material</th><th>Description</th><th className="eq-num">Quantity per km</th><th>Unit</th><th><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>
          {draft.lines.map((l, i) => (
            <tr key={i}>
              <td><input className={`${FIELD} w-28`} value={l.code} disabled={disabled} aria-label={`Material ${i + 1} of ${material}`} onChange={(e) => set(i, { code: e.target.value })} /></td>
              <td><input className={`${FIELD} w-full`} value={l.description} disabled={disabled} aria-label={`Description ${i + 1} of ${material}`} onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td className="eq-num"><input className={`${FIELD} w-24 text-right`} inputMode="decimal" value={l.quantity} disabled={disabled} aria-label={`Quantity ${i + 1} of ${material}`} onChange={(e) => set(i, { quantity: e.target.value })} /></td>
              <td><select className={FIELD} value={l.uom} disabled={disabled} aria-label={`Unit ${i + 1} of ${material}`} onChange={(e) => set(i, { uom: e.target.value })}>{['kg', 'm2', 'pcs'].map((u) => <option key={u}>{u}</option>)}</select></td>
              <td><button type="button" className="text-[#0050a2] underline" disabled={disabled} aria-label={`Remove material ${i + 1} of ${material}`} onClick={() => onChange({ ...draft, lines: draft.lines.filter((_, j) => j !== i) })}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="text-[#0050a2] underline" disabled={disabled} onClick={() => onChange({ ...draft, lines: [...draft.lines, { code: '', description: '', quantity: '', uom: 'kg', stage: '' }] })}>Add a material</button>
        <span className="text-slate-600">The kg materials add up to {kg} kg/km.</span>
        <label className="flex items-center gap-1.5">New cable weight (kg/km) <input className={`${FIELD} w-24 text-right`} inputMode="decimal" placeholder="As it is" value={draft.weight} disabled={disabled} aria-label={`New weight of ${material}`} onChange={(e) => onChange({ ...draft, weight: e.target.value })} /></label>
        <button type="button" className="eq-btn2 ml-auto" disabled={disabled} onClick={onCancel} data-testid={`bom-edit-cancel-${material}`}>Keep the uploaded BOM</button>
      </div>
    </div>
  );
};
