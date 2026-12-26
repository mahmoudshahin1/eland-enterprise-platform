import React, { useEffect, useState } from 'react';
import { Badge, Button, Card, Input, Select, Td, TBody, Th, THead, Tr } from '../../ui';
import { getCatalog, patchSheet, saveProfile, type SheetDto } from '../../../services/importCenterApiService';
import { isBatchEditable, percent } from './importCenterLogic';
import { CardTable, Note } from '../masterData/MasterParts';
import { sentence } from '../masterData/masterDataWords';
import { errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

const ACTIONS: SheetDto['action'][] = ['IMPORT', 'RAW_ONLY', 'IGNORE'];

export const StructureStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, refresh, goTo } = props;
  const [types, setTypes] = useState<{ key: string; label: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [openSample, setOpenSample] = useState<string | null>(null);
  const editable = isBatchEditable(detail.batch.lifecycleStatus) && caps.canCreate;

  useEffect(() => {
    getCatalog(token)
      .then((c) => setTypes(c.dataTypes))
      .catch((e) => setError(errorMessage(e)));
  }, [token]);

  const update = async (sheet: SheetDto, body: { action?: string; selectedDataType?: string; headerRowNumber?: number }) => {
    setError(null);
    try {
      await patchSheet(token, batchId, sheet.id, body);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const onSaveProfile = async (sheet: SheetDto) => {
    setError(null);
    setNote(null);
    try {
      const { profile } = await saveProfile(token, batchId, sheet.id, `${sheet.sheetName} profile`);
      setNote(`Saved profile ${profile.code}.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const typeName = (key: string) => types.find((t) => t.key === key)?.label ?? sentence(key.replace(/^c2_/, ''));

  return (
    <WizardPage
      step="structure"
      props={props}
      error={error}
      hint="Each sheet's detected data type, header row and row count. Override the data type or action when detection is wrong."
      actions={<Button onClick={() => goTo('mapping')}>Continue to Mapping</Button>}
    >
      {note ? <Note tone="success" role="status">{note}</Note> : null}
      <Card title="Workbook structure" flushBody className="overflow-hidden">
        <div className="mt-3.5">
          <CardTable minWidth={1040}>
            <THead>
              <Tr>
                <Th>Sheet</Th>
                <Th numeric>Rows</Th>
                <Th>Header row</Th>
                <Th>Detected</Th>
                <Th>Data type</Th>
                <Th>Action</Th>
                <Th>Sample</Th>
              </Tr>
            </THead>
            <TBody>
              {detail.sheets.map((s) => (
                <React.Fragment key={s.id}>
                  <Tr>
                    <Td>
                      <div className="font-semibold">{s.sheetName}</div>
                      {s.excludedReason ? <Badge tone="neutral">Excluded: {sentence(s.excludedReason).toLowerCase()}</Badge> : null}
                    </Td>
                    <Td numeric>{s.rowCount.toLocaleString('en-US')}</Td>
                    <Td>
                      {s.headerRowNumber ?? '-'} <span className="text-muted">({percent(s.headerConfidence)})</span>
                      {editable && !s.excludedReason ? (
                        <Input
                          type="number"
                          min={1}
                          aria-label={`Header row for ${s.sheetName}`}
                          className="ml-2 !w-20"
                          defaultValue={s.headerRowNumber ?? 1}
                          onBlur={(e) => {
                            const n = Number(e.target.value);
                            if (n > 0 && n !== s.headerRowNumber) void update(s, { headerRowNumber: n });
                          }}
                        />
                      ) : null}
                    </Td>
                    <Td>
                      {s.detectedDataType ? (
                        <Badge tone={(s.detectionConfidence ?? 0) >= 0.8 ? 'success' : 'warning'}>
                          {typeName(s.detectedDataType)} {percent(s.detectionConfidence)}
                        </Badge>
                      ) : s.detectionConfidence !== null && s.detectionConfidence !== undefined ? (
                        <Badge tone="warning">Ambiguous {percent(s.detectionConfidence)}: choose the data type</Badge>
                      ) : (
                        <span className="text-muted">none</span>
                      )}
                    </Td>
                    <Td>
                      <Select
                        className="!w-48"
                        aria-label={`Data type for ${s.sheetName}`}
                        value={s.selectedDataType ?? ''}
                        disabled={!editable || Boolean(s.excludedReason)}
                        onChange={(e) => void update(s, { selectedDataType: e.target.value, ...(e.target.value && s.action === 'IGNORE' ? { action: 'IMPORT' } : {}) })}
                      >
                        <option value="">(not set)</option>
                        {types.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                          </option>
                        ))}
                      </Select>
                    </Td>
                    <Td>
                      <Select
                        className="!w-36"
                        aria-label={`Action for ${s.sheetName}`}
                        value={s.action}
                        disabled={!editable || Boolean(s.excludedReason)}
                        onChange={(e) => void update(s, { action: e.target.value })}
                      >
                        {ACTIONS.map((a) => (
                          <option key={a} value={a}>
                            {sentence(a)}
                          </option>
                        ))}
                      </Select>
                      {caps.canManageProfiles && s.selectedDataType ? (
                        <Button variant="tertiary" size="sm" className="mt-1" onClick={() => void onSaveProfile(s)}>Save as profile</Button>
                      ) : null}
                    </Td>
                    <Td>
                      <Button variant="tertiary" size="sm" aria-expanded={openSample === s.id} onClick={() => setOpenSample(openSample === s.id ? null : s.id)}>{openSample === s.id ? 'Hide' : 'Show'} 20 rows</Button>
                    </Td>
                  </Tr>
                  {openSample === s.id ? (
                    <Tr>
                      <Td colSpan={7} className="bg-brand-surface">
                        <div className="max-h-72 overflow-auto rounded-field border border-line bg-white">
                          <table className="text-[13px]">
                            <tbody>
                              {s.sampleJson.slice(0, 20).map((r) => (
                                <tr key={r.rowNumber}>
                                  <th scope="row">{r.rowNumber}</th>
                                  {r.cells.map((c, i) => (
                                    <td key={i} className="whitespace-nowrap">
                                      {c === null || c === undefined ? '' : String(c)}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </Td>
                    </Tr>
                  ) : null}
                </React.Fragment>
              ))}
            </TBody>
          </CardTable>
        </div>
      </Card>
    </WizardPage>
  );
};
