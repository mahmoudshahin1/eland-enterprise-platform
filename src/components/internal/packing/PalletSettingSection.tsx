import React, { useState } from 'react';
import { Pencil } from 'lucide-react';
import { Badge, Button, Card, KeyFacts } from '../../ui';
import { FieldGroup, FormDialog } from '../masterData/MasterParts';
import { CheckInput, str, TextInput, textOrNull } from './PackingFields';
import type { PackingMaster } from './packingMasterApi';

/** R13-7A: the pallet setting. The footprint stays "waiting for approval" until a Technical Office manager approves it; height and weight stay empty until entered. */
export const PalletSettingSection: React.FC<{
  master: PackingMaster;
  busy: boolean;
  /** The last refusal, and whether this section's form is open to show it. */
  error: string | null;
  onForm: (open: boolean) => void;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
}> = ({ master, busy, error, onForm, onSave }) => {
  const { pallet, access, canApproveFootprint } = master;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState(() => start(pallet));
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  const show = (open: boolean) => {
    if (open) setF(start(pallet));
    setEditing(open);
    onForm(open);
  };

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
    if (ok) show(false);
  };

  const kept = master.palletHistory.length - 1;
  return (
    <>
      <Card
        role="region"
        data-testid="packing-pallet"
        aria-label="Pallet setting"
        title="Pallet"
        action={access.canEdit ? <Button variant="secondary" leadingIcon={Pencil} onClick={() => show(true)} data-testid="packing-pallet-edit">Edit pallet</Button> : undefined}
      >
        <KeyFacts
          label="Pallet"
          className="[&_dl]:lg:grid-cols-3"
          facts={[
            { label: 'Highest a loaded pallet may stand (with the pallet)', value: `${pallet.maxStackHeightMm} mm` },
            {
              label: 'Footprint',
              value: (
                <span className="flex flex-wrap items-center gap-1.5">
                  {pallet.footprintLengthMm && pallet.footprintWidthMm ? `${pallet.footprintLengthMm} x ${pallet.footprintWidthMm} mm` : 'not set'}{' '}
                  <Badge tone={pallet.footprintStatus === 'APPROVED' ? 'success' : 'warning'}>{pallet.footprintStatus === 'APPROVED' ? 'Approved' : 'Waiting for approval'}</Badge>
                </span>
              ),
            },
            { label: 'Pallet height', value: pallet.ownHeightMm ? `${pallet.ownHeightMm} mm` : 'not set' },
            { label: 'Pallet empty weight', value: pallet.emptyWeightKg !== null ? `${pallet.emptyWeightKg} kg` : 'not set' },
            { label: 'Pallet payload', value: pallet.maxPayloadKg ? `${pallet.maxPayloadKg} kg` : 'not set' },
            { label: 'Version', value: pallet.versionNo },
          ]}
        />
        <p className="eq-muted mt-3">
          The 1200 x 800 footprint was worked out from the sheet&apos;s pieces-per-pallet counts{pallet.footprintStatus === 'APPROVED' ? '' : ' and waits for approval'}. Height and weight are not in the sheet.
          {kept > 0 && ` Earlier versions are kept (${kept}).`}
        </p>
      </Card>
      {editing && (
        <FormDialog
          title="Edit pallet"
          testId="packing-pallet-form"
          dirty={JSON.stringify(f) !== JSON.stringify(start(pallet))}
          error={error}
          onClose={() => show(false)}
          footer={
            <>
              <Button disabled={busy} onClick={() => void save()} data-testid="packing-pallet-save">Save pallet</Button>
              <Button variant="secondary" disabled={busy} onClick={() => show(false)}>Cancel</Button>
            </>
          }
        >
          <FieldGroup title="Size">
            <TextInput label="Highest a loaded pallet may stand (mm)" required value={f.maxStackHeightMm} onChange={set('maxStackHeightMm')} inputMode="decimal" />
            <TextInput label="Footprint length (mm)" value={f.footprintLengthMm} onChange={set('footprintLengthMm')} inputMode="decimal" />
            <TextInput label="Footprint width (mm)" value={f.footprintWidthMm} onChange={set('footprintWidthMm')} inputMode="decimal" />
          </FieldGroup>
          <FieldGroup title="Pallet">
            <TextInput label="Pallet height (mm)" value={f.ownHeightMm} onChange={set('ownHeightMm')} inputMode="decimal" hint="Leave empty if not known" />
            <TextInput label="Pallet empty weight (kg)" value={f.emptyWeightKg} onChange={set('emptyWeightKg')} inputMode="decimal" hint="Leave empty if not known" />
            <TextInput label="Pallet payload (kg)" value={f.maxPayloadKg} onChange={set('maxPayloadKg')} inputMode="decimal" hint="Leave empty if not known" />
          </FieldGroup>
          <FieldGroup title="Approval">
            <div className="sm:col-span-2">
              {pallet.footprintStatus === 'APPROVED' ? (
                <p className="eq-muted">The footprint is approved. Changing its length or width sends it back for approval.</p>
              ) : canApproveFootprint ? (
                <CheckInput label="Approve this footprint" checked={f.approve} onChange={(approve) => setF((s) => ({ ...s, approve }))} testId="packing-pallet-approve" />
              ) : (
                <p className="eq-muted">A Technical Office manager approves the footprint.</p>
              )}
            </div>
          </FieldGroup>
        </FormDialog>
      )}
    </>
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
