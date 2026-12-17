import React from 'react';
import { Paperclip, Sparkles, X } from 'lucide-react';
import type { IntakePreviewDto } from '../../../services/rfqIntakeApiService';
import { IntakeProposalsTable } from './IntakeProposalsTable';
import type { LineChoice } from './newQuotationModel';

const MAX_FILES = 5;

interface Props {
  files: File[];
  onFiles: (next: File[]) => void;
  pasted: string;
  onPasted: (text: string) => void;
  preview: IntakePreviewDto | null;
  choices: Record<number, LineChoice>;
  onChoice: (lineNo: number, patch: Partial<LineChoice>) => void;
  reading: boolean;
  disabled: boolean;
  onRead: () => void;
}

function summaryText(preview: IntakePreviewDto): string {
  const s = preview.summary;
  return `Read ${s.total} line${s.total === 1 ? '' : 's'}: ${s.exists} exist, ${s.close} close, ${s.newDesign} new design, ${s.needsInfo} need information.`;
}

/** Section 2 of New Quotation: attach or paste the cable lines, let the agent read them, confirm each line. */
export const NewQuotationLinesSection: React.FC<Props> = ({ files, onFiles, pasted, onPasted, preview, choices, onChoice, reading, disabled, onRead }) => {
  const nothingToRead = files.length === 0 && !pasted.trim();
  return (
    <section className="eq-card p-4 space-y-4" aria-labelledby="intake-lines-title" data-testid="intake-lines">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="intake-lines-title" className="eq-h2 text-[#0050a2]">2 · Cable lines</h2>
        <span className="flex-1" />
        <button type="button" className="eq-btn" disabled={disabled || nothingToRead} onClick={onRead} title={nothingToRead ? 'Attach a BOQ or paste cable lines first.' : undefined}>
          <Sparkles className="h-4 w-4" aria-hidden />
          {reading ? 'Reading…' : preview ? 'Read again' : 'Read with agent'}
        </button>
      </div>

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
        <span className="text-[12px] text-slate-500">Up to {MAX_FILES} files; all are kept on the quotation. The agent reads Excel, CSV and text files.</span>
      </div>

      <label className="eq-label">
        <span className="font-semibold">Or paste cable lines</span>
        <textarea rows={3} className="eq-input" value={pasted} onChange={(e) => onPasted(e.target.value)} placeholder={'One per line, e.g. 4x240 Cu XLPE SWA PVC 0.6/1kV - 2 km'} />
      </label>

      {preview && (
        <p className="m-0 border-l-4 border-[#0050a2] bg-[#f4f8fc] px-3 py-2 text-sm text-[#002f60]" role="status">
          {summaryText(preview)}
        </p>
      )}
      {preview?.warnings.length ? (
        <ul className="m-0 pl-5 text-sm text-[#b3361f]">
          {preview.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}

      {preview && preview.proposals.length > 0 ? (
        <IntakeProposalsTable proposals={preview.proposals} choices={choices} onChange={onChoice} />
      ) : (
        <div className="border border-dashed border-[#ccdcec] px-4 py-8 text-center text-sm text-slate-600" data-testid="intake-lines-empty">
          {preview ? 'The agent found no cable lines. Check the file or paste the lines.' : 'No lines yet. Attach the BOQ or paste the lines, then read them with the agent.'}
        </div>
      )}
    </section>
  );
};
