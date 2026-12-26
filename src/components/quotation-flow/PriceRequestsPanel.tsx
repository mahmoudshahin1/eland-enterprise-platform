import React, { useCallback, useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type OpenPriceRequest, type PriceRequestAnswer } from '../../services/quotationFlowApiService';
import { typedAmount } from '../../domain/costing/quotationPrice';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { dayText } from './CostPreviewModel';

type Draft = Omit<PriceRequestAnswer, 'requestId'>;

/**
 * Procurement: the prices Costing asked for, in one list with one Save. A price goes to its quotation at once and waits for a
 * Costing manager; where there is no price, the reason goes back to Costing.
 */
export const PriceRequestsPanel: React.FC<{ token: string }> = ({ token }) => {
  const [list, setList] = useState<{ currencies: string[]; requests: OpenPriceRequest[] } | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [declining, setDeclining] = useState<{ id: string; reason: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await quotationFlowApi.priceRequests(token));
    } catch (e) {
      setError(flowErrorMessage(e, 'The price requests could not be loaded. Try again.'));
    }
  }, [token]);
  useEffect(() => void load(), [load]);
  useLiveRefresh([liveTopics.quotations], () => void load(), { fallbackMs: 60_000, enabled: Boolean(token), paused: saving });

  const draftOf = (id: string): Draft => drafts[id] ?? { price: '', currency: list?.currencies[0] ?? 'USD', per: 'tonne', supplier: '' };
  const change = (id: string, over: Partial<Draft>) => setDrafts((was) => ({ ...was, [id]: { ...draftOf(id), ...over } }));
  const run = async (work: () => Promise<string>, failed: string) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await work());
    } catch (e) {
      setError(flowErrorMessage(e, failed));
    } finally {
      setSaving(false);
      void load();
    }
  };
  const save = () => {
    const filled = (list?.requests ?? []).map((r) => ({ requestId: r.id, code: r.materialCode, ...draftOf(r.id) })).filter((a) => a.price.trim());
    const wrong = filled.find((a) => typedAmount(a.price) === null);
    if (!filled.length || wrong) {
      setNotice(null);
      setError(wrong ? `${wrong.code}: enter a price above zero, in digits with a point for decimals.` : 'Enter at least one price.');
      return;
    }
    void run(async () => {
      const { answered, notNeeded = [] } = await quotationFlowApi.answerPriceRequests(token, filled.map(({ code: _code, ...a }) => a));
      setDrafts({});
      return [answered.length ? `Sent to Costing: ${answered.join(', ')}.` : '', notNeeded.length ? `Already priced, so not needed: ${notNeeded.join(', ')}.` : ''].filter(Boolean).join(' ');
    }, 'The prices could not be saved. Try again.');
  };
  const decline = () => {
    if (!declining!.reason.trim()) {
      setError('Say why there is no price.');
      return;
    }
    void run(async () => {
      await quotationFlowApi.declinePriceRequest(token, declining!.id, declining!.reason.trim());
      setDeclining(null);
      return 'Costing was told.';
    }, 'It could not be sent. Try again.');
  };

  const requests = list?.requests ?? [];
  const input = 'eq-input h-8 py-0 text-[12px]';
  return (
    <section id="price-requests" className="eq-panel space-y-3 p-4" aria-label="Prices Costing asked for" data-testid="price-requests">
      <div>
        <h2 className="eq-h2">Prices Costing asked for{requests.length ? ` (${requests.length})` : ''}</h2>
        <p className="text-[12px] text-[#3373b5]">A price you save goes to its quotation at once. A Costing manager then approves it.</p>
      </div>
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert" data-testid="price-requests-error">{error}</p>}
      {notice && <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#0050a2]" role="status" data-testid="price-requests-notice">{notice}</p>}
      {list && requests.length === 0 && <p className="text-[13px] text-slate-500">No price is asked for now.</p>}
      {requests.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="eq-table text-[12px]">
              <thead><tr><th>Material</th><th>Asked for</th><th>Price and supplier</th><th><span className="sr-only">No price</span></th></tr></thead>
              <tbody>
                {requests.map((r) => {
                  const d = draftOf(r.id);
                  return (
                    <tr key={r.id} data-testid={`price-request-${r.materialCode}`}>
                      <td><div className="font-semibold text-[#002f60]">{r.materialCode}</div><div className="text-slate-500">{r.description || '—'}</div></td>
                      <td className="min-w-[170px]"><div>{r.quotation}</div><div className="text-slate-500">{r.askedBy}, {dayText(r.askedAt)}</div>{r.note && <div className="text-[#002f60]">{r.note}</div>}</td>
                      <td>
                        <div className="flex items-center gap-1">
                          <input className={`${input} w-24 text-right`} inputMode="decimal" aria-label={`Price of ${r.materialCode} for ${r.quotation}`} value={d.price} disabled={saving} onChange={(e) => change(r.id, { price: e.target.value })} />
                          <select className={input} aria-label={`Currency of ${r.materialCode} for ${r.quotation}`} value={d.currency} disabled={saving} onChange={(e) => change(r.id, { currency: e.target.value })}>{list!.currencies.map((c) => <option key={c}>{c}</option>)}</select>
                          <select className={input} aria-label={`Unit of ${r.materialCode} for ${r.quotation}`} value={d.per} disabled={saving} onChange={(e) => change(r.id, { per: e.target.value === 'kg' ? 'kg' : 'tonne' })}><option value="tonne">per tonne</option><option value="kg">per kg</option></select>
                        </div>
                        <input className={`${input} mt-1 w-full`} placeholder="Supplier (optional)" aria-label={`Supplier of ${r.materialCode} for ${r.quotation}`} maxLength={200} value={d.supplier} disabled={saving} onChange={(e) => change(r.id, { supplier: e.target.value })} />
                        <div className="text-slate-500">Applies from {dayText(r.appliesFrom)}</div>
                      </td>
                      <td>
                        {declining?.id === r.id ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <input className={`${input} w-44`} aria-label={`Why there is no price for ${r.materialCode}`} placeholder="Why" maxLength={500} value={declining.reason} disabled={saving} onChange={(e) => setDeclining({ id: r.id, reason: e.target.value })} />
                            <button type="button" className="eq-btn2 h-8 px-2 py-0 text-[12px]" disabled={saving} onClick={decline} data-testid={`price-request-decline-send-${r.materialCode}`}>Send</button>
                            <button type="button" className="eq-btn2 h-8 px-2 py-0 text-[12px]" disabled={saving} onClick={() => setDeclining(null)}>Cancel</button>
                          </div>
                        ) : (
                          <button type="button" className="eq-btn2 h-8 whitespace-nowrap px-2 py-0 text-[12px]" disabled={saving} onClick={() => setDeclining({ id: r.id, reason: '' })} data-testid={`price-request-decline-${r.materialCode}`}>No price</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" className="eq-btn" disabled={saving} onClick={save} data-testid="price-requests-save">Save prices</button>
        </>
      )}
    </section>
  );
};
