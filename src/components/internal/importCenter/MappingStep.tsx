import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, EmptyState, Field, LoadingState, Select, Td, TBody, Th, THead, Tr } from '../../ui';
import { getMappingView, putMapping, type MappingViewDto } from '../../../services/importCenterApiService';
import { buildMappingPayload, isBatchEditable, isTargetDisabledForColumn, mappingChip, percent, type MappingChip, type MappingRowState } from './importCenterLogic';
import { CardTable, Note } from '../masterData/MasterParts';
import { sentence } from '../masterData/masterDataWords';
import { errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

const CHIP_TONE: Record<MappingChip, 'success' | 'info' | 'warning' | 'neutral'> = {
  CONFIRMED: 'success',
  PROPOSED: 'info',
  AMBIGUOUS: 'warning',
  UNMAPPED: 'neutral',
};

export const MappingStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, refresh, goTo } = props;
  const importSheets = detail.sheets.filter((s) => s.action === 'IMPORT' && s.selectedDataType);
  const [sheetId, setSheetId] = useState<string>(importSheets[0]?.id ?? '');
  const [view, setView] = useState<MappingViewDto | null>(null);
  const [rows, setRows] = useState<MappingRowState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const editable = isBatchEditable(detail.batch.lifecycleStatus) && caps.canCreate;

  const load = useCallback(async () => {
    if (!sheetId) return;
    setError(null);
    try {
      const v = await getMappingView(token, batchId, sheetId);
      setView(v);
      const decisionByKey = new Map(v.decisions.map((d) => [d.sourceColumnKey, d]));
      const proposalByKey = new Map(v.proposals.map((p) => [p.sourceColumnKey, p]));
      setRows(
        v.columns.map((c) => {
          const d = decisionByKey.get(c.key);
          const p = proposalByKey.get(c.key);
          const saved = d?.status === 'CONFIRMED';
          return {
            key: c.key,
            target: d ? d.targetField : p && !p.ambiguous ? p.targetField : null,
            ambiguous: Boolean(p?.ambiguous),
            confirmed: false,
            saved,
            edited: false,
          };
        })
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [token, batchId, sheetId]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchRow = (key: string, patch: Partial<MappingRowState>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const proposalFor = (key: string) => view?.proposals.find((p) => p.sourceColumnKey === key);
  const usedTargets = useMemo(() => new Map(rows.filter((r) => r.target).map((r) => [r.target as string, r.key])), [rows]);

  const onSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await putMapping(token, batchId, sheetId, buildMappingPayload(rows));
      await load();
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const hint = "Source column to target field, with the matcher's confidence. Ambiguous columns stay unmapped until you confirm them.";
  if (importSheets.length === 0) {
    return (
      <WizardPage step="mapping" props={props} hint={hint} actions={<Button onClick={() => goTo('structure')}>Back to Structure</Button>}>
        <EmptyState title="No sheet is set to import with a data type yet." hint="Choose one in the Structure step." />
      </WizardPage>
    );
  }

  const fieldName = (key: string) => view?.fields.find((f) => f.key === key)?.label ?? key;

  return (
    <WizardPage
      step="mapping"
      props={props}
      error={error}
      hint={hint}
      actions={
        <>
          {editable ? <Button disabled={saving} onClick={() => void onSave()}>{saving ? 'Saving...' : 'Save mapping'}</Button> : null}
          <Button variant="secondary" onClick={() => goTo('validate')}>Continue to Validate</Button>
        </>
      }
    >
      {view && (view.unresolved.missingRequired.length > 0 || view.unresolved.ambiguous.length > 0) ? (
        <Note tone="warning" testId="unresolved-summary">
          {view.unresolved.missingRequired.length > 0 ? <div>Required fields not yet mapped: {view.unresolved.missingRequired.map(fieldName).join(', ')}</div> : null}
          {view.unresolved.ambiguous.length > 0 ? <div>Ambiguous columns awaiting confirmation: {view.unresolved.ambiguous.join(', ')}</div> : null}
        </Note>
      ) : null}
      <Note>Material No. identifies the record and maps to Material No. only. It is never offered as Item Code or Customer Code; those need an explicit source.</Note>
      <Card title="Column mapping" flushBody className="overflow-hidden">
        <div className="eq-panel-pad pb-3.5">
          <Field label="Sheet" htmlFor="import-mapping-sheet" className="max-w-xs">
            <Select id="import-mapping-sheet" aria-label="Sheet" value={sheetId} onChange={(e) => setSheetId(e.target.value)}>
              {importSheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sheetName}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {!view && !error ? <LoadingState inline text="Loading the columns…" className="eq-panel-pad pt-0" /> : null}
        {view ? (
          <CardTable minWidth={960}>
            <THead>
              <Tr>
                <Th>Source column</Th>
                <Th>Samples</Th>
                <Th>Target field</Th>
                <Th numeric>Confidence</Th>
                <Th>Status</Th>
              </Tr>
            </THead>
            <TBody>
              {view.columns.map((c) => {
                const r = rows.find((x) => x.key === c.key);
                if (!r) return null;
                const p = proposalFor(c.key);
                const chip = mappingChip(r);
                const field = view.fields.find((f) => f.key === r.target);
                return (
                  <Tr key={c.key}>
                    <Td>
                      <div className="font-semibold">{c.header}</div>
                      {c.materialNumberColumn ? <Badge tone="brand">Material No. detected</Badge> : null}
                    </Td>
                    <Td className="max-w-xs break-words !text-muted">{(c.samples ?? []).slice(0, 5).join(' | ')}</Td>
                    <Td>
                      <Select
                        className="!w-52"
                        aria-label={`Target for ${c.header}`}
                        value={r.target ?? ''}
                        disabled={!editable}
                        onChange={(e) => patchRow(c.key, { target: e.target.value || null, edited: true, confirmed: true })}
                      >
                        <option value="">(unmapped)</option>
                        {view.fields.map((f) => {
                          const takenBy = usedTargets.get(f.key);
                          const disabled = isTargetDisabledForColumn(Boolean(c.materialNumberColumn), f.key) || (takenBy !== undefined && takenBy !== c.key);
                          return (
                            <option key={f.key} value={f.key} disabled={disabled}>
                              {f.label}
                              {f.required ? ' *' : ''}
                            </option>
                          );
                        })}
                      </Select>
                      {field ? <span className="eq-muted block">{field.required ? 'required' : 'optional'}</span> : null}
                    </Td>
                    <Td numeric>{percent(p?.confidence ?? null)}</Td>
                    <Td>
                      <Badge tone={CHIP_TONE[chip]}>{sentence(chip)}</Badge>
                      {chip === 'AMBIGUOUS' && editable ? (
                        <div className="mt-1">
                          {(p?.candidates ?? []).map((cand) => (
                            <Button key={cand.field} variant="tertiary" size="sm" onClick={() => patchRow(c.key, { target: cand.field, confirmed: true, edited: true })}>
                              Confirm as {view.fields.find((f) => f.key === cand.field)?.label ?? cand.field}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </CardTable>
        ) : null}
      </Card>
    </WizardPage>
  );
};
