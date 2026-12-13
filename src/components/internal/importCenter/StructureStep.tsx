import React, { useEffect, useState } from 'react';
import { Badge, Button, Select, Table, Td, TBody, Th, THead, Tr } from '../../ui';
import { getCatalog, patchSheet, saveProfile, type SheetDto } from '../../../services/importCenterApiService';
import { isBatchEditable, percent } from './importCenterLogic';
import { ErrorBanner, Section, errorMessage, type StepProps } from './shared';

const ACTIONS: SheetDto['action'][] = ['IMPORT', 'RAW_ONLY', 'IGNORE'];

export const StructureStep: React.FC<StepProps> = ({ token, batchId, detail, caps, refresh, goTo }) => {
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

  return (
    <Section
      title="Workbook structure"
      hint="Each sheet's detected data type, header row and row count. Override the data type or action when detection is wrong."
      actions={<Button size="sm" onClick={() => goTo('mapping')}>Continue to Mapping</Button>}
    >
      <ErrorBanner message={error} />
      {note ? <p className="text-[13px] text-success-500">{note}</p> : null}
      <Table>
        <THead>
          <Tr>
            <Th>Sheet</Th>
            <Th>Rows</Th>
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
                  {s.excludedReason ? <Badge tone="neutral">Excluded: {s.excludedReason}</Badge> : null}
                </Td>
                <Td>{s.rowCount.toLocaleString('en-US')}</Td>
                <Td>
                  {s.headerRowNumber ?? '-'} <span className="text-[11px] text-slate-500">({percent(s.headerConfidence)})</span>
                  {editable && !s.excludedReason ? (
                    <input
                      type="number"
                      min={1}
                      aria-label={`Header row for ${s.sheetName}`}
                      className="ml-2 w-16 border border-slate-200 px-1 py-0.5 text-[12px]"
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
                      {s.detectedDataType} {percent(s.detectionConfidence)}
                    </Badge>
                  ) : s.detectionConfidence !== null && s.detectionConfidence !== undefined ? (
                    <Badge tone="warning">Ambiguous {percent(s.detectionConfidence)}: choose the data type</Badge>
                  ) : (
                    <span className="text-slate-500">none</span>
                  )}
                </Td>
                <Td>
                  <Select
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
                    aria-label={`Action for ${s.sheetName}`}
                    value={s.action}
                    disabled={!editable || Boolean(s.excludedReason)}
                    onChange={(e) => void update(s, { action: e.target.value })}
                  >
                    {ACTIONS.map((a) => (
                      <option key={a} value={a}>
                        {a.replace('_', ' ').toLowerCase()}
                      </option>
                    ))}
                  </Select>
                  {caps.canManageProfiles && s.selectedDataType ? (
                    <button type="button" className="mt-1 text-[12px] text-brand-600 underline" onClick={() => void onSaveProfile(s)}>
                      Save as profile
                    </button>
                  ) : null}
                </Td>
                <Td>
                  <button type="button" className="text-[12px] text-brand-600 underline" onClick={() => setOpenSample(openSample === s.id ? null : s.id)}>
                    {openSample === s.id ? 'Hide' : 'Show'} 20 rows
                  </button>
                </Td>
              </Tr>
              {openSample === s.id ? (
                <Tr>
                  <td colSpan={7} className="bg-slate-50 p-2">
                    <div className="max-h-64 overflow-auto text-[11px]" style={{ minWidth: '60rem' }}>
                      <table>
                        <tbody>
                          {s.sampleJson.slice(0, 20).map((r) => (
                            <tr key={r.rowNumber}>
                              <td className="pr-2 text-slate-400">{r.rowNumber}</td>
                              {r.cells.map((c, i) => (
                                <td key={i} className="border border-slate-100 px-1">
                                  {c === null || c === undefined ? '' : String(c)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </td>
                </Tr>
              ) : null}
            </React.Fragment>
          ))}
        </TBody>
      </Table>
    </Section>
  );
};
