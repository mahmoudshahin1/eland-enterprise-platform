import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, FileText, List, RefreshCw } from 'lucide-react';
import { Modal, WINDOW_PHONE_LIST } from '../ui/Modal';
import { ROW_MENU_ITEM } from '../ui/RowMenu';
import { TechQuoteCableSection } from './TechQuoteCableSection';
import { cableLibraryApi, type ItemProposal, type ItemProposalList } from '../../services/cableLibraryApiService';
import type { TechnicalQuotation } from '../../services/quotationFlowApiService';
import { flowErrorMessage } from '../../services/quotationFlowApiService';
import { acceptableAsExactMaterialNumber } from '../../domain/cableLibrary/cableCandidates';
import { lengthMetersOf } from '../../domain/rfqIntakeAgent';
import { ItemOnLineChoice, lineChoiceInput, startChoice } from './ItemOnLineChoice';
import { CORE_PARAM_KEYS } from '../../domain/cableLibrary/cableParameters';

/** Who put the lists on the quotation, in words: Sales (or the customer), or another department. */
export function listsFromWords(lists: ItemProposalList['itemLists']): string {
  const names = [...new Set(lists.map((l) => (l.addedBy === 'TECHNICAL_OFFICE' ? 'the Technical Office added' : l.addedBy === 'COSTING' ? 'Costing added' : l.addedBy === 'ADMIN' ? 'an administrator added' : 'Sales attached')))];
  return `From the ${lists.length > 1 ? 'lists' : 'list'} ${names.join(' and ') || 'Sales attached'}.`;
}

/**
 * R13-9: the cable proposals for the item lists attached to the quotation (by Sales, or added later by the Technical Office). For each item: up to three cables with their separate
 * figures. Nothing is chosen for the engineer: a line is added only when they press Use this (or the one button that takes every item whose
 * file names a material number of the library). The server looks the cable up again and works the match out when it is pressed.
 */
export const TechQuoteItemProposals: React.FC<{
  token: string;
  inquiryId: string;
  /** The engineer holding the quotation: the only one who can press Use this. */
  canEdit: boolean;
  /** Reloads this panel when the quotation's activity changed elsewhere. */
  reloadKey?: number;
  onBound: (technical: TechnicalQuotation, notice: string) => void;
  /** Drawn as a choice of the "More" menu that opens its own window (the design). */
  inMenu?: boolean;
  /** Drawn as the small card under the cables, which opens the same window (the design). */
  card?: boolean;
}> = ({ token, inquiryId, canEdit, reloadKey = 0, onBound, inMenu, card }) => {
  const [windowOpen, setOpen] = useState(false);
  const [data, setData] = useState<ItemProposalList | null>(null);
  const [lengths, setLengths] = useState<Record<string, string>>({});
  /** For a cable that is on the quotation already, by item and cable: the line it updates, or a new one. */
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await cableLibraryApi.proposals(token, inquiryId));
    } catch (e) {
      setError(flowErrorMessage(e, 'The proposals could not be loaded.'));
    }
  }, [token, inquiryId]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  if (!data || (data.itemLists.length === 0 && data.proposals.length === 0)) return error && !inMenu && !card ? <p className="text-[12px] text-red-700" role="alert">{error}</p> : null;

  // The list's own length counts only with a unit (km or m): a number with no unit is never read as one, the length is typed.
  const statesLength = (p: ItemProposal) => Boolean(p.quantity && p.quantity > 0 && (p.uom === 'KM' || p.uom === 'M'));
  const open = data.proposals.filter((p) => p.status === 'OPEN');
  const linesWith = (c: ItemProposal['candidates'][number]) => (c.source === 'CABLE_MASTER' && c.materialNumber ? data.onLines?.[c.materialNumber] ?? [] : []);
  // Accept all takes only items whose length the list states with its unit, and no cable that is on a line already; the others are bound by hand.
  const exactCount = open.filter((p) => p.candidates[0] && acceptableAsExactMaterialNumber(p.candidates[0]) && statesLength(p) && linesWith(p.candidates[0]).length === 0).length;
  const unread = data.itemLists.filter((l) => l.items === 0);
  const changed = data.proposals.filter((p) => p.changedAt);

  const lengthFor = (p: ItemProposal): { ok: boolean; metres?: number } => {
    if (statesLength(p)) return { ok: true };
    const typed = Number(lengths[p.id]);
    return typed > 0 ? { ok: true, metres: typed } : { ok: false };
  };

  const sub = `${listsFromWords(data.itemLists)} Up to three cables for each item, with the parameter score and the text similarity apart. ${canEdit ? 'Nothing is chosen until you press Use this.' : 'The engineer holding the quotation chooses the cable.'}`;
  const acts = canEdit && (
    <>
      {exactCount > 0 && (
        <button
          type="button"
          className="eq-btn inline-flex items-center gap-1.5"
          disabled={busy}
          data-testid="proposals-accept-exact"
          onClick={() =>
            void run(async () => {
              const r = await cableLibraryApi.acceptExactProposals(token, inquiryId);
              setData(r);
              onBound(r.technical, `${r.accepted} item${r.accepted === 1 ? '' : 's'} took the cable named by their material number.`);
              if (r.skipped.length) setNotice(`Not taken: ${r.skipped.map((s) => `item ${s.itemNo} (${s.reason})`).join('; ')}`);
            }, 'The items were not added.')
          }
        >
          <Check className="h-4 w-4" aria-hidden /> Accept all exact material-number matches ({exactCount})
        </button>
      )}
      <button
        type="button"
        className="eq-btn2 inline-flex items-center gap-1.5"
        disabled={busy}
        data-testid="proposals-refresh"
        title="Work the proposals out again, for example after new cables were imported. Items whose proposals changed are marked."
        onClick={() =>
          void run(async () => {
            const r = await cableLibraryApi.refreshProposals(token, inquiryId);
            setData(r);
            setNotice(r.changed ? `${r.changed} item${r.changed === 1 ? '' : 's'} have new proposals (marked below).` : 'No proposal changed.');
          }, 'The item lists were not rematched.')
        }
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Rematch item lists
      </button>
    </>
  );
  const tile = 'grid h-9 w-9 flex-none place-items-center rounded-field bg-tint text-brand-500';

  const body = (
    <div className="space-y-3 text-[13px]">
      {error && <p className="text-late" role="alert">{error}</p>}
      {notice && <p className="text-brand-700" role="status" data-testid="proposals-notice">{notice}</p>}
      {(changed.length > 0 || unread.length > 0) && (
        <div className="divide-y divide-line rounded-panel border border-line bg-white px-4 py-1">
          {changed.length > 0 && (
            <div className="flex items-center gap-3 py-2.5">
              <span className={tile} aria-hidden><AlertTriangle className="h-4 w-4" /></span>
              <p className="font-semibold text-ink" data-testid="proposals-changed">
                {changed.length} item{changed.length === 1 ? ' has' : 's have'} new proposals after the library changed.
              </p>
            </div>
          )}
          {unread.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className={tile} aria-hidden><FileText className="h-4 w-4" /></span>
              <span className="min-w-[200px] flex-1 font-semibold text-ink">The list {l.fileName} has not been read yet.</span>
              {canEdit && (
                <button
                  type="button"
                  className="eq-btn2 !border-transparent !bg-tint"
                  disabled={busy}
                  data-testid={`proposals-read-${l.id}`}
                  onClick={() =>
                    void run(async () => {
                      const r = await cableLibraryApi.readItemList(token, inquiryId, l.id);
                      setData(r);
                      setNotice(r.items ? `${r.items} item${r.items === 1 ? '' : 's'} read from ${l.fileName}.` : r.warnings.join(' ') || 'No items were found in that file.');
                    }, 'The list could not be read.')
                  }
                >
                  Read this list
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {data.proposals.length > 0 && (
        <div className={`overflow-x-auto ${inMenu || card ? '-mx-[22px]' : ''}`}>
          <table className={`eq-table text-[13px] ${WINDOW_PHONE_LIST}`}>
            <thead>
              <tr>
                <th>Item</th>
                <th>Proposed cable</th>
                <th>Parameters</th>
                <th>Text</th>
                <th aria-label="Use" />
              </tr>
            </thead>
            {data.proposals.map((p) => {
              const length = lengthFor(p);
              const bound = p.status === 'BOUND';
              const rows = bound || p.candidates.length === 0 ? [null] : p.candidates;
              return (
                <tbody key={p.id} className="border-t border-line max-sm:border-t-0" data-testid="item-proposal" data-item={p.itemNo} data-status={p.status}>
                  {rows.map((c, index) => {
                    const item = index === 0 && (
                      <td data-label="Item" rowSpan={rows.length} className="!align-top">
                        <div className="flex flex-wrap items-start gap-2">
                          <div>
                            <p className="font-semibold text-ink">
                              {p.itemNo}. {p.text}
                            </p>
                            <p className="text-[12px] text-muted">
                              {p.sourceRef ?? ''}
                              {p.quantity ? ` · ${p.quantity} ${p.uom ?? ''}`.trimEnd() : ''}
                              {p.materialNumber ? ` · Material No. ${p.materialNumber}` : ''}
                            </p>
                          </div>
                          {!bound && p.candidates.length > 0 && !statesLength(p) && canEdit && (
                            <label className="block">
                              <input
                                className="eq-input !h-9 w-24"
                                inputMode="decimal"
                                placeholder="metres"
                                aria-label={`Length in metres for item ${p.itemNo}`}
                                value={lengths[p.id] ?? ''}
                                onChange={(e) => setLengths((l) => ({ ...l, [p.id]: e.target.value }))}
                              />
                              <span className="mt-1 block max-w-[260px] text-[12px] text-muted">{p.quantity ? `Length in metres (the list gives ${p.quantity} with no unit)` : 'Length in metres (the list has none)'}</span>
                            </label>
                          )}
                        </div>
                        {p.changedAt && <p className="mt-1 text-[12px] font-semibold text-accent-700">{p.changeNote ?? 'The proposals changed.'}</p>}
                      </td>
                    );
                    if (!c) {
                      return (
                        <tr key="none">
                          {item}
                          <td>
                            <span className="eq-chip" data-tone={bound ? 'ok' : 'near'}>{bound ? 'On the quotation' : 'No proposal'}</span>
                            <p className="mt-1 text-[12px] text-muted">{bound ? 'A cable was chosen for this item and it is on the quotation.' : 'No cable of the library is proposed for this item. Add it with Add cable or the search.'}</p>
                          </td>
                          <td className="max-sm:!hidden">—</td>
                          <td className="max-sm:!hidden">—</td>
                          <td />
                        </tr>
                      );
                    }
                    const key = `${p.id}|${c.source}|${c.id}`;
                    const lines = canEdit ? linesWith(c) : [];
                    const choice = choices[key] ?? startChoice(lines);
                    const updated = lines.find((l) => l.lineId === choice);
                    // Another conductor, core count, size or voltage is another cable, however high the score of the rest.
                    const otherCable = c.differences.filter((d) => CORE_PARAM_KEYS.includes(d.key)).map((d) => `Different ${d.label.toLowerCase()}`);
                    return (
                      <tr key={key} data-testid="proposed-cable" data-material={c.materialNumber ?? ''}>
                        {item}
                        <td>
                          <div className="flex items-center gap-3">
                            <TechQuoteCableSection size={36} line={{ description: c.description, cores: null, conductorMaterial: null, voltage: null }} />
                            <div title={c.description}>
                              <p className="font-semibold text-ink">{c.materialNumber ?? c.reference ?? c.id}</p>
                              {otherCable.length > 0 && (
                                <p className="my-0.5 flex flex-wrap gap-1" data-testid="proposed-other-cable">
                                  {otherCable.map((words) => <span key={words} className="eq-chip" data-tone="near">{words}</span>)}
                                </p>
                              )}
                              <p className="text-[12px] text-muted">
                                {c.exactMaterialNumber && <span data-testid="proposed-exact">Material number match 100%</span>}
                                {c.exactMaterialNumber && c.differences.length > 0 ? ' · ' : ''}
                                {c.differences.length > 0 && `Differs: ${c.differences.map((d) => `${d.label} ${d.requested} vs ${d.candidate}`).join('; ')}`}
                              </p>
                              {c.unknown.length > 0 && <p className="text-[12px] text-muted">Not stated by this cable: {c.unknown.join(', ')}</p>}
                              {c.materialNumberConflict && <p className="text-[12px] text-accent-700">The material number is named, but the description states something else for the core. Check it.</p>}
                            </div>
                          </div>
                          {lines.length > 0 && <ItemOnLineChoice id={key} material={c.materialNumber!} lines={lines} choice={choice} lengthMeters={length.metres ?? (statesLength(p) ? lengthMetersOf(p.quantity!, p.uom) : null)} onChoose={(v) => setChoices((all) => ({ ...all, [key]: v }))} />}
                        </td>
                        <td data-label="Parameters">
                          <div className="flex items-center gap-2" title="The share of the stated parameters this cable meets (the library weights)">
                            <span className="h-1.5 w-[84px] overflow-hidden rounded-full bg-brand-50" aria-hidden>
                              <span className={`block h-full rounded-full ${otherCable.length > 0 ? 'bg-slate-300' : c.parameterScore >= 90 ? 'bg-success-500' : 'bg-brand-500'}`} style={{ width: `${c.parameterScore}%` }} />
                            </span>
                            <span className={`tabular-nums ${otherCable.length > 0 ? 'text-muted' : 'font-semibold'}`}><span className="sr-only">Parameters </span>{c.parameterScore}%</span>
                          </div>
                        </td>
                        <td data-label="Text" className="tabular-nums" title="How alike the two descriptions read; not part of the parameter score">
                          <span className="sr-only">Text </span>{c.textSimilarity}%
                        </td>
                        <td className="text-right max-sm:[&>button]:min-h-11 max-sm:[&>button]:w-full">
                          {canEdit && (
                            <button
                              type="button"
                              className="eq-btn2 whitespace-nowrap !border-transparent !bg-tint"
                              disabled={busy || !length.ok || (lines.length > 0 && !choice)}
                              aria-label={`Use ${c.materialNumber ?? c.id} for item ${p.itemNo}`}
                              onClick={() =>
                                void run(async () => {
                                  const r = await cableLibraryApi.useProposal(token, inquiryId, p.id, { source: c.source, id: c.id, ...(length.metres ? { lengthMeters: length.metres } : {}), ...lineChoiceInput(lines, choice) });
                                  setData(r);
                                  onBound(r.technical, updated ? `Line ${updated.lineNumber} took the length of item ${p.itemNo}.` : `Item ${p.itemNo} now has ${c.materialNumber ?? c.reference ?? 'the chosen cable'} on the quotation.`);
                                }, 'The cable was not added.')
                              }
                            >
                              Use this
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </div>
  );

  if (inMenu || card) {
    const proposalsWindow = (
        <Modal
          open={windowOpen}
          onClose={() => setOpen(false)}
          title={
            <>
              Proposals for the item list
              <span className="block text-[13px] font-normal text-muted">{sub}</span>
            </>
          }
          footer={
            <>
              {acts}
              <button type="button" className="eq-btn2" onClick={() => setOpen(false)}>Close</button>
            </>
          }
          widthClassName="max-w-[1180px]"
        >
          <section aria-label="Cable proposals for the item list" data-testid="techquote-item-proposals">{body}</section>
        </Modal>
    );
    const read = data.itemLists.find((l) => l.items > 0);
    return (
      <>
        {card ? (
          <div className="eq-panel px-[18px] py-4 text-[13px]" data-testid="techquote-proposals-card">
            <h3 className="eq-h2">Proposals for the item list</h3>
            <p className="text-muted">{listsFromWords(data.itemLists)}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className={tile} aria-hidden><List className="h-4 w-4" /></span>
              <div className="min-w-[180px] flex-1">
                <p className="font-semibold text-ink">
                  {changed.length > 0
                    ? `${changed.length} item${changed.length === 1 ? ' has' : 's have'} new proposals after the library changed.`
                    : `${open.length} item${open.length === 1 ? '' : 's'} waiting for a cable.`}
                </p>
                <p className="text-muted">{read ? `${read.items} item${read.items === 1 ? '' : 's'} read from ${read.fileName}` : unread.length ? `${unread[0].fileName} has not been read yet` : ''}</p>
              </div>
              <button type="button" className="eq-btn2 !border-transparent !bg-tint" onClick={() => setOpen(true)} data-testid="techquote-show-proposals">
                Show proposals
              </button>
            </div>
          </div>
        ) : (
        <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => setOpen(true)} data-testid="techquote-open-proposals">
          <List className="h-3.5 w-3.5" aria-hidden /> Proposals for the item list
        </button>
        )}
        {/* Out of the "More" menu, so that the menu closes and the window stays. */}
        {inMenu && windowOpen ? createPortal(proposalsWindow, document.body) : proposalsWindow}
      </>
    );
  }

  return (
    <section className="rounded-panel border border-line bg-white p-3 space-y-3" aria-label="Cable proposals for the item list" data-testid="techquote-item-proposals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-ink">Proposals for the item list</h3>
          <p className="text-[12px] text-muted">{sub}</p>
        </div>
        {acts && <div className="flex flex-wrap gap-2">{acts}</div>}
      </div>
      {body}
    </section>
  );
};
