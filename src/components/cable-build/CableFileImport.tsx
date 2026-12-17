import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { cableLibraryApi, filesToUpload, type BulkCableInput, type ReadCableEntry, type UploadedCableFile } from '../../services/cableLibraryApiService';
import { flowErrorMessage } from '../../services/quotationFlowApiService';
import { RematchResults, candidateKey } from './RematchResults';
import { CableHistoryPanel } from './CableHistoryPanel';
import { matchTone, paramsSummary } from './cableBuildFormat';
import { CABLE_UPLOAD_MAX_CABLES, tooManyCablesMessage } from '../../domain/cableLibrary/cableDocumentSplit';

interface Row {
  include: boolean;
  length: string;
  /** candidateKey of the match to use, or '' to keep the cable as new. */
  choice: string;
}

export interface CableFileImportProps {
  token: string;
  inquiryId?: string;
  busy?: boolean;
  onAdd: (cables: BulkCableInput[], files: UploadedCableFile[]) => Promise<void>;
}

/**
 * Upload: one file with many cables (each cable becomes a line) or one design file per cable. Every cable is
 * read, its parameters extracted and rematched; the engineer keeps each cable as new or uses a match, then adds
 * them all at once. Each new custom line keeps the file its cable was read from; the server stores a file once,
 * however many cables it holds.
 */

/** The files the chosen cables came from, each sent once, and each cable's index into that list. */
export function filesForCables(entries: Array<{ fileName: string }>, uploaded: UploadedCableFile[]): { files: UploadedCableFile[]; indexOf: (fileName: string) => number | undefined } {
  const files: UploadedCableFile[] = [];
  const index = new Map<string, number>();
  for (const e of entries) {
    if (index.has(e.fileName)) continue;
    const file = uploaded.find((f) => f.fileName === e.fileName);
    if (!file) continue;
    index.set(e.fileName, files.length);
    files.push(file);
  }
  return { files, indexOf: (fileName) => index.get(fileName) };
}
export const CableFileImport: React.FC<CableFileImportProps> = ({ token, inquiryId, busy, onAdd }) => {
  const [uploaded, setUploaded] = useState<UploadedCableFile[]>([]);
  const [entries, setEntries] = useState<ReadCableEntry[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = async (files: File[]) => {
    if (files.length === 0) return;
    setReading(true);
    setError(null);
    try {
      const up = await filesToUpload(files);
      const res = await cableLibraryApi.read(token, up, { inquiryId, forQuotationLine: true });
      setUploaded(up);
      setEntries(res.entries);
      setWarnings(res.warnings);
      setRows(
        res.entries.map((e) => {
          const best = e.candidates[0];
          return { include: true, length: e.lengthMeters ? String(e.lengthMeters) : '', choice: best?.exact ? candidateKey(best) : '' };
        })
      );
    } catch (e) {
      setError(flowErrorMessage(e, 'The files could not be read.'));
    } finally {
      setReading(false);
    }
  };

  const setRow = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.include);
  const missingLength = rows.some((r) => r.include && !(Number(r.length) > 0));
  const tooMany = chosen.length > CABLE_UPLOAD_MAX_CABLES;

  const add = async () => {
    const cables: BulkCableInput[] = [];
    const picked: Array<{ entry: ReadCableEntry; row: Row }> = [];
    entries.forEach((e, i) => {
      if (rows[i]?.include) picked.push({ entry: e, row: rows[i] });
    });
    const custom = picked.filter(({ entry, row }) => entry.candidates.find((c) => candidateKey(c) === row.choice)?.source !== 'CABLE_MASTER');
    const { files, indexOf } = filesForCables(custom.map((p) => p.entry), uploaded);
    for (const { entry: e, row } of picked) {
      const match = e.candidates.find((c) => candidateKey(c) === row.choice);
      cables.push({
        description: e.description,
        lengthMeters: Number(row.length),
        tolerancePercent: e.tolerancePercent ?? null,
        params: match && match.source !== 'CABLE_MASTER' ? { ...e.params, ...match.params } : e.params,
        // A Cable Master cable needs no file; a custom one keeps the file it was read from (none if not found).
        fileIndex: match?.source === 'CABLE_MASTER' ? undefined : indexOf(e.fileName),
        use: match ? { source: match.source, id: match.id, materialNumber: match.materialNumber, reference: match.reference ?? null, matchPercent: match.matchPercent } : null,
      });
    }
    await onAdd(cables, files);
    setEntries([]);
    setRows([]);
    setUploaded([]);
  };

  return (
    <div className="space-y-3 text-[12px]" data-testid="cable-file-import">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-slate-600">One file with many cables (a line each), or one design file per cable. Each new line keeps its file.</span>
        <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
          <Upload className="h-3.5 w-3.5" aria-hidden /> {reading ? 'Reading…' : 'Choose files'}
          <input
            type="file"
            multiple
            accept=".xlsx,.xls,.xlsm,.csv,.pdf,.txt"
            className="hidden"
            aria-label="Cable files"
            data-testid="cable-file-input"
            disabled={reading || busy}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void read(files);
            }}
          />
        </label>
      </div>
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>}
      {warnings.map((w) => (
        <p key={w} className="text-[#9a3412]">{w}</p>
      ))}
      {entries.length > 0 && (
        <>
          <table className="eq-table w-full" data-testid="cable-file-review">
            <thead>
              <tr>
                <th />
                <th className="text-left">#</th>
                <th className="text-left">Cable read from the file</th>
                <th className="text-left">Length (m)</th>
                <th className="text-left">Best match</th>
                <th className="text-left">Add as</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => {
                const best = e.candidates[0];
                const row = rows[i];
                return (
                  <React.Fragment key={`${e.fileName}-${e.index}`}>
                    <tr data-testid="cable-file-entry">
                      <td>
                        <input type="checkbox" aria-label={`Add cable ${e.index}`} checked={row?.include ?? false} onChange={(ev) => setRow(i, { include: ev.target.checked })} />
                      </td>
                      <td>{e.index}</td>
                      <td className="min-w-[220px]">
                        <div className="font-semibold text-[#002f60]">{e.description}</div>
                        <div className="text-slate-500">{paramsSummary(e.params)} · {e.fileName}</div>
                      </td>
                      <td>
                        <input type="number" min={1} className="w-24 border border-[#ccdcec] px-1 py-0.5 text-right" aria-label={`Length of cable ${e.index}`} value={row?.length ?? ''} onChange={(ev) => setRow(i, { length: ev.target.value })} />
                      </td>
                      <td>
                        {best ? <Badge tone={matchTone(best.matchPercent)}>{best.matchPercent}% {best.reference || best.materialNumber}</Badge> : <span className="text-slate-500">None</span>}{' '}
                        <button type="button" className="text-[#0050a2] underline" onClick={() => setOpen(open === i ? null : i)}>
                          {open === i ? 'Hide' : 'Matches & history'}
                        </button>
                      </td>
                      <td>{row?.choice ? <span className="text-[#002f60]">Match {row.choice.split('|')[1]}</span> : <span>New cable</span>}</td>
                    </tr>
                    {open === i && (
                      <tr>
                        <td colSpan={6} className="space-y-3 bg-[#f8fafc]">
                          <RematchResults
                            candidates={e.candidates}
                            chosenKey={row?.choice || null}
                            onUse={(c) => setRow(i, { choice: candidateKey(c) })}
                            newAction={{ label: 'Keep as new cable', onClick: () => setRow(i, { choice: '' }), testId: `cable-file-keep-new-${i}` }}
                          />
                          <CableHistoryPanel history={e.history} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          <div className="flex items-center gap-2">
            <button type="button" className="eq-btn" disabled={busy || chosen.length === 0 || missingLength || tooMany} onClick={() => void add()} data-testid="cable-file-add">
              Add {chosen.length} cable{chosen.length === 1 ? '' : 's'}
            </button>
            {missingLength && <span className="text-slate-500">Enter the length of every chosen cable.</span>}
            {tooMany && <span className="text-[#9a3412]" role="alert">{tooManyCablesMessage(chosen.length)}</span>}
          </div>
        </>
      )}
    </div>
  );
};
