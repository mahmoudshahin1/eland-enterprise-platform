import React from 'react';
import { RefreshCw } from 'lucide-react';
import { ACTION_LABEL, type CostPreview, type CostPreviewLine, type FlowAction } from '../../services/quotationFlowApiService';
import { clockTime } from './ToFlowModel';
import {
  COST_PART_COLUMNS,
  COST_PREVIEW_LABEL,
  blockerLines,
  metalText,
  metres,
  money,
  perMetre,
  rateText,
  totalCaption,
} from './CostPreviewModel';
import { useCostPreview } from './useCostPreview';

export interface CostPreviewPanelProps {
  preview: CostPreview | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

const COLUMN_COUNT = 5 + COST_PART_COLUMNS.length;

const LineRow: React.FC<{ line: CostPreviewLine }> = ({ line }) => (
  <tr className="border-t border-[#ccdcec] align-top" data-testid={`cost-preview-line-${line.lineNumber}`}>
    <td className="px-2 py-1.5 tabular-nums">{line.lineNumber}</td>
    <td className="px-2 py-1.5">
      <div className="font-semibold text-[#002f60]">{line.materialNumber ?? 'No cable chosen'}</div>
      {line.description && <div className="max-w-[16rem] truncate text-[12px] text-slate-500" title={line.description}>{line.description}</div>}
    </td>
    <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
      {metres(line.metres)}
      <div className="text-[12px] text-slate-500">{line.drums === 1 ? '1 drum' : `${line.drums} drums`}</div>
    </td>
    {line.parts ? (
      <>
        {COST_PART_COLUMNS.map((c) => (
          <td key={c.key} className="px-2 py-1.5 text-right tabular-nums">{money(line.parts![c.key])}</td>
        ))}
        <td className="px-2 py-1.5 text-right tabular-nums">{perMetre(line.costPerMetre)}</td>
        <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-[#002f60]">{money(line.lineTotal)}</td>
      </>
    ) : (
      <td colSpan={COST_PART_COLUMNS.length + 2} className="px-2 py-1.5 text-[13px] text-[#9a3412]" data-testid="cost-preview-line-blocker">
        Cannot be costed: {line.blocker}
      </td>
    )}
  </tr>
);

/**
 * Costing's cost preview of a quotation: each cable with its cost per metre, line total and the parts of it, the
 * quotation total, the metal prices and exchange rates used, and what would stop Costing done. Read-only.
 */
export const CostPreviewPanel: React.FC<CostPreviewPanelProps> = ({ preview, loading, error, onRefresh }) => {
  const blockers = preview ? blockerLines(preview) : [];
  return (
    <section className="eq-panel space-y-3 p-4" aria-label="Cost preview" data-testid="cost-preview">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="eq-h2">Cost preview</h3>
          <p className="text-[12px] text-slate-500">
            Worked out now with the same costing Costing done uses.
            {preview ? ` Computed at ${clockTime(preview.computedAt)}.` : ''}
          </p>
        </div>
        <button type="button" className="eq-btn2" onClick={onRefresh} disabled={loading} data-testid="cost-preview-refresh">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh preview
        </button>
      </div>

      <p className="border-l-4 border-[#0050a2] bg-[#f4f8fc] px-3 py-2 text-[13px] font-semibold text-[#002f60]" data-testid="cost-preview-label">
        {COST_PREVIEW_LABEL}
      </p>

      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">
          {error}
        </p>
      )}
      {!preview && !error && <p className="text-[13px] text-slate-500">{loading ? 'Working out the cost…' : 'No preview yet.'}</p>}

      {preview && blockers.length > 0 && (
        <div className="border-l-4 border-[#f05335] bg-[#fff6f3] px-3 py-2 text-[13px]" data-testid="cost-preview-missing">
          <div className="font-semibold text-[#002f60]">Costing done will refuse this quotation until this is fixed:</div>
          <ul className="mt-1 list-disc pl-5 text-slate-700">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}

      {preview && preview.lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-[13px]" data-testid="cost-preview-table">
            <caption className="sr-only">Cost of each cable{preview.currency ? ` in ${preview.currency}` : ''}</caption>
            <thead>
              <tr className="text-left text-[11px] uppercase text-slate-500">
                <th className="px-2 py-1">Line</th>
                <th className="px-2 py-1">Cable</th>
                <th className="px-2 py-1 text-right">Quantity</th>
                {COST_PART_COLUMNS.map((c) => (
                  <th key={c.key} className="px-2 py-1 text-right">{c.title}</th>
                ))}
                <th className="px-2 py-1 text-right">Cost per metre</th>
                <th className="px-2 py-1 text-right">Line total</th>
              </tr>
            </thead>
            <tbody>
              {preview.lines.map((line) => (
                <LineRow key={line.lineNumber} line={line} />
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[#0050a2]" data-testid="cost-preview-total">
                <td colSpan={COLUMN_COUNT - 1} className="px-2 py-2 text-right font-semibold text-[#002f60]">{totalCaption(preview)}</td>
                <td className="px-2 py-2 text-right text-[15px] font-bold tabular-nums text-[#002f60]">
                  {money(preview.total)}
                  {preview.currency && preview.total !== null && <span className="ml-1 text-[12px] font-semibold">{preview.currency}</span>}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {preview && (preview.metals.length > 0 || preview.exchangeRates.length > 0) && (
        <div className="grid gap-3 text-[13px] md:grid-cols-2" data-testid="cost-preview-rates">
          {preview.metals.length > 0 && (
            <div>
              <h4 className="font-semibold text-[#002f60]">Metal prices</h4>
              <ul className="text-slate-700">
                {preview.metals.map((m) => (
                  <li key={m.metal}>{metalText(m)}</li>
                ))}
              </ul>
            </div>
          )}
          {preview.exchangeRates.length > 0 && (
            <div>
              <h4 className="font-semibold text-[#002f60]">Exchange rates</h4>
              <ul className="text-slate-700">
                {preview.exchangeRates.map((r) => (
                  <li key={r.currency}>{rateText(r)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

/** Loads and shows the cost preview of the quotation open in the Costing box. */
export const CostPreviewSection: React.FC<{ token: string; inquiryId: string; reloadKey?: number }> = ({ token, inquiryId, reloadKey }) => {
  const { preview, loading, error, refresh } = useCostPreview(token, inquiryId, reloadKey);
  return <CostPreviewPanel preview={preview} loading={loading} error={error} onRefresh={() => void refresh()} />;
};

/**
 * The end of the Costing box for a quotation Costing can finish: the cost preview, then the Costing done button
 * (after the technical view above it), so the order on screen is the Technical Office's work, the cost, the step.
 */
export const CostPreviewAndFinish: React.FC<{
  token: string;
  inquiryId: string;
  reloadKey?: number;
  actions: readonly FlowAction[];
  onAction: (action: FlowAction) => void;
}> = ({ token, inquiryId, reloadKey, actions, onAction }) => (
  <>
    <CostPreviewSection token={token} inquiryId={inquiryId} reloadKey={reloadKey} />
    <div className="eq-panel flex flex-wrap items-center gap-3 px-4 py-3" data-testid="costing-done-bar">
      {actions.map((a) => (
        <button key={a} type="button" className="eq-btn" onClick={() => onAction(a)}>
          {ACTION_LABEL[a]}
        </button>
      ))}
      <span className="text-[13px] text-slate-600">Costing done builds the cutting and drum plans, locks this costing and sends the quotation back to Sales.</span>
    </div>
  </>
);
