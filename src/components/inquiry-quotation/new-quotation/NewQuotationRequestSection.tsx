import React from 'react';
import { Paperclip, X } from 'lucide-react';
import { formatBytes } from '../../internal/importCenter/importCenterLogic';
import { Card } from '../../ui/Card';
import { StepTitle } from './StepTitle';

const MAX_FILES = 5;

interface Props {
  files: File[];
  onFiles: (next: File[]) => void;
  pasted: string;
  onPasted: (text: string) => void;
}

/**
 * Section 2 of New Quotation: the customer's request, as attached files or pasted text. One of the two is enough. Sales
 * adds no cable and no quantity here (owner decision, 26 December 2026): the Technical Office reads the request and adds them.
 */
export const NewQuotationRequestSection: React.FC<Props> = ({ files, onFiles, pasted, onPasted }) => (
  <div className="grid items-start gap-[18px] lg:grid-cols-2" data-testid="intake-lines">
    <Card
      title={<StepTitle no={2}>Customer request</StepTitle>}
      subtitle={`Up to ${MAX_FILES} files. The Technical Office opens them and adds the cables.`}
      role="region"
      aria-label="Customer request"
    >
      <div className="space-y-3">
        {files.length > 0 && (
          <ul className="m-0 list-none divide-y divide-line p-0 text-sm" aria-label="Attached files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 py-2">
                <Paperclip className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 break-words font-semibold">{f.name}</span>
                <span className="shrink-0 text-[12px] text-muted">{formatBytes(f.size)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => onFiles(files.filter((_, j) => j !== i))}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {files.length < MAX_FILES && (
          <label className="eq-btn2 cursor-pointer !border-transparent !bg-tint focus-within:ring-2 focus-within:ring-brand-300">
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
      </div>
    </Card>
    <Card>
      <label className="eq-label">
        <span>Or paste the request</span>
        <textarea rows={4} className="eq-input" value={pasted} onChange={(e) => onPasted(e.target.value)} placeholder={'One per line, e.g. 4x240 Cu XLPE SWA PVC 0.6/1kV - 2 km'} />
      </label>
    </Card>
  </div>
);
