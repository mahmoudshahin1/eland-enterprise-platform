import React, { useState } from 'react';
import { COIL_TYPES, COIL_TYPE_LABEL } from '../../../domain/packing/packingTypes';
import { Plus } from 'lucide-react';
import { Button, Card, Input, TBody, Td, Th, THead, Tr } from '../../ui';
import { CardTable, FieldGroup, FormDialog, RemoveButton } from '../masterData/MasterParts';
import { SelectInput, str, TextInput, textOrNull } from './PackingFields';
import type { PackingMaster } from './packingMasterApi';

const blank = { code: '', itemType: 'PLYWOOD_SPOOL', outerDiameterMm: '', barrelMm: '', heightMm: '', emptyWeightKg: '' };

/** R13-7A: spools, coils and air coils. An air coil has our own id ("AIR-230x40"), never an invented factory code. Empty weights stay empty until entered. */
export const PackingItemsSection: React.FC<{
  master: PackingMaster;
  busy: boolean;
  /** The last refusal, and whether this section's form is open to show it. */
  error: string | null;
  onForm: (open: boolean) => void;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
  onRetire: (code: string) => Promise<boolean>;
}> = ({ master, busy, error, onForm, onSave, onRetire }) => {
  const canEdit = master.access.canEdit;
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState(blank);
  const set = (k: keyof typeof blank) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const open = master.items.filter((i) => !i.validTo || Date.parse(i.validTo) > Date.now());

  const show = (open: boolean) => {
    if (open) setF(blank);
    setAdding(open);
    onForm(open);
  };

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
    if (ok) show(false);
  };

  return (
    <>
      <Card
        role="region"
        data-testid="packing-items"
        aria-label="Spools and coils"
        className="overflow-hidden"
        flushBody
        title={`Spools and coils (${open.length})`}
        subtitle="Spool sizes are outer diameter x barrel x height (mm); air coils are outer diameter x height. Empty weights are not in the sheet: enter them when known."
        action={canEdit ? <Button variant="secondary" leadingIcon={Plus} onClick={() => show(true)} data-testid="packing-item-add">Add spool or coil</Button> : undefined}
      >
        <div className="mt-3.5">
          <CardTable minWidth={canEdit ? 820 : 560} scroll>
            <THead>
              <Tr><Th>Code</Th><Th>Type</Th><Th>Size (mm)</Th><Th>Empty weight (kg)</Th>{canEdit && <Th>Actions</Th>}</Tr>
            </THead>
            <TBody>
              {open.map((i) => (
                <Tr key={i.code} data-testid="packing-item-row">
                  <Td className="font-semibold">{i.code}</Td>
                  <Td>{COIL_TYPE_LABEL[i.itemType]}</Td>
                  <Td>{i.barrelMm ? `${i.outerDiameterMm} x ${i.barrelMm} x ${i.heightMm}` : `${i.outerDiameterMm} x ${i.heightMm}`}</Td>
                  <Td>
                    {canEdit ? (
                      <Input className="!w-28" aria-label={`Empty weight of ${i.code}`} inputMode="decimal" value={weights[i.code] ?? str(i.emptyWeightKg)} disabled={busy} onChange={(e) => setWeights((w) => ({ ...w, [i.code]: e.target.value }))} placeholder="not set" />
                    ) : (
                      i.emptyWeightKg ?? 'not set'
                    )}
                  </Td>
                  {canEdit && (
                    <Td>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void saveWeight(i)} aria-label={`Save weight of ${i.code}`}>Save weight</Button>
                        <RemoveButton disabled={busy} onClick={() => void onRetire(i.code)} aria-label={`Retire ${i.code}`}>Retire</RemoveButton>
                      </span>
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </CardTable>
        </div>
      </Card>
      {adding && canEdit && (
        <FormDialog
          title="Add spool or coil"
          testId="packing-item-form"
          dirty={JSON.stringify(f) !== JSON.stringify(blank)}
          error={error}
          onClose={() => show(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => show(false)}>Cancel</Button>
              <Button disabled={busy} onClick={() => void add()} data-testid="packing-item-save">Save spool or coil</Button>
            </>
          }
        >
          <FieldGroup title="What it is">
            <TextInput label="Code" required value={f.code} onChange={set('code')} hint="Factory code, or AIR-<diameter>x<height> for an air coil" />
            <SelectInput label="Type" required value={f.itemType} onChange={set('itemType')}>
              {COIL_TYPES.map((t) => <option key={t} value={t}>{COIL_TYPE_LABEL[t]}</option>)}
            </SelectInput>
          </FieldGroup>
          <FieldGroup title="Size and weight">
            <TextInput label="Outer diameter (mm)" required value={f.outerDiameterMm} onChange={set('outerDiameterMm')} inputMode="decimal" />
            <TextInput label="Barrel (mm)" value={f.barrelMm} onChange={set('barrelMm')} inputMode="decimal" hint="Spools only" />
            <TextInput label="Height (mm)" required value={f.heightMm} onChange={set('heightMm')} inputMode="decimal" />
            <TextInput label="Empty weight (kg)" value={f.emptyWeightKg} onChange={set('emptyWeightKg')} inputMode="decimal" hint="Leave empty if not known" />
          </FieldGroup>
        </FormDialog>
      )}
    </>
  );
};
