import React from 'react';
import { Paperclip, X } from 'lucide-react';

const MAX_FILES = 5;

interface Props {
  files: File[];
  onFiles: (next: File[]) => void;
  pasted: string;
  onPasted: (text: string) => void;
}

/**
 * Section 2 of New Quotation: attach or paste the customer's request. That is all Sales does here; the Technical Office reads it and
 * adds the cables, quantities and drums (owner decision, 26 Dec).
 */
export const NewQuotationRequestSection: React.FC<Props> = ({ files, onFiles, pasted, onPasted }) => (
  <section className="eq-card p-4 space-y-4" aria-labelledby="intake-lines-title" data-testid="intake-lines">
    <h2 id="intake-lines-title" className="eq-h2 text-[#0050a2]">2 · Customer request</h2>

    <div className="flex flex-wrap items-center gap-2 text-sm">
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="flex items-center gap-2 border border-[#99b9da] px-2.5 py-1.5">
          <Paperclip className="h-3.5 w-3.5 text-[#3373b5]" aria-hidden />
          {f.name}
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onFiles(files.filter((_, j) => j !== i))} className="text-[#0050a2]">
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      ))}
      {files.length < MAX_FILES && (
        <label className="cursor-pointer border border-dashed border-[#0050a2] px-2.5 py-1.5 text-[#0050a2] hover:bg-[#eef4fa]">
          + Attach BOQ, spec or drawing
          <input
            type="file"
            multiple
            className="sr-only"
            accept=".xlsx,.xls,.csv,.txt,.pdf,.docx"
            onChange={(e) => {
              onFiles([...files, ...Array.from(e.target.files || [])].slice(0, MAX_FILES));
              // Clear the picker so the same file can be attached again after it was removed.
              e.target.value = '';
            }}
          />
        </label>
      )}
      <span className="text-[12px] text-slate-500">Up to {MAX_FILES} files. The Technical Office opens them and adds the cables.</span>
    </div>

    <label className="eq-label">
      <span className="font-semibold">Or paste the request</span>
      <textarea rows={3} className="eq-input" value={pasted} onChange={(e) => onPasted(e.target.value)} placeholder="Paste the customer's email or message here. It is saved on the quotation as a file." />
    </label>
  </section>
);
