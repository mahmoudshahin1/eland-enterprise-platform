import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Box, Database, Download, FileText, Layers3, Package } from 'lucide-react';
import { downloadExcelTemplate, downloadCsvTemplate } from '../../services/cableCatalogService';
import { downloadBomExcelTemplate, downloadBomCsvTemplate } from '../../services/cableBomService';
import { downloadDrumExcelTemplate, downloadDrumCsvTemplate } from '../../services/drumMasterService';
import {
  commitKind,
  detectImportKind,
  fetchOfficialWorkbook,
  previewKind,
  resolveWorkbookImportRows,
  sheetToObjects,
} from '../../services/importPipelineService';
import { ImportBatchRecord, MasterImportKind } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { Badge, Button, Card, KeyFacts, Tabs, TBody, Td, Th, THead, Tr } from '../ui';
import { FilePick } from './masterData/FilePick';
import { CardTable, Note } from './masterData/MasterParts';
import { batchTone, figure, kindLabel, plainMessage, sentence } from './masterData/masterDataWords';

export const MasterDataImport: React.FC = () => {
  const { currentUser, jwtToken } = useAuth();
  const [importType, setImportType] = useState<MasterImportKind>('cables');
  const [fileName, setFileName] = useState<string>('');
  const [parsedData, setParsedData] = useState<Record<string, unknown>[]>([]);
  const [importing, setImporting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastBatch, setLastBatch] = useState<ImportBatchRecord | null>(null);
  const [officialBatches, setOfficialBatches] = useState<ImportBatchRecord[]>([]);
  const [pgNote, setPgNote] = useState<string | null>(null);
  const [officialRows, setOfficialRows] = useState<{
    rmRows: Record<string, unknown>[];
    drumRows: Record<string, unknown>[];
    cableRows: Record<string, unknown>[];
    bomRows: Record<string, unknown>[];
  } | null>(null);

  const importedBy = currentUser?.email || currentUser?.fullName || 'internal-user';

  const resetPreview = () => {
    setParsedData([]);
    setFileName('');
    setLastBatch(null);
    setOfficialBatches([]);
    setOfficialRows(null);
    setErrorMessage(null);
    setPgNote(null);
  };

  const processFile = (file: File) => {
    setFileName(file.name);
    setErrorMessage(null);
    setLastBatch(null);
    setOfficialBatches([]);
    setOfficialRows(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = evt.target?.result;
        if (!(data instanceof ArrayBuffer)) throw new Error('Could not read file as binary.');
        const wb = XLSX.read(data, { type: 'array' });
        const resolved = resolveWorkbookImportRows(wb, importType);
        if (resolved.rows.length === 0) {
          setErrorMessage('The uploaded spreadsheet contains no data rows.');
          return;
        }
        setImportType(resolved.kind);
        setParsedData(resolved.rows);
      } catch (err: any) {
        setErrorMessage(`Failed to parse file: ${err.message || 'Unknown error'}`);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handlePreview = () => {
    if (parsedData.length === 0) {
      setErrorMessage('Upload a spreadsheet first.');
      return;
    }
    setImporting(true);
    setErrorMessage(null);
    setPgNote(null);
    try {
      const result = previewKind(importType, parsedData, fileName || 'upload.xlsx', importedBy);
      setLastBatch(result.batch);
      setOfficialBatches([]);
    } catch (err: any) {
      setErrorMessage('Error validating data: ' + err.message);
    } finally {
      setImporting(false);
    }
  };

  const postPostgresCommit = async (kind: MasterImportKind, rows: Record<string, unknown>[], source: string) => {
    if (!jwtToken) {
      throw new Error('Sign in is required to import master data into the database.');
    }
    const res = await fetch('/api/master/imports/commit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({ kind, rows, sourceFile: source }),
    });
    if (res.status === 401) {
      throw new Error('Sign in is required to write to the database. Nothing was imported.');
    }
    if (res.status === 503) {
      throw new Error('The database is not available. Nothing was imported.');
    }
    if (res.status === 422) {
      const body = await res.json();
      throw new Error(body.message || 'The database refused the import. Nothing was written.');
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `The import failed (${res.status}).`);
    }
    return true;
  };

  const handleConfirm = async () => {
    if (parsedData.length === 0) {
      setErrorMessage('Upload a spreadsheet first.');
      return;
    }
    const preview = previewKind(importType, parsedData, fileName || 'upload.xlsx', importedBy);
    setLastBatch(preview.batch);
    if (preview.batch.errorCount > 0) {
      setErrorMessage('The file has rows with errors. Nothing was imported.');
      return;
    }
    setImporting(true);
    setErrorMessage(null);
    setPgNote(null);
    try {
      await postPostgresCommit(importType, parsedData, fileName || 'upload.xlsx');
      // Non-authoritative compatibility mirror only after PostgreSQL success
      const result = commitKind(importType, parsedData, fileName || 'upload.xlsx', importedBy, {
        persist: true,
        mirrorBatchToLocalStorage: true,
      });
      setLastBatch(result.batch);
      setPgNote(importType === 'cables' ? 'Imported into the database. New cables wait for the Technical Office manager or Section Head (Technical Office, Cable import) before anybody can use or price them.' : 'Imported into the database.');
    } catch (err: any) {
      setErrorMessage(err.message || 'The import failed.');
    } finally {
      setImporting(false);
    }
  };

  const loadOfficial = async () => {
    setImporting(true);
    setErrorMessage(null);
    setPgNote(null);
    try {
      // Material prices are for Costing: another reader previews the other files without them.
      const rmWb = await fetchOfficialWorkbook('/api/master/source-files/Raw%20Material%20List.xlsx', jwtToken).catch((e) => {
        if (String(e?.message).includes('(403)')) return null;
        throw e;
      });
      const drumWb = await fetchOfficialWorkbook('/api/master/source-files/Drum%20List.xlsx', jwtToken);
      const cableWb = await fetchOfficialWorkbook('/api/master/source-files/Energya%20Cable%20Master%20Data.xlsx', jwtToken);

      const rmRows = rmWb ? sheetToObjects(rmWb) : [];
      const drumRows = sheetToObjects(drumWb);
      const cableRows = sheetToObjects(cableWb, 'Cable List');
      const bomRows = sheetToObjects(cableWb, 'Cable Materials');

      const batches = [
        ...(rmWb ? [previewKind('raw_materials', rmRows, 'Raw Material List.xlsx', importedBy).batch] : []),
        previewKind('cables', cableRows, 'Energya Cable Master Data.xlsx (Cable List)', importedBy).batch,
        previewKind('boms', bomRows, 'Energya Cable Master Data.xlsx (Cable Materials)', importedBy).batch,
        previewKind('drums', drumRows, 'Drum List.xlsx', importedBy).batch,
      ];
      setOfficialBatches(batches);
      setOfficialRows({ rmRows, drumRows, cableRows, bomRows });
      setLastBatch(batches.find((b) => b.dataType === 'cables') || batches[0]);
      setFileName('Official ENERGYA extracts (preview — confirm to commit)');
      setParsedData(cableRows);
      setImportType('cables');
    } catch (err: any) {
      const status = typeof err.message === 'string' && err.message.includes('404') ? 'DATA_REQUIRED' : null;
      setErrorMessage(
        status
          ? 'The official ENERGYA workbooks are not on this server, so there is nothing to preview. Use the Import Wizard with a real file when you have it.'
          : err.message || 'The official files could not be loaded.'
      );
    } finally {
      setImporting(false);
    }
  };

  const confirmOfficial = async () => {
    const cache = officialRows;
    if (!cache) {
      setErrorMessage('Preview official workbooks first.');
      return;
    }
    setImporting(true);
    setErrorMessage(null);
    try {
      const jobs: Array<{ kind: MasterImportKind; rows: Record<string, unknown>[]; source: string }> = [
        { kind: 'raw_materials', rows: cache.rmRows, source: 'Raw Material List.xlsx' },
        { kind: 'cables', rows: cache.cableRows, source: 'Energya Cable Master Data.xlsx (Cable List)' },
        { kind: 'drums', rows: cache.drumRows, source: 'Drum List.xlsx' },
        { kind: 'boms', rows: cache.bomRows, source: 'Energya Cable Master Data.xlsx (Cable Materials)' },
      ];
      const committed: ImportBatchRecord[] = [];
      for (const job of jobs.filter((j) => j.rows.length > 0)) {
        const preview = previewKind(job.kind, job.rows, job.source, importedBy);
        if (preview.batch.errorCount > 0) {
          committed.push(preview.batch);
          continue;
        }
        await postPostgresCommit(job.kind, job.rows, job.source);
        committed.push(
          commitKind(job.kind, job.rows, job.source, importedBy, {
            persist: true,
            mirrorBatchToLocalStorage: true,
          }).batch
        );
      }
      setOfficialBatches(committed);
      setLastBatch(committed[committed.length - 1] || null);
      setPgNote('The valid official files were imported into the database.');
    } catch (err: any) {
      setErrorMessage(err.message || 'The official files could not be imported.');
    } finally {
      setImporting(false);
    }
  };

  const kinds: { id: MasterImportKind; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'cables', label: 'Cable Master', icon: Package },
    { id: 'boms', label: 'Cable BOM', icon: Layers3 },
    { id: 'raw_materials', label: 'Raw Materials', icon: Database },
    { id: 'drums', label: 'Drum Master', icon: Box },
  ];

  const template = TEMPLATES[importType];

  return (
    <div className="space-y-4">
      <Card
        title="Validate, preview, import"
        subtitle="Rows with errors are not imported. Duplicate BOM weights are skipped, not corrected. A missing price stays missing. Pieces are not converted to kg."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void loadOfficial()} disabled={importing}>Preview official ENERGYA workbooks</Button>
          <Button variant="secondary" onClick={() => void confirmOfficial()} disabled={importing || !officialRows}>Confirm valid official kinds</Button>
        </div>
        {officialBatches.length > 0 && (
          <ul className="mt-4 divide-y divide-line border-y border-line" aria-label="Official workbooks">
            {officialBatches.map((b) => (
              <li key={b.batchNumber} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[14px] text-ink">
                <b className="min-w-32 font-semibold">{kindLabel(b.dataType)}</b> <Badge tone={batchTone(b.status)}>{sentence(b.status)}</Badge> <span className="eq-muted">errors {b.errorCount} · warnings {b.warningCount}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Tabs
        label="What to import"
        items={kinds}
        activeId={importType}
        onChange={(id) => {
          setImportType(id as MasterImportKind);
          resetPreview();
        }}
      />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title={`1. Upload the ${kindLabel(importType).toLowerCase().replace('bom', 'BOM')} file`}>
          <div className="space-y-3">
            <FilePick
              label={`${kindLabel(importType)} file`}
              accept=".xlsx, .xls, .csv"
              text={fileName ? `File: ${fileName}` : 'Choose or drop an Excel or CSV file'}
              hint={`${parsedData.length.toLocaleString('en-US')} preview rows`}
              onFile={processFile}
            >
              {template && (
                <>
                  <Button variant="tertiary" leadingIcon={Download} onClick={() => template.excel()}>{template.name}</Button>
                  <Button variant="tertiary" leadingIcon={FileText} onClick={() => template.csv()}>CSV</Button>
                </>
              )}
            </FilePick>
            {errorMessage && <Note tone="error">{errorMessage}</Note>}
            {pgNote && <Note tone="success" role="status">{pgNote}</Note>}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={handlePreview} disabled={importing}>{importing ? 'Working…' : `Preview & validate (${parsedData.length})`}</Button>
              <Button onClick={() => void handleConfirm()} disabled={importing || !lastBatch || lastBatch.errorCount > 0 || parsedData.length === 0}>Confirm import</Button>
            </div>
          </div>
        </Card>

        <Card title="2. Preview / import audit">
          {!lastBatch ? (
            <p className="eq-muted">Preview first. A file with errors is not imported. BOM weights that contradict each other are skipped and wait for a decision; they are never averaged.</p>
          ) : (
            <div className="space-y-3">
              <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-ink">
                {lastBatch.batchNumber} <Badge tone={batchTone(lastBatch.status)}>{sentence(lastBatch.status)}</Badge>
              </p>
              <KeyFacts
                label="Result"
                className="[&_dl]:grid-cols-2 [&_dl]:lg:grid-cols-3"
                facts={[
                  { label: 'Rows', value: figure(lastBatch.rowCount) },
                  { label: 'Valid', value: figure(lastBatch.successCount) },
                  { label: 'Errors', value: figure(lastBatch.errorCount) },
                  { label: 'Warnings', value: figure(lastBatch.warningCount) },
                  { label: 'Duplicates', value: figure(lastBatch.duplicateCount || 0) },
                  { label: 'Skipped / rejected', value: figure(lastBatch.skippedCount || 0) },
                  ...(lastBatch.information?.length ? [{ label: 'Information', value: figure(lastBatch.information.length) }] : []),
                ]}
              />
              <p className="eq-muted break-words">{lastBatch.sourceFile}</p>
            </div>
          )}
        </Card>
      </div>

      {lastBatch && <BatchMessages batch={lastBatch} />}
    </div>
  );
};

const TEMPLATES: Partial<Record<MasterImportKind, { name: string; excel: () => unknown; csv: () => unknown }>> = {
  cables: { name: 'Cable template', excel: downloadExcelTemplate, csv: downloadCsvTemplate },
  boms: { name: 'BOM template', excel: downloadBomExcelTemplate, csv: downloadBomCsvTemplate },
  drums: { name: 'Drum template', excel: downloadDrumExcelTemplate, csv: downloadDrumCsvTemplate },
};

/** What the check says about single rows: the first 40 errors, 20 skipped and 20 warnings. */
const BatchMessages: React.FC<{ batch: ImportBatchRecord }> = ({ batch }) => {
  const groups = [
    { name: 'Error', tone: 'error' as const, all: batch.errors, max: 40 },
    { name: 'Skipped', tone: 'neutral' as const, all: batch.skipped ?? [], max: 20 },
    { name: 'Warning', tone: 'warning' as const, all: batch.warnings, max: 20 },
  ].filter((g) => g.all.length > 0);
  if (groups.length === 0) return null;
  const cut = groups.filter((g) => g.all.length > g.max);
  return (
    <Card title="Rows to look at" subtitle={cut.length ? cut.map((g) => `${g.name}: the first ${g.max} of ${g.all.length}`).join(' · ') : undefined} flushBody className="overflow-hidden">
      <div className="mt-3.5">
        <CardTable scroll minWidth={720}>
          <THead>
            <Tr><Th numeric>Row</Th><Th>Result</Th><Th>Reason</Th><Th>Message</Th></Tr>
          </THead>
          <TBody>
            {groups.flatMap((g) =>
              g.all.slice(0, g.max).map((e, i) => (
                <Tr key={`${g.name}-${i}`}>
                  <Td numeric>{e.rowNumber}</Td>
                  <Td><Badge tone={g.tone}>{g.name}</Badge></Td>
                  <Td>{sentence(e.code)}</Td>
                  <Td>{plainMessage(e.message)}</Td>
                </Tr>
              ))
            )}
          </TBody>
        </CardTable>
      </div>
    </Card>
  );
};
