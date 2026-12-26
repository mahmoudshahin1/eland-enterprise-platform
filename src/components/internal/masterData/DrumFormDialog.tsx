import React, { useState } from 'react';
import type { DrumMasterRecord } from '../../../types';
import { createDrumViaApi, updateDrumViaApi } from '../../../services/masterDataApiService';
import { Button, Field, Input } from '../../ui';
import { FieldGroup, FormDialog, RemoveButton } from './MasterParts';
import { drumFromForm, drumToForm, EMPTY_DRUM_FORM, type DrumFormState } from './drumForm';

/** Add a drum, or change one: `drum` is the one to change. An empty lagged value means "not entered" (R13-7B). */
export const DrumFormDialog: React.FC<{
  drum: DrumMasterRecord | null;
  jwtToken?: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDelete: (drumCode: string) => void;
  /** The delete was asked from this form: it waits, and a refusal is shown here. */
  deleting?: boolean;
  deleteError?: string | null;
}> = ({ drum, jwtToken, onClose, onSaved, onDelete, deleting = false, deleteError }) => {
  const [start] = useState<DrumFormState>(() => (drum ? drumToForm(drum) : EMPTY_DRUM_FORM));
  const [form, setForm] = useState<DrumFormState>(start);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = saving || deleting;

  const save = async () => {
    const checked = drumFromForm(form);
    if (checked.ok === false) {
      setError(checked.message);
      return;
    }
    setSaving(true);
    setError(null);
    const result = drum ? await updateDrumViaApi(checked.drum.drumCode, { ...checked.drum, status: 'ACTIVE' }, jwtToken) : await createDrumViaApi(checked.drum, jwtToken);
    setSaving(false);
    if (result.ok === false) {
      setError(result.error);
      return;
    }
    onClose();
    await onSaved();
  };

  const field = (key: keyof DrumFormState, label: string, { required = false, fixed = false, text = false, hint }: { required?: boolean; fixed?: boolean; text?: boolean; hint?: string } = {}) => (
    <Field label={label} required={required} htmlFor={`drum-${key}`} hint={hint} className={key === 'description' ? 'lg:col-span-2' : ''}>
      <Input id={`drum-${key}`} value={form[key]} readOnly={fixed} required={required} inputMode={text ? undefined : 'decimal'} className={fixed ? 'bg-brand-surface' : ''} onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))} />
    </Field>
  );

  return (
    <FormDialog
      wide
      title={drum ? `Edit ${drum.drumCode}` : 'Add Drum'}
      dirty={JSON.stringify(form) !== JSON.stringify(start)}
      error={error ?? deleteError}
      onClose={onClose}
      footer={
        <>
          {drum && <RemoveButton size="md" className="sm:mr-auto" disabled={busy} onClick={() => onDelete(drum.drumCode)}>Delete / Deactivate Drum</RemoveButton>}
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={() => void save()}>{drum ? 'Update Drum' : 'Add Drum'}</Button>
        </>
      }
    >
      <FieldGroup title="Drum">
        {field('drumCode', 'Drum Code', { required: true, fixed: Boolean(drum), text: true, hint: drum ? 'The code cannot be changed.' : undefined })}
        {field('description', 'Description', { text: true, hint: 'Leave empty to write it from the sizes.' })}
      </FieldGroup>
      <FieldGroup title="Size and load">
        {field('flange', 'Flange', { required: true })}
        {field('barrel', 'Barrel', { required: true })}
        {field('innerWidth', 'Inner Width', { required: true })}
        {field('outerWidth', 'Outer Width', { required: true })}
        {field('capacity', 'Capacity', { required: true })}
        {field('clearanceMm', 'Clearance Mm', { required: true })}
        {field('maxWeight', 'Max Load Kg', { required: true })}
        {field('emptyDrumNetWeightKg', 'Empty Drum Net Weight Kg', { required: true })}
      </FieldGroup>
      <FieldGroup title="With its lagging" hint="Empty means not entered.">
        {field('laggedEmptyDrumNetWeightKg', 'Lagged Empty Drum Net Weight Kg')}
        {field('laggedOuterDiameterMm', 'Lagged Outer Diameter Mm')}
        {field('laggedOuterWidthMm', 'Lagged Outer Width Mm')}
      </FieldGroup>
    </FormDialog>
  );
};
