import React from 'react';
import { Play } from 'lucide-react';
import { ACTION_LABEL, type CostPreview, type FlowAction } from '../../services/quotationFlowApiService';
import { LoadingState } from '../ui/LoadingState';
import { clockTime } from './ToFlowModel';
import { COST_PREVIEW_LABEL, COST_PREVIEW_NOT_RUN, blockerItems, costingDoneState, warningItems, type PreviewProblem } from './CostPreviewModel';
import { CostPreviewRates, CostPreviewTable, type CostPreviewScrapEditing } from './CostPreviewTable';
import { useCostPreview } from './useCostPreview';

export interface CostPreviewPanelProps {
  preview: CostPreview | null;
  loading: boolean;
  error: string | null;
  onRun: () => void;
  /** Costing's scrap choice per BOM line; the table is read-only without it. */
  scrap?: CostPreviewScrapEditing;
  /** Why the last scrap choice was not saved. */
  scrapError?: string | null;
}

const ProblemList: React.FC<{ testId: string; title: string; tone: 'block' | 'warn'; items: PreviewProblem[] }> = ({ testId, title, tone, items }) => (
  <div
    className={`border-l-4 px-3 py-2 text-[13px] ${tone === 'block' ? 'border-[#f05335] bg-[#fff6f3]' : 'border-[#d4a017] bg-[#fffbeb]'}`}
    data-testid={testId}
  >
    <div className="font-semibold text-[#002f60]">{title}</div>
    <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700">
      {items.map((p) => (
        <li key={`${p.where}|${p.text}`}>
          <span className="font-semibold">{p.where}:</span> {p.text}
          {p.fix && <div className="text-[12px] text-slate-600">What to fix: {p.fix}</div>}
        </li>
      ))}
    </ul>
  </div>
);

/**
 * Costing's cost preview of a quotation: Run preview asks the server to run the Costing done checks and costing
 * without saving; the panel shows each cable's cost, the quotation total, the metal prices and exchange rates used,
 * what would stop Costing done (with what to fix) and, apart, what the costing only warns about.
 */
export const CostPreviewPanel: React.FC<CostPreviewPanelProps> = ({ preview, loading, error, onRun, scrap, scrapError }) => {
  const blockers = preview ? blockerItems(preview) : [];
  const warnings = preview ? warningItems(preview) : [];
  return (
    <section className="eq-panel space-y-3 p-4" aria-label="Cost preview" data-testid="cost-preview">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="eq-h2">Cost preview</h3>
          <p className="text-[12px] text-slate-500">
            Runs the Costing done checks and costing now, without saving anything.
            {preview ? ` Worked out at ${clockTime(preview.computedAt)}.` : ''}
          </p>
        </div>
        <button type="button" className="eq-btn2" onClick={onRun} disabled={loading} data-testid="cost-preview-run">
          <Play className="h-3.5 w-3.5" aria-hidden /> Run preview
        </button>
      </div>

      <p className="border-l-4 border-[#0050a2] bg-[#f4f8fc] px-3 py-2 text-[13px] font-semibold text-[#002f60]" data-testid="cost-preview-label">
        {COST_PREVIEW_LABEL}
      </p>

      {loading && <LoadingState inline text="Working out the cost…" />}
      {error && !loading && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert" data-testid="cost-preview-error">
          {error}
        </p>
      )}
      {!preview && !error && !loading && <p className="text-[13px] text-slate-500" data-testid="cost-preview-empty">{COST_PREVIEW_NOT_RUN}</p>}

      {preview && blockers.length > 0 && (
        <ProblemList testId="cost-preview-missing" tone="block" title="Costing done will refuse this quotation until this is fixed:" items={blockers} />
      )}
      {preview && warnings.length > 0 && (
        <ProblemList testId="cost-preview-warnings" tone="warn" title="Warnings (they do not stop Costing done):" items={warnings} />
      )}
      {scrapError && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert" data-testid="cost-preview-scrap-error">
          {scrapError}
        </p>
      )}
      {preview && preview.lines.length > 0 && <CostPreviewTable preview={preview} scrap={scrap} />}
      {preview && <CostPreviewRates preview={preview} />}
    </section>
  );
};

/** Costing done, under the preview: off only when the preview the server ran says Costing done would be refused. */
export const CostingDoneBar: React.FC<{ preview: CostPreview | null; actions: readonly FlowAction[]; onAction: (action: FlowAction) => void }> = ({
  preview,
  actions,
  onAction,
}) => {
  const state = costingDoneState(preview);
  return (
    <div className="eq-panel flex flex-wrap items-center gap-3 px-4 py-3" data-testid="costing-done-bar">
      {actions.map((a) => (
        <button key={a} type="button" className="eq-btn" onClick={() => onAction(a)} disabled={state.disabled} aria-describedby="costing-done-note">
          {ACTION_LABEL[a]}
        </button>
      ))}
      <span id="costing-done-note" className={`text-[13px] ${state.disabled ? 'font-semibold text-[#9a3412]' : 'text-slate-600'}`} data-testid="costing-done-note">
        {state.note}
      </span>
    </div>
  );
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
}> = ({ token, inquiryId, reloadKey, actions, onAction }) => {
  const { preview, loading, error, run, savingScrap, scrapError, saveScrap, saveDrumLength } = useCostPreview(token, inquiryId, reloadKey);
  return (
    <>
      <CostPreviewPanel
        preview={preview}
        loading={loading}
        error={error}
        onRun={() => void run()}
        scrap={{
          saving: savingScrap,
          onChange: (lineId, input) => void saveScrap(lineId, input),
          onDrumLength: (lineId, input) => void saveDrumLength(lineId, input),
        }}
        scrapError={scrapError}
      />
      <CostingDoneBar preview={preview} actions={actions} onAction={onAction} />
    </>
  );
};
