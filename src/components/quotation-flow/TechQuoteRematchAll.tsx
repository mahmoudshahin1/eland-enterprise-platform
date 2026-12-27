import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, ChevronDown, GitCompare } from 'lucide-react';
import { TechQuoteCableSection } from './TechQuoteCableSection';
import { Modal, WINDOW_PHONE_LIST } from '../ui/Modal';
import { ROW_MENU_ITEM } from '../ui/RowMenu';
import { Badge } from '../ui/Badge';
import { cableLibraryApi, type QuotationLineMatch } from '../../services/cableLibraryApiService';
import { flowErrorMessage, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { RematchResults } from '../cable-build/RematchResults';
import { matchTone } from '../cable-build/cableBuildFormat';

export interface TechQuoteRematchAllProps {
  token: string;
  inquiryId: string;
  canEdit: boolean;
  disabled?: boolean;
  /** Drawn as a choice of the "More" menu (the menu closes; the results window stands on the page). */
  inMenu?: boolean;
  onChanged: (next: TechnicalQuotation, message: string) => void;
}

/** Toolbar button: rematch every cable of the quotation and show, per cable, its best matches and how often it was seen. */
export const TechQuoteRematchAll: React.FC<TechQuoteRematchAllProps> = ({ token, inquiryId, canEdit, disabled, inMenu, onChanged }) => {
  const [lines, setLines] = useState<QuotationLineMatch[] | null>(null);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The rematch itself failed: it can be asked again. */
  const [retry, setRetry] = useState(false);

  const rematchAll = async () => {
    setBusy(true);
    setError(null);
    setRetry(false);
    // The window opens at once and says it is working (the "More" menu has closed behind it).
    setLines((current) => current ?? []);
    try {
      const result = await cableLibraryApi.rematchQuotation(token, inquiryId);
      setLines(result);
      setOpenLine(result[0]?.lineId ?? null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The rematch did not go through.'));
      setRetry(true);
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

  const results = lines && (
        <Modal
          open
          onClose={() => setLines(null)}
          title="Rematch all cables"
          widthClassName="max-w-[1180px]"
          footer={<button type="button" className="eq-btn2" onClick={() => setLines(null)}>Close</button>}
        >
          <div className="space-y-2" data-testid="techquote-rematch-all-results">
            {error && (
              <div className="flex flex-wrap items-center gap-3 border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">
                <span className="min-w-[200px] flex-1">{error}</span>
                {retry && (
                  <button type="button" className="eq-btn2" disabled={busy} onClick={() => void rematchAll()} data-testid="techquote-rematch-all-retry">
                    {busy ? 'Rematching…' : 'Try again'}
                  </button>
                )}
              </div>
            )}
            {busy && lines.length === 0 && <p className="text-[13px] text-muted" role="status">Rematching…</p>}
            {!busy && lines.length === 0 && !error && <p className="text-[13px] text-muted">The quotation has no cables.</p>}
            {lines.length > 0 && (
              <div className="-mx-[22px] overflow-x-auto">
                <table className={`eq-table text-[13px] ${WINDOW_PHONE_LIST}`}>
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Cable</th>
                      <th>Best match</th>
                      <th>Seen</th>
                      <th aria-label="Show" />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => {
                      const best = l.candidates[0];
                      const isOpen = openLine === l.lineId;
                      const Arrow = isOpen ? ArrowUp : ChevronDown;
                      return (
                        <React.Fragment key={l.lineId}>
                          <tr className="cursor-pointer" onClick={() => setOpenLine(isOpen ? null : l.lineId)}>
                            <td data-label="Line" className="whitespace-nowrap">Line {l.lineNumber}</td>
                            <td>
                              <div className="flex items-center gap-3">
                                <TechQuoteCableSection size={36} line={{ description: l.description, cores: l.params.cores ?? null, conductorMaterial: l.params.conductor ?? null, voltage: l.params.voltage ?? null }} />
                                <div>
                                  <p className="font-semibold text-ink">{l.materialNumber || 'Custom'}</p>
                                  <p className="text-muted">{l.description}</p>
                                </div>
                              </div>
                            </td>
                            <td data-label="Best match">{best ? <Badge tone={matchTone(best.matchPercent)}>Best {best.matchPercent}%</Badge> : <Badge>No match</Badge>}</td>
                            <td data-label="Seen" className="whitespace-nowrap">Seen {l.history.timesSeen} time{l.history.timesSeen === 1 ? '' : 's'} before</td>
                            <td className="text-right">
                              <button type="button" className="p-1 text-muted" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} matches of line ${l.lineNumber}`}>
                                <Arrow className="h-4 w-4" aria-hidden />
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr>
                              <td colSpan={5} className="!bg-brand-50">
                                <div className="rounded-panel bg-white p-4">
                                  <RematchResults
                                    candidates={l.candidates}
                                    busy={busy}
                                    onUse={canEdit ? (c) => void use(l, { source: c.source, id: c.id }) : undefined}
                                  />
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Modal>
  );

  return (
    <>
      <button type="button" role={inMenu ? 'menuitem' : undefined} className={inMenu ? ROW_MENU_ITEM : 'eq-btn2 inline-flex items-center gap-1'} disabled={disabled || busy} onClick={() => void rematchAll()} data-testid="techquote-rematch-all">
        <GitCompare className="h-3.5 w-3.5" aria-hidden /> {busy && !lines?.length ? 'Rematching…' : 'Rematch all'}
      </button>
      {/* Out of the "More" menu, so that the menu closes and the window stays. */}
      {inMenu && results ? createPortal(results, document.body) : results}
    </>
  );
};
