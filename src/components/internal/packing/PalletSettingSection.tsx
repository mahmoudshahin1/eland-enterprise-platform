import React, { useState } from 'react';
import { Badge, str, TextInput, textOrNull } from './PackingFields';
import type { PackingMaster } from './packingMasterApi';

/** R13-7A: the pallet setting. The footprint stays "waiting for approval" until a Technical Office manager approves it; height and weight stay empty until entered. */
export const PalletSettingSection: React.FC<{
  master: PackingMaster;
  busy: boolean;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
}> = ({ master, busy, onSave }) => {
  const { pallet, access, canApproveFootprint } = master;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState(() => start(pallet));
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  const save = async () => {
    const ok = await onSave({
      maxStackHeightMm: f.maxStackHeightMm,
      footprintLengthMm: textOrNull(f.footprintLengthMm),
      footprintWidthMm: textOrNull(f.footprintWidthMm),
      // Only an approver can ask for APPROVED; the server keeps an approved footprint approved while it is not changed.
      footprintStatus: canApproveFootprint && f.approve ? 'APPROVED' : 'PENDING_APPROVAL',
      emptyWeightKg: textOrNull(f.emptyWeightKg),
      ownHeightMm: textOrNull(f.ownHeightMm),
      maxPayloadKg: textOrNull(f.maxPayloadKg),
    });
    if (ok) setEditing(false);
  };

  return (
    <section className="space-y-2 border border-[#ccdcec] bg-white p-3" data-testid="packing-pallet" aria-label="Pallet setting">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-bold text-[#0050a2]">Pallet</h3>
        {access.canEdit && !editing && (
          <button type="button" className="eq-btn2" onClick={() => { setF(start(pallet)); setEditing(true); }} data-testid="packing-pallet-edit">
            Edit pallet
          </button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] md:grid-cols-3">
        <div><dt className="font-semibold text-slate-600">Highest a loaded pallet may stand (with the pallet)</dt><dd>{pallet.maxStackHeightMm} mm</dd></div>
        <div>
          <dt className="font-semibold text-slate-600">Footprint</dt>
          <dd>
            {pallet.footprintLengthMm && pallet.footprintWidthMm ? `${pallet.footprintLengthMm} x ${pallet.footprintWidthMm} mm` : 'not set'}{' '}
            <Badge tone={pallet.footprintStatus === 'APPROVED' ? 'ok' : 'wait'}>{pallet.footprintStatus === 'APPROVED' ? 'Approved' : 'Waiting for approval'}</Badge>
          </dd>
        </div>
        <div><dt className="font-semibold text-slate-600">Pallet height</dt><dd>{pallet.ownHeightMm ? `${pallet.ownHeightMm} mm` : 'not set'}</dd></div>
        <div><dt className="font-semibold text-slate-600">Pallet empty weight</dt><dd>{pallet.emptyWeightKg !== null ? `${pallet.emptyWeightKg} kg` : 'not set'}</dd></div>
        <div><dt className="font-semibold text-slate-600">Pallet payload</dt><dd>{pallet.maxPayloadKg ? `${pallet.maxPayloadKg} kg` : 'not set'}</dd></div>
        <div><dt className="font-semibold text-slate-600">Version</dt><dd>{pallet.versionNo}</dd></div>
      </dl>
      <p className="text-[11px] text-slate-500">The 1200 x 800 footprint was worked out from the sheet's pieces-per-pallet counts and waits for approval. Height and weight are not in the sheet.</p>
      {editing && (
        <div className="grid grid-cols-1 gap-2 border-t border-[#e2ebf5] pt-2 md:grid-cols-3" data-testid="packing-pallet-form">
          <TextInput label="Highest a loaded pallet may stand (mm)" value={f.maxStackHeightMm} onChange={set('maxStackHeightMm')} inputMode="decimal" />
          <TextInput label="Footprint length (mm)" value={f.footprintLengthMm} onChange={set('footprintLengthMm')} inputMode="decimal" />
          <TextInput label="Footprint width (mm)" value={f.footprintWidthMm} onChange={set('footprintWidthMm')} inputMode="decimal" />
          <TextInput label="Pallet height (mm)" value={f.ownHeightMm} onChange={set('ownHeightMm')} inputMode="decimal" hint="Leave empty if not known" />
          <TextInput label="Pallet empty weight (kg)" value={f.emptyWeightKg} onChange={set('emptyWeightKg')} inputMode="decimal" hint="Leave empty if not known" />
          <TextInput label="Pallet payload (kg)" value={f.maxPayloadKg} onChange={set('maxPayloadKg')} inputMode="decimal" hint="Leave empty if not known" />
          {pallet.footprintStatus === 'APPROVED' ? (
            <p className="text-[11px] text-slate-500">The footprint is approved. Changing its length or width sends it back for approval.</p>
          ) : canApproveFootprint ? (
            <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-700">
              <input type="checkbox" checked={f.approve} onChange={(e) => setF((s) => ({ ...s, approve: e.target.checked }))} data-testid="packing-pallet-approve" />
              Approve this footprint
            </label>
          ) : (
            <p className="text-[11px] text-slate-500">A Technical Office manager approves the footprint.</p>
          )}
          <div className="flex gap-2 md:col-span-3">
            <button type="button" className="eq-btn2 font-semibold" disabled={busy} onClick={() => void save()} data-testid="packing-pallet-save">Save pallet</button>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}
      {master.palletHistory.length > 1 && <p className="text-[11px] text-slate-500">Earlier versions are kept ({master.palletHistory.length - 1}).</p>}
    </section>
  );
};

function start(p: PackingMaster['pallet']) {
  return {
    maxStackHeightMm: str(p.maxStackHeightMm),
    footprintLengthMm: str(p.footprintLengthMm),
    footprintWidthMm: str(p.footprintWidthMm),
    ownHeightMm: str(p.ownHeightMm),
    emptyWeightKg: str(p.emptyWeightKg),
    maxPayloadKg: str(p.maxPayloadKg),
    approve: false,
  };
}
