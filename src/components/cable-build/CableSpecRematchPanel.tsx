import React, { useState } from 'react';
import { cableLibraryApi, type CableLibraryRequestContext, type CableMatchResult } from '../../services/cableLibraryApiService';
import { flowErrorMessage } from '../../services/quotationFlowApiService';
import type { CableParams } from '../../domain/cableLibrary/cableParameters';
import type { RematchCandidate } from '../../domain/cableLibrary/cableRematch';
import { CableSpecForm, paramsFromDraft, type CableSpecDraft } from './CableSpecForm';
import { RematchResults } from './RematchResults';
import { CableHistoryPanel } from './CableHistoryPanel';

export interface CableSpecRematchPanelProps {
  token: string;
  draft: CableSpecDraft;
  onDraftChange: (next: CableSpecDraft) => void;
  tolerance?: string;
  onToleranceChange?: (value: string) => void;
  /** Library context: the quotation (its customer's cables, its own versions left out) or requests to leave out. */
  context?: CableLibraryRequestContext;
  onUse: (candidate: RematchCandidate, params: CableParams) => void;
  /** "Keep as new cable" / "Build new" with the typed specs. */
  newLabel: string;
  onNew: (params: CableParams) => void;
  busy?: boolean;
}

/** Enter specs (tolerance included), Rematch with % and differences, the cable's history, then Use this or keep it new. */
export const CableSpecRematchPanel: React.FC<CableSpecRematchPanelProps> = ({ token, draft, onDraftChange, tolerance, onToleranceChange, context, onUse, newLabel, onNew, busy }) => {
  const [result, setResult] = useState<CableMatchResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const params = paramsFromDraft(draft);
  const empty = Object.keys(params).length === 0;

  const rematch = async () => {
    setRunning(true);
    setError(null);
    try {
      const [first] = await cableLibraryApi.rematch(token, [{ params }], context);
      setResult(first ?? null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The rematch did not go through.'));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="cable-spec-rematch">
      <CableSpecForm draft={draft} onChange={onDraftChange} tolerance={tolerance} onToleranceChange={onToleranceChange} disabled={busy} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="eq-btn" disabled={empty || running || busy} onClick={() => void rematch()} data-testid="cable-rematch">
          {running ? 'Rematching…' : 'Rematch'}
        </button>
        <button type="button" className="eq-btn2" disabled={empty || busy} onClick={() => onNew(params)} data-testid="cable-keep-new">
          {newLabel}
        </button>
        {empty && <span className="text-[12px] text-slate-500">Enter at least the cores and size, or the conductor and voltage.</span>}
      </div>
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
      {result && (
        <div className="space-y-3">
          <RematchResults candidates={result.candidates} busy={busy} onUse={(c) => onUse(c, params)} />
          <div>
            <h4 className="mb-1 text-[12px] font-semibold uppercase text-slate-500">Cable history</h4>
            <CableHistoryPanel history={result.history} />
          </div>
        </div>
      )}
    </div>
  );
};
