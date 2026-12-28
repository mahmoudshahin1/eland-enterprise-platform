/**
 * The top of the cable import: every file at once. The BOM Excel files C2 makes (one or many cables each) or the filled template, with
 * their TDS PDFs; or TDS PDFs alone for cables that are already in the Cable Master. R13-9, R13-14.2, C2 bulk upload (26 Dec 2026).
 */
import React, { useRef, useState } from 'react';
import { Paperclip, Download, Upload } from 'lucide-react';
import type { NotTakenCable } from '../../../services/cableImportApiService';

const isWorkbook = (f: File) => /\.(xlsx|xlsm|xls)$/i.test(f.name);
const isPdfName = (f: File) => /\.pdf$/i.test(f.name);
const countOf = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
/** One request holds every Excel file; the server takes 70 MB, and the files grow by a third on the way. */
const MAX_TOTAL_BYTES = 45 * 1024 * 1024;

export interface CableImportFiles {
  workbooks: File[];
  pdfs: File[];
  /** Add the new cables to the Cable Master at once (managers and Section Heads). */
  addNow: boolean;
  /** Take these cables although their weight does not add up. */
  acceptWeightOf?: string[];
}

interface Props {
  busy: boolean;
  /** The viewer may add to the Cable Master without anyone else. */
  canAddToMaster: boolean;
  onTemplate: () => void;
  /** True when the files were taken. */
  onSend: (files: CableImportFiles) => Promise<boolean>;
  notTaken: NotTakenCable[];
  /** Takes the cables of the list whose only trouble is the weight. */
  onAcceptWeight: () => void;
  error: string | null;
  notice: string | null;
}

export const CableImportUpload: React.FC<Props> = ({ busy, canAddToMaster, onTemplate, onSend, notTaken, onAcceptWeight, error, notice }) => {
  const [files, setFiles] = useState<File[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const workbooks = files.filter(isWorkbook);
  const pdfs = files.filter(isPdfName);
  const others = files.filter((f) => !isWorkbook(f) && !isPdfName(f));
  const tooLarge = workbooks.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES;
  const weightOnly = notTaken.filter((n) => n.canAccept).length;
  const ready = workbooks.length + pdfs.length > 0 && !tooLarge;

  const send = async (addNow: boolean) => {
    if (!(await onSend({ workbooks, pdfs, addNow }))) return;
    setFiles([]);
    if (input.current) input.current.value = '';
  };

  return (
    <section
      className="eq-panel eq-panel-pad space-y-3"
      data-testid="cable-import-drop"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        setFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <h2 className="eq-h2">Cable import</h2>
      <div className="space-y-3 rounded-[var(--radius-card,12px)] border border-dashed border-line-strong bg-tint px-4 py-5 text-center">
      <Upload className="mx-auto h-5 w-5 text-brand-500" aria-hidden />
      <p className="mx-auto max-w-[68ch] text-[13px] font-semibold text-ink">
        Choose all the files together, or drop them here: the BOM Excel files from C2 and the TDS PDFs, each PDF named by its Material No. or C2 No. TDS PDFs alone are added to cables that are already in the Cable Master. The filled template also works.{' '}
        {canAddToMaster ? 'Upload keeps them in the queue below; Upload and add to master adds the new cables at once.' : 'They wait in the queue below until a Technical Office manager or Section Head adds them.'}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
          <input ref={input} type="file" accept=".xlsx,.xlsm,.xls,.pdf" multiple className="sr-only" aria-label="Cable files" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          <Paperclip className="h-3.5 w-3.5" aria-hidden /> Choose files
        </label>
        <span className="text-[12px] text-slate-600" data-testid="cable-import-chosen">
          {files.length === 0 ? 'No file chosen' : [...(workbooks.length === 1 ? [workbooks[0].name] : countOf(workbooks.length, 'Excel file', 'Excel files')), ...countOf(pdfs.length, 'PDF file', 'PDF files')].join(' + ')}
        </span>
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" disabled={busy || !ready} data-testid="cable-import-upload" onClick={() => void send(false)}>
          <Upload className="h-3.5 w-3.5" aria-hidden /> Upload
        </button>
        {canAddToMaster && (
          <button type="button" className="eq-btn" disabled={busy || !ready} data-testid="cable-import-upload-add" onClick={() => void send(true)}>
            Upload and add to master
          </button>
        )}
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" data-testid="cable-import-template" onClick={onTemplate}>
          <Download className="h-3.5 w-3.5" aria-hidden /> Download template
        </button>
      </div>
      </div>
      {tooLarge && <p className="text-[12px] text-red-700" role="alert">The Excel files are more than 45 MB together. Upload them in two parts.</p>}
      {others.length > 0 && <p className="text-[12px] text-slate-600">Not taken (not Excel or PDF): {others.map((f) => f.name).join(', ')}</p>}
      {error && <p className="text-[12px] text-red-700" role="alert" data-testid="cable-import-error">{error}</p>}
      {notice && <p className="text-[12px] text-brand-700" role="status" data-testid="cable-import-notice">{notice}</p>}
      {weightOnly > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <button type="button" className="eq-btn2" disabled={busy} data-testid="cable-import-accept-weight" onClick={onAcceptWeight}>
            Take {weightOnly === 1 ? 'the cable' : `the ${weightOnly} cables`} whose only difference is the weight
          </button>
          <span className="text-slate-600">Their materials were read. They wait in the queue, with both weights shown.</span>
        </div>
      )}
      {notTaken.length > 0 && (
        <div className="max-h-64 overflow-auto border border-line" data-testid="cable-import-not-taken">
          <table className="eq-table text-[12px]">
            <caption className="px-3 py-2 text-left font-semibold text-ink">Not taken ({notTaken.length}): check these files and upload them again</caption>
            <thead>
              <tr><th>File</th><th>Cable</th><th>Why</th></tr>
            </thead>
            <tbody>
              {notTaken.map((n) => (
                <tr key={`${n.fileName}|${n.materialNumber ?? ''}`}><td>{n.fileName}</td><td>{n.materialNumber ?? '—'}</td><td>{n.reasons.join(' ')}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
