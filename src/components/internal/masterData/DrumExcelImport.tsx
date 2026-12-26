import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { APPROVED_DRUM_TEMPLATE_HEADERS, OPTIONAL_DRUM_TEMPLATE_HEADERS } from '../../../domain/drumMasterExcelImport';
import { commitDrumExcelViaApi, previewDrumExcelViaApi, type DrumExcelPreviewResponse } from '../../../services/masterDataApiService';
import { Badge, Button, Card, KeyFacts, TBody, Td, Th, THead, Tr } from '../../ui';
import { FilePick } from './FilePick';
import { CardTable, ConfirmDialog } from './MasterParts';
import { figure, sentence } from './masterDataWords';

type Row = DrumExcelPreviewResponse['rows'][number];

const ROW_TONE = { NEW: 'success', UPDATE: 'warning', UNCHANGED: 'neutral', ERROR: 'error' } as const;

function whatHappens(row: Row): string {
  if (row.status === 'UPDATE') return row.changes.map((change) => `${change.field}: ${change.existing ?? '—'} → ${change.uploaded ?? '—'}`).join('; ');
  if (row.status === 'ERROR') return row.errors.map((issue) => issue.message).join('; ');
  return row.status === 'NEW' ? 'A new drum' : 'No change';
}

/** Master Data > Drum Master: the Excel import, checked first and written only after a yes. */
export const DrumExcelImport: React.FC<{ jwtToken?: string | null; onReload: () => Promise<void>; onError: (message: string | null) => void }> = ({ jwtToken, onReload, onError }) => {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [preview, setPreview] = useState<DrumExcelPreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const toWrite = preview ? preview.summary.newCount + preview.summary.updateCount : 0;

  const parse = (file: File) => {
    setFileName(file.name);
    setPreview(null);
    onError(null);
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = event.target?.result;
        if (!(data instanceof ArrayBuffer)) throw new Error('Could not read file.');
        const wb = XLSX.read(data, { type: 'array' });
        const preferred = wb.SheetNames.find((name) => name.trim().toLowerCase() === 'drum master template') || wb.SheetNames[0];
        const parsed = XLSX.utils.sheet_to_json(wb.Sheets[preferred], { defval: '' }) as Record<string, unknown>[];
        if (!parsed.length) {
          onError('The uploaded spreadsheet contains no data rows.');
          setRows([]);
          return;
        }
        setRows(parsed);
      } catch (err) {
        onError((err instanceof Error && err.message) || 'Failed to parse Drum Master file.');
        setRows([]);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const runPreview = async () => {
    if (!rows.length) {
      onError('Upload the approved Drum Master template first.');
      return;
    }
    setBusy(true);
    onError(null);
    const result = await previewDrumExcelViaApi(rows, jwtToken, fileName);
    setBusy(false);
    if (result.ok === false) {
      setPreview(null);
      onError(result.error);
      return;
    }
    setPreview(result.preview);
  };

  const runCommit = async () => {
    setBusy(true);
    onError(null);
    const result = await commitDrumExcelViaApi(rows, jwtToken, fileName);
    setBusy(false);
    if (result.ok === false) {
      onError(result.error);
      return;
    }
    setPreview(result.preview);
    await onReload();
  };

  return (
    <Card
      title="Excel import — approved 10-column template"
      subtitle={`Columns: ${APPROVED_DRUM_TEMPLATE_HEADERS.join(', ')}. Optional, for the drum with its lagging: ${OPTIONAL_DRUM_TEMPLATE_HEADERS.join(', ')} (a blank cell leaves what is stored).`}
    >
      <div className="space-y-4">
        <FilePick
          label="Drum Master file"
          accept=".xlsx,.xls,.csv"
          text={fileName ? `${fileName} · ${rows.length.toLocaleString('en-US')} rows` : 'Choose or drop the Drum Master file'}
          hint="The preview says which rows are new, updated, unchanged or wrong. Nothing is written until you approve. Rows with errors are skipped. Existing drum codes are updated, never duplicated."
          onFile={parse}
        >
          <Button variant="secondary" disabled={busy || rows.length === 0} onClick={() => void runPreview()}>Preview</Button>
          <Button disabled={busy || !preview || toWrite === 0} onClick={() => setAsking(true)}>Approve import</Button>
        </FilePick>
        {preview && (
          <>
            <KeyFacts
              label="Import preview"
              className="[&_dl]:grid-cols-2 [&_dl]:lg:grid-cols-5"
              facts={[
                { label: 'Total', value: figure(preview.summary.totalRows) },
                { label: 'New', value: figure(preview.summary.newCount) },
                { label: 'Update', value: figure(preview.summary.updateCount) },
                { label: 'Unchanged', value: figure(preview.summary.unchangedCount) },
                { label: 'Error', value: figure(preview.summary.errorCount) },
              ]}
            />
            <div className="overflow-hidden rounded-panel border border-line">
              <CardTable scroll minWidth={640}>
                <THead>
                  <Tr><Th numeric>Row</Th><Th>Drum code</Th><Th>Status</Th><Th>Changes / errors</Th></Tr>
                </THead>
                <TBody>
                  {preview.rows.map((row) => (
                    <Tr key={`${row.rowNumber}-${row.drumCode}`}>
                      <Td numeric>{row.rowNumber}</Td>
                      <Td className="font-semibold">{row.drumCode || '—'}</Td>
                      <Td><Badge tone={ROW_TONE[row.status]}>{sentence(row.status)}</Badge></Td>
                      <Td>{whatHappens(row)}</Td>
                    </Tr>
                  ))}
                </TBody>
              </CardTable>
            </div>
          </>
        )}
      </div>
      {asking && preview && (
        <ConfirmDialog
          title="Approve the import"
          question={`Approve Drum Master import? New ${preview.summary.newCount}, update ${preview.summary.updateCount}. Rows with errors will not be written.`}
          confirmLabel="Approve import"
          onConfirm={() => void runCommit()}
          onClose={() => setAsking(false)}
        />
      )}
    </Card>
  );
};
