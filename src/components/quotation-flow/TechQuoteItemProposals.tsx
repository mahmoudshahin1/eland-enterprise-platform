import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cableLibraryApi, type ItemProposal, type ItemProposalList } from '../../services/cableLibraryApiService';
import type { TechnicalQuotation } from '../../services/quotationFlowApiService';
import { flowErrorMessage } from '../../services/quotationFlowApiService';
import { acceptableAsExactMaterialNumber } from '../../domain/cableLibrary/cableCandidates';
import { ProposedCableCard } from '../cable-matching/ProposedCableCard';

/**
 * R13-9: the cable proposals for the item lists Sales attached to the quotation. For each item: up to three cables with their separate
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
}> = ({ token, inquiryId, canEdit, reloadKey = 0, onBound }) => {
  const [data, setData] = useState<ItemProposalList | null>(null);
  const [lengths, setLengths] = useState<Record<string, string>>({});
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

  if (!data || (data.itemLists.length === 0 && data.proposals.length === 0)) return error ? <p className="text-[12px] text-red-700" role="alert">{error}</p> : null;

  // The list's own length counts only with a unit (km or m): a number with no unit is never read as one, the length is typed.
  const statesLength = (p: ItemProposal) => Boolean(p.quantity && p.quantity > 0 && (p.uom === 'KM' || p.uom === 'M'));
  const open = data.proposals.filter((p) => p.status === 'OPEN');
  // Accept all takes only items whose length the list states with its unit; the others are bound by hand with a typed length.
  const exactCount = open.filter((p) => p.candidates[0] && acceptableAsExactMaterialNumber(p.candidates[0]) && statesLength(p)).length;
  const unread = data.itemLists.filter((l) => l.items === 0);
  const changed = data.proposals.filter((p) => p.changedAt);

  const lengthFor = (p: ItemProposal): { ok: boolean; metres?: number } => {
    if (statesLength(p)) return { ok: true };
    const typed = Number(lengths[p.id]);
    return typed > 0 ? { ok: true, metres: typed } : { ok: false };
  };

  return (
    <section className="border border-[#ccdcec] bg-white p-3 space-y-3" aria-label="Cable proposals for the item list" data-testid="techquote-item-proposals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-[#002f60]">Proposals for the item list</h3>
          <p className="text-[12px] text-slate-600">
            From the list Sales attached. Up to three cables for each item, with the parameter score and the text similarity apart. Nothing is chosen until you press Use this.
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {exactCount > 0 && (
              <button
                type="button"
                className="eq-btn2"
                disabled={busy}
                data-testid="proposals-accept-exact"
                onClick={() =>
                  void run(async () => {
                    const r = await cableLibraryApi.acceptExactProposals(token, inquiryId);
                    setData({ proposals: r.proposals, itemLists: r.itemLists });
                    onBound(r.technical, `${r.accepted} item${r.accepted === 1 ? '' : 's'} took the cable named by their material number.`);
                    if (r.skipped.length) setNotice(`Not taken: ${r.skipped.map((s) => `item ${s.itemNo} (${s.reason})`).join('; ')}`);
                  }, 'The items were not added.')
                }
              >
                Accept all exact material-number matches ({exactCount})
              </button>
            )}
            <button
              type="button"
              className="eq-btn3 inline-flex items-center gap-1"
              disabled={busy}
              data-testid="proposals-refresh"
              title="Work the proposals out again, for example after new cables were imported. Items whose proposals changed are marked."
              onClick={() =>
                void run(async () => {
                  const r = await cableLibraryApi.refreshProposals(token, inquiryId);
                  setData({ proposals: r.proposals, itemLists: r.itemLists });
                  setNotice(r.changed ? `${r.changed} item${r.changed === 1 ? '' : 's'} have new proposals (marked below).` : 'No proposal changed.');
                }, 'The item lists were not rematched.')
              }
            >
              <RefreshCw className="h-3.5 w-3.5" /> Rematch item lists
            </button>
          </div>
        )}
      </div>

      {error && <p className="text-[12px] text-red-700" role="alert">{error}</p>}
      {notice && <p className="text-[12px] text-[#003d7c]" role="status" data-testid="proposals-notice">{notice}</p>}
      {changed.length > 0 && (
        <p className="text-[12px] font-semibold text-[#b3361f]" data-testid="proposals-changed">
          {changed.length} item{changed.length === 1 ? ' has' : 's have'} new proposals after the library changed.
        </p>
      )}

      {unread.map((l) => (
        <div key={l.id} className="flex flex-wrap items-center gap-2 text-[12px]">
          <span>The list {l.fileName} has not been read yet.</span>
          {canEdit && (
            <button
              type="button"
              className="eq-btn3"
              disabled={busy}
              data-testid={`proposals-read-${l.id}`}
              onClick={() =>
                void run(async () => {
                  const r = await cableLibraryApi.readItemList(token, inquiryId, l.id);
                  setData({ proposals: r.proposals, itemLists: r.itemLists });
                  setNotice(r.items ? `${r.items} item${r.items === 1 ? '' : 's'} read from ${l.fileName}.` : r.warnings.join(' ') || 'No items were found in that file.');
                }, 'The list could not be read.')
              }
            >
              Read this list
            </button>
          )}
        </div>
      ))}

      <div className="space-y-3">
        {data.proposals.map((p) => {
          const length = lengthFor(p);
          return (
            <div key={p.id} className="border-t border-[#e3ebf4] pt-2" data-testid="item-proposal" data-item={p.itemNo} data-status={p.status}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="font-semibold">
                  {p.itemNo}. {p.text}
                </div>
                <div className="text-[12px] text-slate-600">
                  {p.sourceRef ?? ''}
                  {p.quantity ? ` · ${p.quantity} ${p.uom ?? ''}`.trimEnd() : ''}
                  {p.materialNumber ? ` · Material No. ${p.materialNumber}` : ''}
                </div>
              </div>
              {p.changedAt && <div className="mt-0.5 text-[12px] font-semibold text-[#b3361f]">{p.changeNote ?? 'The proposals changed.'}</div>}
              {p.status === 'BOUND' ? (
                <p className="mt-1 text-[12px] font-semibold text-green-700">A cable was chosen for this item and it is on the quotation.</p>
              ) : p.candidates.length === 0 ? (
                <p className="mt-1 text-[12px] text-slate-600">No cable of the library is proposed for this item. Add it with Add cable or the search.</p>
              ) : (
                <div className="mt-1 space-y-1.5">
                  {!statesLength(p) && canEdit && (
                    <label className="flex items-center gap-2 text-[12px]">
                      <span>{p.quantity ? `Length in metres (the list gives ${p.quantity} with no unit)` : 'Length in metres (the list has none)'}</span>
                      <input
                        className="w-28 border border-[#99b9da] px-2 py-1"
                        inputMode="decimal"
                        aria-label={`Length in metres for item ${p.itemNo}`}
                        value={lengths[p.id] ?? ''}
                        onChange={(e) => setLengths((l) => ({ ...l, [p.id]: e.target.value }))}
                      />
                    </label>
                  )}
                  {p.candidates.map((c) => (
                    <ProposedCableCard
                      key={`${c.source}-${c.id}`}
                      c={c}
                      forLabel={`item ${p.itemNo}`}
                      disabled={busy || !length.ok}
                      onUse={
                        canEdit
                          ? () =>
                              void run(async () => {
                                const r = await cableLibraryApi.useProposal(token, inquiryId, p.id, { source: c.source, id: c.id, ...(length.metres ? { lengthMeters: length.metres } : {}) });
                                setData({ proposals: r.proposals, itemLists: r.itemLists });
                                onBound(r.technical, `Item ${p.itemNo} now has ${c.materialNumber ?? c.reference ?? 'the chosen cable'} on the quotation.`);
                              }, 'The cable was not added.')
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
