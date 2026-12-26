import React, { useState } from 'react';
import { Library, Paperclip, Sparkles, X } from 'lucide-react';
import type { IntakePreviewDto, IntakeProposalDto } from '../../../services/rfqIntakeApiService';
import { CableSearchSelectModal } from '../../common/CableSearchSelectModal';
import { IntakeProposalsTable } from './IntakeProposalsTable';
import { exactMaterialNumberLines, type CatalogPick, type LineChoice } from './newQuotationModel';

const MAX_FILES = 5;

interface Props {
  files: File[];
  onFiles: (next: File[]) => void;
  pasted: string;
  onPasted: (text: string) => void;
  preview: IntakePreviewDto | null;
  /** Every line of the draft: the agent's, then the ones picked in the catalog. Default: the agent's lines. */
  lines?: IntakeProposalDto[];
  /** Says which picked cables were already on the list, else null. */
  catalogNotice?: string | null;
  /** Adds cables picked in the catalog as lines; without it the section offers no catalog. */
  onAddFromCatalog?: (picks: CatalogPick[]) => void;
  choices: Record<number, LineChoice>;
  onChoice: (lineNo: number, patch: Partial<LineChoice>) => void;
  /** Chooses every line whose file names a material number of the library; without it the button is not shown. */
  onAcceptExact?: () => void;
  reading: boolean;
  disabled: boolean;
  onRead: () => void;
}

function summaryText(preview: IntakePreviewDto): string {
  const s = preview.summary;
  return `Read ${s.total} line${s.total === 1 ? '' : 's'}: ${s.exists} exist, ${s.close} close, ${s.newDesign} new design, ${s.needsInfo} need information. Nothing is chosen yet: press Use this on a proposed cable.`;
}

/**
 * Section 2 of New Quotation: attach or paste the customer's request. That is all Sales must do; the cable lines are
 * optional and closed: let the agent read them, or add cables straight from the catalog (B2), then confirm each quantity.
 */
export const NewQuotationLinesSection: React.FC<Props> = ({
  files,
  onFiles,
  pasted,
  onPasted,
  preview,
  lines = preview?.proposals ?? [],
  catalogNotice = null,
  onAddFromCatalog,
  choices,
  onChoice,
  onAcceptExact,
  reading,
  disabled,
  onRead,
}) => {
  const nothingToRead = files.length === 0 && !pasted.trim();
  const exactCount = exactMaterialNumberLines(lines).length;
  const [catalogOpen, setCatalogOpen] = useState(false);
  const pick = (items: Array<{ cableCode?: string; itemDescription: string }>) =>
    onAddFromCatalog?.(items.map((i) => ({ cableCode: i.cableCode ?? '', itemDescription: i.itemDescription })));
  return (
    <section className="eq-card p-4 space-y-4" aria-labelledby="intake-lines-title" data-testid="intake-lines">
      <h2 id="intake-lines-title" className="eq-h2 text-brand-500">2 · Customer request</h2>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {files.map((f, i) => (
          <span key={`${f.name}-${i}`} className="flex items-center gap-2 border border-line-strong px-2.5 py-1.5">
            <Paperclip className="h-3.5 w-3.5 text-muted" aria-hidden />
            {f.name}
            <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onFiles(files.filter((_, j) => j !== i))} className="text-brand-500">
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        ))}
        {files.length < MAX_FILES && (
          <label className="cursor-pointer border border-dashed border-brand-500 px-2.5 py-1.5 text-brand-500 hover:bg-brand-50">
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
        <textarea rows={3} className="eq-input" value={pasted} onChange={(e) => onPasted(e.target.value)} placeholder={'One per line, e.g. 4x240 Cu XLPE SWA PVC 0.6/1kV - 2 km'} />
      </label>

      <details className="border border-line" data-testid="intake-optional-lines">
        <summary className="cursor-pointer bg-brand-surface px-3 py-2 text-sm font-semibold text-brand-500">Add the cable lines yourself (optional)</summary>
        <div className="space-y-4 p-3">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="eq-btn" disabled={disabled || nothingToRead} onClick={onRead} title={nothingToRead ? 'Attach a BOQ or paste cable lines first.' : undefined}>
              <Sparkles className="h-4 w-4" aria-hidden />
              {reading ? 'Reading…' : preview ? 'Read again' : 'Read with agent'}
            </button>
            {onAddFromCatalog && (
              <button type="button" className="eq-btn2" disabled={disabled} onClick={() => setCatalogOpen(true)} data-testid="intake-add-from-catalog">
                <Library className="h-4 w-4" aria-hidden />
                Add from catalog
              </button>
            )}
            <span className="text-[12px] text-slate-500">The agent reads Excel, CSV and text files.</span>
          </div>

          {preview && (
            <p className="m-0 border-l-4 border-brand-500 bg-brand-surface px-3 py-2 text-sm text-ink" role="status">
              {summaryText(preview)}
            </p>
          )}
          {preview?.warnings.length ? (
            <ul className="m-0 pl-5 text-sm text-accent-700">
              {preview.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}

          {catalogNotice && (
            <p className="m-0 text-sm text-brand-700" role="status">
              {catalogNotice}
            </p>
          )}

          {onAcceptExact && exactCount > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="eq-btn3" data-testid="intake-accept-exact" onClick={onAcceptExact}>
                Accept all exact material-number matches ({exactCount})
              </button>
              <span className="text-[12px] text-slate-600">Takes only the lines whose file names a material number of the library. Every other proposal stays for you to choose.</span>
            </div>
          )}

          {lines.length > 0 ? (
            <IntakeProposalsTable proposals={lines} choices={choices} onChange={onChoice} />
          ) : (
            <div className="border border-dashed border-line px-4 py-8 text-center text-sm text-slate-600" data-testid="intake-lines-empty">
              {preview ? 'The agent found no cable lines. Check the file or paste the lines.' : 'No lines yet. Attach the BOQ or paste the lines, then read them with the agent.'}
              {onAddFromCatalog ? ' Or add cables from the catalog.' : ''}
            </div>
          )}
        </div>
      </details>

      {onAddFromCatalog && (
        <CableSearchSelectModal
          isOpen={catalogOpen}
          onClose={() => setCatalogOpen(false)}
          title="Add cables from the catalog"
          targetNoun="quotation"
          onSelectItem={(item) => pick([item])}
          onSelectMany={(items) => pick(items)}
        />
      )}
    </section>
  );
};
