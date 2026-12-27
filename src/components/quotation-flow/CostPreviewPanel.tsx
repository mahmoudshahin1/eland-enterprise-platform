import React from 'react';
import { createPortal } from 'react-dom';
import { Calculator } from 'lucide-react';
import { ACTION_LABEL, type CostPreview, type FlowAction, type FreightInput } from '../../services/quotationFlowApiService';
import { LoadingState } from '../ui/LoadingState';
import { clockTime } from './ToFlowModel';
import { COST_PREVIEW_LABEL, COST_PREVIEW_NOT_RUN, COST_PREVIEW_STALE, blockerItems, costingDoneState, warningItems, type PreviewProblem } from './CostPreviewModel';
import { CostPreviewRateStrip } from './CostPreviewRateStrip';
import { CostPreviewTable, type CostPreviewScrapEditing } from './CostPreviewTable';
import { CostPreviewFreightLine } from './CostPreviewFreightLine';
import { CostPreviewTermsLine, type CostingTermsInput } from './CostPreviewTermsLine';
import { MissingPricesPanel, type CostPreviewPricing } from './CostPreviewPriceEntry';
import { useCostPreview } from './useCostPreview';

export interface CostPreviewPanelProps {
  preview: CostPreview | null;
  loading: boolean;
  error: string | null;
  /** Something changed since the figures were worked out. */
  stale?: boolean;
  onRun: () => void;
  /** Costing's scrap choice per BOM line; the table is read-only without it. */
  scrap?: CostPreviewScrapEditing;
  /** Why the last scrap choice was not saved. */
  scrapError?: string | null;
  /** Entering missing prices from here; the prices are read-only without it. */
  pricing?: CostPreviewPricing;
  /** Saves the freight of the quotation; it is read only without it. */
  onFreight?: (input: FreightInput) => Promise<boolean>;
  onTerms?: (input: CostingTermsInput) => Promise<boolean>;
  /** Why the last price was not saved, or what was saved but not approved. */
  priceMessage?: string | null;
  /** The page header: Calculate is drawn there instead of on the panel. */
  headerSlot?: HTMLElement | null;
}

const ProblemList: React.FC<{ testId: string; title: string; tone: 'block' | 'warn'; items: PreviewProblem[] }> = ({ testId, title, tone, items }) => (
  <div
    className={`border-l-4 px-3 py-2 text-[13px] ${tone === 'block' ? 'border-accent-500 bg-accent-50' : 'border-warning-500 bg-warning-50'}`}
    data-testid={testId}
  >
    <div className="font-semibold text-ink">{title}</div>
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
 * Costing's cost preview of a quotation, worked out by the server without saving: the metal prices and exchange rates
 * on top, what would stop Costing done (with what to fix) and, apart, what the costing only warns about, then each
 * cable's cost with its BOM and the quotation total. Calculate works it out again.
 */
export const CostPreviewPanel: React.FC<CostPreviewPanelProps> = ({ preview, loading, error, stale, onRun, scrap, scrapError, pricing, priceMessage, onFreight, onTerms, headerSlot }) => {
  const calculate = (
    <button type="button" className="eq-btn2" onClick={onRun} disabled={loading} data-testid="cost-preview-run">
      <Calculator className="h-3.5 w-3.5" aria-hidden /> Calculate
    </button>
  );
  const blockers = preview ? blockerItems(preview) : [];
  const warnings = preview ? warningItems(preview) : [];
  return (
    <section className="eq-panel space-y-3 p-4" aria-label="Cost preview" data-testid="cost-preview">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="eq-h2">Cost preview</h3>
          <p className="text-[12px] text-slate-500">
            The Costing done checks and costing, without saving anything.
            {preview ? ` Worked out at ${clockTime(preview.computedAt)}.` : ''}
          </p>
        </div>
        {headerSlot ? createPortal(calculate, headerSlot) : calculate}
      </div>

      <p className="border-l-4 border-brand-500 bg-brand-surface px-3 py-2 text-[13px] font-semibold text-ink" data-testid="cost-preview-label">
        {COST_PREVIEW_LABEL}
      </p>

      {stale && !loading && (
        <p className="border-l-4 border-warning-500 bg-warning-50 px-3 py-2 text-[13px] font-semibold text-ink" role="status" data-testid="cost-preview-stale">
          {COST_PREVIEW_STALE}
        </p>
      )}
      {preview?.rates && <CostPreviewRateStrip rates={preview.rates} />}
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
      {priceMessage && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert" data-testid="cost-preview-price-message">
          {priceMessage}
        </p>
      )}
      {preview && pricing && <MissingPricesPanel preview={preview} pricing={pricing} />}
      {preview && preview.lines.length > 0 && <CostPreviewTable preview={preview} scrap={scrap} pricing={pricing} />}
      {preview?.freight && preview.lines.length > 0 && <CostPreviewFreightLine key={`${preview.freight.entered?.enteredAt ?? ''}|${preview.freight.containers.map((c) => `${c.type}${c.count}`).join()}`} preview={preview} freight={preview.freight} saving={Boolean(pricing?.saving || loading)} onSave={onFreight} />}
      {preview?.freight?.terms && preview.lines.length > 0 && <CostPreviewTermsLine key={JSON.stringify(preview.freight.terms)} currency={preview.freight.currency} terms={preview.freight.terms} saving={Boolean(pricing?.saving || loading)} onSave={onTerms} />}
    </section>
  );
};

/** Costing done: never off; with it, what the server would refuse and what is only an alarm. In the page header when slots are given. */
export const CostingDoneBar: React.FC<{
  preview: CostPreview | null;
  actions: readonly FlowAction[];
  onAction: (action: FlowAction) => void;
  headerSlot?: HTMLElement | null;
  noteSlot?: HTMLElement | null;
}> = ({ preview, actions, onAction, headerSlot, noteSlot }) => {
  const state = costingDoneState(preview);
  const note = (
    <span id="costing-done-note" className={`text-[13px] ${state.refused ? 'font-semibold text-accent-700' : 'text-slate-600'}`} data-testid="costing-done-note">
      {state.note}
    </span>
  );
  const bar = (
    <div className={headerSlot ? 'contents' : 'eq-panel flex flex-wrap items-center gap-3 px-4 py-3'} data-testid="costing-done-bar">
      {actions.map((a) => (
        <button key={a} type="button" className="eq-btn" onClick={() => onAction(a)} disabled={state.disabled} aria-describedby="costing-done-note">
          {ACTION_LABEL[a]}
        </button>
      ))}
      {!noteSlot && note}
    </div>
  );
  return (
    <>
      {headerSlot ? createPortal(bar, headerSlot) : bar}
      {noteSlot && createPortal(note, noteSlot)}
    </>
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
  /** Moves when a change to the quotation arrives by itself (live refresh). */
  changeKey?: number;
  actions: readonly FlowAction[];
  onAction: (action: FlowAction) => void;
  headerSlot?: HTMLElement | null;
  noteSlot?: HTMLElement | null;
}> = ({ token, inquiryId, reloadKey, changeKey, actions, onAction, headerSlot, noteSlot }) => {
  const { preview, loading, error, stale, run, savingScrap, scrapError, saveScrap, saveDrumLength, savingPrice, priceMessage, typePrices, decidePrice, typeDrumPrice, askForPrices, saveFreight, saveTerms } = useCostPreview(token, inquiryId, reloadKey, changeKey);
  return (
    <>
      <CostPreviewPanel
        preview={preview}
        loading={loading}
        error={error}
        stale={stale}
        onRun={() => void run()}
        scrap={{
          saving: savingScrap,
          onChange: (lineId, input) => void saveScrap(lineId, input),
          onDrumLength: (lineId, input) => void saveDrumLength(lineId, input),
        }}
        scrapError={scrapError}
        pricing={preview?.priceEntry ? { entry: preview.priceEntry, saving: savingPrice || loading, onType: typePrices, onDecide: decidePrice, onDrum: typeDrumPrice, onAsk: askForPrices } : undefined}
        priceMessage={priceMessage}
        onFreight={saveFreight}
        onTerms={saveTerms}
        headerSlot={headerSlot}
      />
      <CostingDoneBar preview={preview} actions={actions} onAction={onAction} headerSlot={headerSlot} noteSlot={noteSlot} />
    </>
  );
};
