/**
 * The top of the cable import: the template, and the upload. The Excel file and its TDS PDFs are chosen (or dropped) together; the Excel
 * goes first, then the PDFs one after another. R13-9, R13-14.2.
 */
import React, { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { fileToBase64 } from '../../../services/rfqIntakeApiService';
import { cableImportApi, type UploadedCableImport } from '../../../services/cableImportApiService';

const isWorkbook = (f: File) => /\.(xlsx|xlsm|xls)$/i.test(f.name);
const isPdfName = (f: File) => /\.pdf$/i.test(f.name);

interface Props {
  token: string;
  busy: boolean;
  onTemplate: () => void;
  /** Uploads the workbook; true when it was staged. `then` is given the answer. */
  onUpload: (send: () => Promise<UploadedCableImport>, then: (r: UploadedCableImport) => void) => Promise<boolean>;
  onPdfs: (batchId: string, files: File[]) => void;
  error: string | null;
  notice: string | null;
}

export const CableImportUpload: React.FC<Props> = ({ token, busy, onTemplate, onUpload, onPdfs, error, notice }) => {
  const [files, setFiles] = useState<File[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const workbooks = files.filter(isWorkbook);
  const pdfs = files.filter(isPdfName);
  const others = files.filter((f) => !isWorkbook(f) && !isPdfName(f));
  const workbook = workbooks.length === 1 ? workbooks[0] : null;

  const upload = () => {
    let batchId = '';
    void onUpload(
      async () => cableImportApi.upload(token, { fileName: workbook!.name, contentBase64: await fileToBase64(workbook!) }),
      (r) => { batchId = r.batchId; },
    ).then((done) => {
      if (!done) return;
      setFiles([]);
      if (input.current) input.current.value = '';
      onPdfs(batchId, pdfs);
    });
  };

  return (
    <section
      className="border border-[#ccdcec] bg-white p-3 space-y-3"
      data-testid="cable-import-drop"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        setFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <h2 className="font-bold text-[#002f60]">Cable import</h2>
      <p className="text-[12px] text-slate-600">
        Download the template, fill it in from C2 and upload it, with the TDS PDFs if you have them (each named by its Material No. or C2 No.). Choose the files together or drop them here. The cables are kept apart until a Technical Office manager other than you approves them: until then they are in no quotation, no costing and no search.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" data-testid="cable-import-template" onClick={onTemplate}>
          <Download className="h-3.5 w-3.5" /> Download template
        </button>
        <label className="eq-btn3 inline-flex cursor-pointer items-center gap-1">
          <input ref={input} type="file" accept=".xlsx,.xlsm,.xls,.pdf" multiple className="sr-only" aria-label="Template file" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          Choose file
        </label>
        <span className="text-[12px] text-slate-600" data-testid="cable-import-chosen">
          {files.length === 0 ? 'No file chosen' : [...workbooks.map((f) => f.name), ...(pdfs.length ? [`${pdfs.length} PDF file${pdfs.length === 1 ? '' : 's'}`] : [])].join(' + ')}
        </span>
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" disabled={busy || !workbook} data-testid="cable-import-upload" onClick={upload}>
          <Upload className="h-3.5 w-3.5" /> Upload
        </button>
      </div>
      {workbooks.length > 1 && <p className="text-[12px] text-red-700">Choose one Excel file at a time.</p>}
      {workbooks.length === 0 && pdfs.length > 0 && <p className="text-[12px] text-slate-600">PDFs are uploaded with their Excel file. To add them to a waiting import, use "Add TDS files" on it.</p>}
      {others.length > 0 && <p className="text-[12px] text-slate-600">Not taken (not Excel or PDF): {others.map((f) => f.name).join(', ')}</p>}
      {error && <p className="text-[12px] text-red-700" role="alert" data-testid="cable-import-error">{error}</p>}
      {notice && <p className="text-[12px] text-[#003d7c]" role="status" data-testid="cable-import-notice">{notice}</p>}
    </section>
  );
};
