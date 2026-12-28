import React, { useState } from 'react';
import type { BomScrapInput, CostPreview, CostPreviewLine, DrumStandardLengthInput } from '../../services/quotationFlowApiService';
import { BOM_OPEN_UP_TO, COST_PART_COLUMNS, metres, money, totalCaption } from './CostPreviewModel';
import { CostPreviewBom } from './CostPreviewBom';
import type { CostPreviewPricing } from './CostPreviewPriceEntry';

/** Line, cable, quantity, the parts, cost per km, line total. */
const COLUMN_COUNT = 5 + COST_PART_COLUMNS.length;

/** Costing's scrap choice per BOM line (absent: the table is read-only). */
export interface CostPreviewScrapEditing {
  saving: boolean;
  onChange: (lineId: string, input: BomScrapInput) => void;
  /** Saves the standard production length of one drum row of a cable line. */
  onDrumLength?: (lineId: string, input: DrumStandardLengthInput) => void;
}

const LineRow: React.FC<{ line: CostPreviewLine; bomOpen?: boolean; onToggleBom?: () => void; unit: string }> = ({ line, bomOpen, onToggleBom, unit }) => (
  <tr className="border-t border-line align-top" data-testid={`cost-preview-line-${line.lineNumber}`}>
    <td data-label="Line" className="px-2 py-1.5 tabular-nums">{line.lineNumber}</td>
    <td className="px-2 py-1.5">
      <div className="font-semibold text-ink">{line.materialNumber ?? 'No cable chosen'}</div>
      {line.description && <div className="max-w-[16rem] truncate text-[12px] text-slate-500" title={line.description}>{line.description}</div>}
      {onToggleBom && (
        <button
          type="button"
          className="mt-0.5 text-[12px] font-semibold text-brand-500 underline"
          aria-expanded={Boolean(bomOpen)}
          onClick={onToggleBom}
          data-testid={`cost-preview-bom-toggle-${line.lineNumber}`}
        >
          {bomOpen ? 'Hide BOM' : 'Show BOM'}
        </button>
      )}
    </td>
    <td data-label="Quantity" className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
      {metres(line.metres)}
      <div className="text-[12px] text-slate-500">{line.drums === 1 ? '1 drum' : `${line.drums} drums`}</div>
    </td>
    {line.parts ? (
      <>
        {COST_PART_COLUMNS.map((c) => (
          <td key={c.key} data-label={c.title} className="px-2 py-1.5 text-right tabular-nums">{money(line.parts![c.key])}</td>
        ))}
        <td data-label={`Cost per km${unit}`} className="px-2 py-1.5 text-right tabular-nums">{money(line.costPerKm)}</td>
        <td data-label={`Line total${unit}`} className="px-2 py-1.5 text-right font-semibold tabular-nums text-ink">{money(line.lineTotal)}</td>
      </>
    ) : (
      <td colSpan={COST_PART_COLUMNS.length + 2} className="px-2 py-1.5 text-[13px] text-accent-700" data-testid="cost-preview-line-blocker">
        {line.blocker ? `Cannot be costed: ${line.blocker}` : `Not costed: ${line.notCosted}`}
      </td>
    )}
  </tr>
);

/** Each cable with the parts of its cost, its cost per km and line total, and the quotation total. */
export const CostPreviewTable: React.FC<{ preview: CostPreview; scrap?: CostPreviewScrapEditing; pricing?: CostPreviewPricing }> = ({ preview, scrap, pricing }) => {
  const unit = preview.currency ? ` (${preview.currency})` : '';
  // Open by default for a short quotation; what Costing opened or closed by hand is kept when it is calculated again.
  const [byHand, setByHand] = useState<Readonly<Record<number, boolean>>>({});
  const withBom = preview.lines.filter((l) => l.bom && l.bom.length > 0).map((l) => l.lineNumber);
  const isOpen = (n: number) => byHand[n] ?? preview.lines.length <= BOM_OPEN_UP_TO;
  const allOpen = withBom.every(isOpen);
  return (
    <div className="space-y-2">
      {withBom.length > 1 && (
        <button
          type="button"
          className="text-[13px] font-semibold text-brand-500 underline"
          onClick={() => setByHand(Object.fromEntries(withBom.map((n) => [n, !allOpen])))}
          data-testid="cost-preview-bom-all"
        >
          {allOpen ? 'Close all BOMs' : 'Open all BOMs'}
        </button>
      )}
      {/* On a phone each cable, BOM material and drum is a list of "name: value" lines: no figure is off the screen. */}
      <div className="eq-stack-phone eq-stack-plain overflow-x-auto">
      <table className="w-full min-w-[60rem] text-[13px] max-sm:!block max-sm:!min-w-0 max-sm:[&_td]:!px-0" data-testid="cost-preview-table">
        <caption className="sr-only">Cost of each cable{preview.currency ? ` in ${preview.currency}` : ''}</caption>
        <thead>
          <tr className="text-left text-[11px] text-slate-500">
            <th className="px-2 py-1">Line</th>
            <th className="px-2 py-1">Cable</th>
            <th className="px-2 py-1 text-right">Quantity</th>
            {COST_PART_COLUMNS.map((c) => (
              <th key={c.key} className="px-2 py-1 text-right">{c.title}</th>
            ))}
            <th className="px-2 py-1 text-right">Cost per km{unit}</th>
            <th className="px-2 py-1 text-right">Line total{unit}</th>
          </tr>
        </thead>
        <tbody>
          {preview.lines.map((line) => {
            const hasBom = Boolean(line.bom && line.bom.length > 0);
            const open = hasBom && isOpen(line.lineNumber);
            const editable = Boolean(scrap && line.lineId && line.bomCosted !== false);
            return (
              <React.Fragment key={line.lineNumber}>
                <LineRow unit={unit} line={line} bomOpen={open} onToggleBom={hasBom ? () => setByHand((prev) => ({ ...prev, [line.lineNumber]: !open })) : undefined} />
                {open && (
                  <tr>
                    <td colSpan={COLUMN_COUNT}>
                      <CostPreviewBom
                        line={line}
                        rules={preview.scrapRules ?? []}
                        saving={Boolean(scrap?.saving)}
                        pricing={pricing}
                        onChange={editable ? (input) => scrap!.onChange(line.lineId!, input) : undefined}
                        onDrumLength={editable && scrap!.onDrumLength ? (input) => scrap!.onDrumLength!(line.lineId!, input) : undefined}
                      />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
        <tfoot className="max-sm:!block">
          <tr className="border-t-2 border-brand-500" data-testid="cost-preview-total">
            <td colSpan={COLUMN_COUNT - 1} className="px-2 py-2 text-right font-semibold text-ink">{totalCaption(preview)}</td>
            <td className="px-2 py-2 text-right text-[15px] font-bold tabular-nums text-ink">
              {money(preview.total)}
              {preview.currency && preview.total !== null && <span className="ml-1 text-[12px] font-semibold">{preview.currency}</span>}
            </td>
          </tr>
        </tfoot>
      </table>
      </div>
    </div>
  );
};
