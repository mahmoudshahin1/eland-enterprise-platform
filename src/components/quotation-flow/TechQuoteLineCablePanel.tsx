import React, { useEffect, useRef, useState } from 'react';
import { cableLibraryApi, type QuotationLineMatch, type TechnicalLineWithSpec } from '../../services/cableLibraryApiService';
import { flowErrorMessage, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { CableSpecForm, paramsFromDraft, specDraftFrom, type CableSpecDraft } from '../cable-build/CableSpecForm';
import { RematchResults } from '../cable-build/RematchResults';
import { CableHistoryPanel } from '../cable-build/CableHistoryPanel';
import { paramPairs } from '../cable-build/cableBuildFormat';

export interface TechQuoteLineCablePanelProps {
  token: string;
  inquiryId: string;
  line: TechnicalLine;
  canEdit: boolean;
  /** Rematch and the cable history are for the Technical Office only (other roles only read the specs). Off unless set. */
  canRematch?: boolean;
  onChanged: (next: TechnicalQuotation, message: string) => void;
}

/**
 * Under an opened cable row: the custom cable's specs (diameter and weight feed the drums), Rematch this
 * cable with % and differences, "Use this", and the cable's history.
 */
export const TechQuoteLineCablePanel: React.FC<TechQuoteLineCablePanelProps> = ({ token, inquiryId, line, canEdit, canRematch = false, onChanged }) => {
  const spec = (line as TechnicalLineWithSpec).spec ?? null;
  const [draft, setDraft] = useState<CableSpecDraft>(() => specDraftFrom(spec?.params));
  // The colour can also be set in the grid. When the stored colour changes from outside, the draft takes it,
  // so a later "Save specs" never puts the old colour back.
  const storedColour = specDraftFrom(spec?.params).colour ?? '';
  const seenColour = useRef(storedColour);
  useEffect(() => {
    if (storedColour === seenColour.current) return;
    seenColour.current = storedColour;
    setDraft((current) => {
      const next = { ...current };
      if (storedColour) next.colour = storedColour;
      else delete next.colour;
      return next;
    });
  }, [storedColour]);
  const [tolerance, setTolerance] = useState(line.cableTolerancePercent == null ? '' : String(line.cableTolerancePercent));
  const [match, setMatch] = useState<QuotationLineMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editSpecs = canEdit && Boolean(line.isCustom);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  const rematch = () =>
    run(async () => {
      const [result] = await cableLibraryApi.rematchQuotation(token, inquiryId, line.id);
      setMatch(result ?? null);
    }, 'The rematch did not go through.');

  const save = () =>
    run(async () => {
      const next = await cableLibraryApi.saveLineSpec(token, inquiryId, line.id, {
        params: paramsFromDraft(draft),
        tolerancePercent: tolerance.trim() === '' ? null : Number(tolerance),
      });
      onChanged(next, `Cable specs saved for line ${line.lineNumber}.`);
    }, 'The specs were not saved.');

  return (
    <div className="space-y-3 border-t border-[#e3ebf4] pt-2 text-[12px]" data-testid="techquote-line-cable-panel">
      {editSpecs ? (
        <div className="space-y-2">
          <div className="font-semibold text-[#002f60]">
            Cable specs{spec?.fileName ? ` · read from ${spec.fileName}` : ''}
            {spec?.matchedFrom?.reference ? ` · from ${spec.matchedFrom.reference}` : ''}
          </div>
          <CableSpecForm draft={draft} onChange={setDraft} tolerance={tolerance} onToleranceChange={setTolerance} disabled={busy} />
          <button type="button" className="eq-btn" disabled={busy} onClick={() => void save()} data-testid="techquote-save-specs">
            Save specs
          </button>
        </div>
      ) : spec && paramPairs(spec.params).length > 0 ? (
        <div className="text-slate-600">Specs: {paramPairs(spec.params).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
      ) : null}
      {canRematch && (
        <div className="flex items-center gap-2">
          <button type="button" className="eq-btn2" disabled={busy} onClick={() => void rematch()} data-testid="techquote-rematch-line">
            {busy && !match ? 'Rematching…' : 'Rematch this cable'}
          </button>
          {match && <span className="text-slate-500">Matched as: {paramPairs(match.params).map(([k, v]) => `${k} ${v}`).join(' · ') || match.description}</span>}
        </div>
      )}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>}
      {match && (
        <>
          <RematchResults
            candidates={match.candidates}
            busy={busy}
            onUse={
              canEdit
                ? (c) =>
                    void run(async () => {
                      const next = await cableLibraryApi.useMatch(token, inquiryId, line.id, { source: c.source, id: c.id, matchPercent: c.matchPercent });
                      setMatch(null);
                      onChanged(next, `Line ${line.lineNumber} now uses ${c.reference || c.materialNumber || 'the chosen cable'}.`);
                    }, 'The match was not used.')
                : undefined
            }
          />
          <div>
            <h4 className="mb-1 font-semibold uppercase text-slate-500">Cable history</h4>
            <CableHistoryPanel history={match.history} />
          </div>
        </>
      )}
    </div>
  );
};
