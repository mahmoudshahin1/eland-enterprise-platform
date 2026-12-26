import React, { useState } from 'react';
import { GitCompare } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { ROW_MENU_ITEM } from '../ui/RowMenu';
import { Badge } from '../ui/Badge';
import { cableLibraryApi, type QuotationLineMatch } from '../../services/cableLibraryApiService';
import { flowErrorMessage, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { RematchResults } from '../cable-build/RematchResults';
import { CableHistoryPanel } from '../cable-build/CableHistoryPanel';
import { matchTone } from '../cable-build/cableBuildFormat';

export interface TechQuoteRematchAllProps {
  token: string;
  inquiryId: string;
  canEdit: boolean;
  disabled?: boolean;
  /** Drawn as a choice of the "More" menu (the menu stays open behind the results window). */
  inMenu?: boolean;
  onChanged: (next: TechnicalQuotation, message: string) => void;
}

/** Toolbar button: rematch every cable of the quotation and show, per cable, its best matches and its history. */
export const TechQuoteRematchAll: React.FC<TechQuoteRematchAllProps> = ({ token, inquiryId, canEdit, disabled, inMenu, onChanged }) => {
  const [lines, setLines] = useState<QuotationLineMatch[] | null>(null);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rematchAll = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await cableLibraryApi.rematchQuotation(token, inquiryId);
      setLines(result);
      setOpenLine(result[0]?.lineId ?? null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The rematch did not go through.'));
      setLines([]);
    } finally {
      setBusy(false);
    }
  };

  const use = async (line: QuotationLineMatch, source: Parameters<typeof cableLibraryApi.useMatch>[3]) => {
    setBusy(true);
    setError(null);
    try {
      const next = await cableLibraryApi.useMatch(token, inquiryId, line.lineId, source);
      onChanged(next, `Line ${line.lineNumber} updated from the rematch.`);
      setLines(null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The match was not used.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={inMenu ? ROW_MENU_ITEM : 'eq-btn2 inline-flex items-center gap-1'} disabled={disabled || busy} onClick={() => void rematchAll()} data-testid="techquote-rematch-all">
        <GitCompare className="h-3.5 w-3.5" aria-hidden /> {busy && !lines ? 'Rematching…' : 'Rematch all'}
      </button>
      {lines && (
        <Modal open onClose={() => setLines(null)} title="Rematch all cables" widthClassName="max-w-5xl">
          <div className="space-y-2" data-testid="techquote-rematch-all-results">
            {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
            {lines.length === 0 && !error && <p className="text-[12px] text-slate-500">The quotation has no cables.</p>}
            {lines.map((l) => {
              const best = l.candidates[0];
              const isOpen = openLine === l.lineId;
              return (
                <div key={l.lineId} className="border border-line">
                  <button type="button" className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-[12px]" onClick={() => setOpenLine(isOpen ? null : l.lineId)} aria-expanded={isOpen}>
                    <span className="font-semibold text-ink">Line {l.lineNumber}</span>
                    <span className="flex-1 text-slate-700">{l.description}</span>
                    {best ? <Badge tone={matchTone(best.matchPercent)}>Best {best.matchPercent}%</Badge> : <Badge>No match</Badge>}
                    <span className="text-slate-500">Seen {l.history.timesSeen} time{l.history.timesSeen === 1 ? '' : 's'} before</span>
                  </button>
                  {isOpen && (
                    <div className="space-y-3 border-t border-line p-3">
                      <RematchResults
                        candidates={l.candidates}
                        busy={busy}
                        onUse={canEdit ? (c) => void use(l, { source: c.source, id: c.id }) : undefined}
                      />
                      <CableHistoryPanel history={l.history} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </>
  );
};
