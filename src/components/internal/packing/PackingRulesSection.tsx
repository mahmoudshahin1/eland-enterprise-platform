import React, { useState } from 'react';
import { COIL_TYPES, COIL_TYPE_LABEL, type PackingRule } from '../../../domain/packing/packingTypes';
import { Plus } from 'lucide-react';
import { Badge, Button, Card, TBody, Td, Th, THead, Tr } from '../../ui';
import { CardTable, FieldGroup, FormDialog, Note, SearchInput } from '../masterData/MasterParts';
import { CheckInput, dateOnly, SelectInput, str, TextInput, textOrNull } from './PackingFields';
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
  /** The last refusal, and whether this section's form is open to show it. */
  error: string | null;
  onForm: (open: boolean) => void;
  onAdd: (body: Record<string, unknown>) => Promise<boolean>;
  onReplace: (id: string, body: Record<string, unknown>) => Promise<boolean>;
  onClose: (id: string) => Promise<boolean>;
}> = ({ master, busy, error, onForm, onAdd, onReplace, onClose }) => {
  const canEdit = master.access.canEdit;
  const [showClosed, setShowClosed] = useState(false);
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState<{ id: string | null; name: string; start: typeof blank; f: typeof blank } | null>(null);
  const show = (next: typeof form) => {
    setForm(next);
    onForm(next !== null);
  };
  const isOpen = (r: PackingRule) => !r.validTo || Date.parse(r.validTo) > Date.now();
  const rules = master.rules.filter((r) => (showClosed || isOpen(r)) && (!filter || `${r.sizeLabel} ${r.item?.code ?? r.drumCode ?? ''} ${r.family ?? ''}`.toLowerCase().includes(filter.toLowerCase())));
  const set = (k: keyof typeof blank) => (v: string) => setForm((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));

  const nameOf = (r: PackingRule) => `${r.sizeLabel ?? ''} ${r.item?.code ?? r.drumCode ?? ''}`;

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
    if (ok) show(null);
  };

  return (
    <>
      <Card
        role="region"
        data-testid="packing-rules"
        aria-label="Packing rules"
        className="overflow-hidden"
        flushBody
        title={`Packing rules (${master.rules.filter(isOpen).length} open)`}
        action={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SearchInput label="Filter the packing rules" placeholder="Filter by size or code" value={filter} onChange={setFilter} />
            <CheckInput label="Show closed rules" checked={showClosed} onChange={setShowClosed} />
            {canEdit && <Button variant="secondary" leadingIcon={Plus} onClick={() => show({ id: null, name: '', start: blank, f: blank })} data-testid="packing-rule-add">Add rule</Button>}
          </div>
        }
      >
        <div className="mt-3.5" data-testid="packing-rules-table">
          <CardTable minWidth={canEdit ? 1060 : 860} scroll>
            <THead>
              <Tr><Th>Sheet table</Th><Th>Size</Th><Th>Construction</Th><Th>Packing</Th><Th>Type</Th><Th numeric>Piece length (m)</Th><Th numeric>Per pallet</Th><Th>Valid</Th>{canEdit && <Th>Actions</Th>}</Tr>
            </THead>
            <TBody>
              {rules.map((r) => (
                <Tr key={r.id} data-testid="packing-rule-row" className={isOpen(r) ? '' : 'opacity-60'}>
                  <Td>{r.sourceTable ?? 'added'}</Td>
                  <Td>{r.sizeLabel ?? r.family ?? 'range'}</Td>
                  <Td>{r.construction ?? '-'}</Td>
                  <Td className="font-semibold">{r.packingKind === 'DRUM' ? `Drum ${r.drumCode}` : r.item?.code}</Td>
                  <Td>{r.coilType ? COIL_TYPE_LABEL[r.coilType] : 'Drum'}</Td>
                  <Td numeric>{r.pieceLengthM ?? '-'}</Td>
                  <Td numeric>{r.piecesPerPallet ?? '-'}</Td>
                  <Td>{isOpen(r) ? <Badge tone="success">Open</Badge> : <Badge>Closed {dateOnly(r.validTo)}</Badge>}</Td>
                  {canEdit && (
                    <Td>
                      {isOpen(r) && (
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Button variant="secondary" size="sm" disabled={busy} onClick={() => show({ id: r.id, name: nameOf(r), start: formOf(r), f: formOf(r) })} aria-label={`Change rule ${nameOf(r)}`}>Change</Button>
                          <Button variant="tertiary" size="sm" disabled={busy} onClick={() => void onClose(r.id)} aria-label={`Close rule ${nameOf(r)}`}>Close</Button>
                        </span>
                      )}
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </CardTable>
          {rules.length === 0 && <div className="eq-panel-pad"><Note>{filter ? 'No packing rule matches the filter.' : 'No packing rule yet.'}</Note></div>}
        </div>
      </Card>
      {form && canEdit && (
        <FormDialog
          title={form.id ? `Change rule ${form.name}` : 'Add rule'}
          testId="packing-rule-form"
          dirty={JSON.stringify(form.f) !== JSON.stringify(form.start)}
          error={error}
          onClose={() => show(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => show(null)}>Cancel</Button>
              <Button disabled={busy} onClick={() => void submit()} data-testid="packing-rule-save">{form.id ? 'Save the changed rule' : 'Save rule'}</Button>
            </>
          }
        >
          <FieldGroup title="Packing">
            <SelectInput label="Packing type" required value={form.f.packingKind} onChange={set('packingKind')}>
              <option value="COIL">Coil or spool</option>
              <option value="DRUM">Drum</option>
            </SelectInput>
            {form.f.packingKind === 'COIL' ? (
              <>
                <SelectInput label="Coil type" required value={form.f.coilType} onChange={set('coilType')}>
                  {COIL_TYPES.map((t) => <option key={t} value={t}>{COIL_TYPE_LABEL[t]}</option>)}
                </SelectInput>
                <SelectInput label="Spool or coil" required value={form.f.itemCode} onChange={set('itemCode')}>
                  <option value="">Choose...</option>
                  {master.items.filter((i) => i.itemType === form.f.coilType).map((i) => <option key={i.code} value={i.code}>{i.label}</option>)}
                </SelectInput>
              </>
            ) : (
              <SelectInput label="Drum" required value={form.f.drumCode} onChange={set('drumCode')}>
                <option value="">Choose...</option>
                {master.drums.map((d) => <option key={d.drumCode} value={d.drumCode}>{d.drumCode}{d.drumType ? ` (${d.drumType})` : ''}</option>)}
              </SelectInput>
            )}
          </FieldGroup>
          <FieldGroup title="When it applies">
            <TextInput label="Size (cores x conductor size)" value={form.f.sizeLabel} onChange={set('sizeLabel')} hint="For example 1x2.5" />
            <TextInput label="Family" value={form.f.family} onChange={set('family')} />
            <TextInput label="Construction" value={form.f.construction} onChange={set('construction')} hint="For example CU/PVC/PVC" />
            <TextInput label="Piece length (m)" required={form.f.packingKind === 'COIL'} value={form.f.pieceLengthM} onChange={set('pieceLengthM')} inputMode="decimal" />
            <TextInput label="Pieces per pallet" value={form.f.piecesPerPallet} onChange={set('piecesPerPallet')} inputMode="numeric" />
            <TextInput label="Note" value={form.f.note} onChange={set('note')} />
          </FieldGroup>
        </FormDialog>
      )}
    </>
  );
};
