import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { salesOrderRevisionApi, type RevisionComparisonDto, type SalesOrderRevisionsDto } from '../../services/salesOrderRevisionApiService';

const day = (iso: string) => iso.slice(0, 10);
const show = (v: string | number | null) => (v === null ? 'none' : String(v));

/**
 * R13-10B (D5): the revisions of one Sales Order, read only, and the one amendment that may be waiting for approval.
 * Rev.0, Rev.1, ... never change; a revised quotation version only prepares an amendment. The "Approve Sales Order Amendment" button is shown only
 * where the server says the viewer is a current Sales owner of the quotation (the server checks again); everyone else sees who decides and why not.
 */
export const SalesOrderRevisionsPanel: React.FC<{ token: string; salesOrder: string; onChanged?: () => void; fold?: boolean }> = ({ token, salesOrder, onChanged, fold = false }) => {
  const [view, setView] = useState<SalesOrderRevisionsDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState<number | 'pending'>(0);
  const [comparison, setComparison] = useState<RevisionComparisonDto | null>(null);

  const load = useCallback(async () => {
    try {
      const v = await salesOrderRevisionApi.list(token, salesOrder);
      setView(v);
      setError(null);
      const last = v.revisions[v.revisions.length - 1]?.revNo ?? 0;
      setFrom(Math.max(0, last - 1));
      setTo(v.pending ? 'pending' : last);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The revisions could not be loaded.');
    }
  }, [token, salesOrder]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error && !view) return <p className="text-[12px] text-slate-500" data-testid="so-revisions-error">{error}</p>;
  if (!view) return <p className="eq-muted" data-testid="so-revisions-loading">Loading revisions…</p>;

  const approve = async () => {
    if (!view.pending) return;
    setBusy(true);
    setError(null);
    try {
      const done = await salesOrderRevisionApi.approve(token, view.pending.id, reason.trim());
      setNotice(`${done.label} approved.`);
      setReason('');
      setComparison(null);
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The amendment was not approved.');
    } finally {
      setBusy(false);
    }
  };

  const compare = async () => {
    setBusy(true);
    setError(null);
    try {
      setComparison(await salesOrderRevisionApi.compare(token, salesOrder, from, to));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The comparison failed.');
    } finally {
      setBusy(false);
    }
  };

  const pending = view.pending;
  const body = (
    <>
      {notice && <p className="border border-green-200 bg-green-50 px-3 py-2 text-green-800" role="status" data-testid="so-revisions-notice">{notice}</p>}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert" data-testid="so-revisions-error">{error}</p>}

      <table className="w-full" data-testid="so-revisions-table">
        <thead className="bg-slate-50"><tr><th className="p-1 text-left">Revision</th><th className="p-1 text-left">Quotation version</th><th className="p-1 text-left">Approved by</th><th className="p-1 text-left">Date</th><th className="p-1 text-left">Reason</th><th className="p-1 text-right">Lines</th></tr></thead>
        <tbody>
          {[...view.revisions].reverse().map((r) => (
            <tr key={r.id} className="border-t border-slate-100" data-testid={`so-revision-row-${r.revNo}`}>
              <td className="p-1 font-semibold">{r.label}</td>
              <td className="p-1">{r.quotationNumber ? `${r.quotationNumber} V${r.quotationVersionNo ?? ''}` : '—'}</td>
              <td className="p-1">{r.approvedBy}</td>
              <td className="p-1">{day(r.approvedAt)}</td>
              <td className="p-1">{r.reason}</td>
              <td className="p-1 text-right">{r.lineCount}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {pending && view.orderRefusal && (
        <p className="border border-line bg-slate-50 p-3 text-slate-700" data-testid="so-amendment-blocked">{view.orderRefusal}</p>
      )}
      {pending && view.sentToErp && (
        <p className="text-slate-600" data-testid="so-amendment-origin">
          Amendment from {pending.toQuotationNumber ?? 'the revised quotation'}{pending.toQuotationVersionNo ? ` V${pending.toQuotationVersionNo}` : ''}, prepared by {pending.preparedBy}.
        </p>
      )}

      {pending && !view.orderRefusal && (
        <div className="border border-accent-500 bg-accent-50 p-3 space-y-2" data-testid="so-amendment-pending">
          <p className="font-semibold text-ink">
            Amendment waiting: {view.salesOrderNumber} would become Rev.{(view.currentRevNo ?? 0) + 1} from {pending.toQuotationNumber ?? 'the revised quotation'}{pending.toQuotationVersionNo ? ` V${pending.toQuotationVersionNo}` : ''}.
          </p>
          <p className="text-slate-700">
            Prepared by {pending.preparedBy} on {day(pending.preparedAt)} ({pending.path === 'A' ? 'the customer accepted the revised version' : 'the revised version was approved and released internally'}).
            The order stays as {view.currentLabel} until the quotation&apos;s Sales owner approves it.
          </p>
          {view.canApprove ? (
            <div className="space-y-2">
              <label className="block font-semibold text-slate-700" htmlFor="so-amendment-reason">Reason for the amendment (needed)</label>
              <textarea id="so-amendment-reason" className="w-full border border-slate-300 p-2" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason for approving the amendment" />
              <button type="button" className="eq-btn" disabled={busy || reason.trim() === ''} onClick={() => void approve()} data-testid="so-amendment-approve">
                Approve Sales Order Amendment
              </button>
            </div>
          ) : (
            <p className="text-slate-600" data-testid="so-amendment-blocked">{view.approveBlockedReason ?? 'Only the quotation\'s Sales owner approves it.'}</p>
          )}
        </div>
      )}

      {view.amendments.some((a) => a.status !== 'PENDING_APPROVAL') && (
        <details data-testid="so-amendment-history">
          <summary className="cursor-pointer font-semibold text-slate-700">Earlier amendments</summary>
          <ul className="m-0 list-disc pl-5">
            {view.amendments.filter((a) => a.status !== 'PENDING_APPROVAL').map((a) => (
              <li key={a.id}>
                {a.toQuotationNumber ?? 'Quotation'} {a.toQuotationVersionNo ? `V${a.toQuotationVersionNo}` : ''}: {a.status === 'APPROVED' ? `approved by ${a.decidedBy ?? ''}` : 'replaced by a newer version'}
              </li>
            ))}
          </ul>
        </details>
      )}

      {(view.revisions.length > 1 || pending) && (
        <div className="space-y-2" data-testid="so-revisions-compare">
          <div className="flex flex-wrap items-end gap-2">
            <label className="font-semibold text-slate-700">Compare
              <select className="ml-1 border border-slate-300 px-1 py-1" value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="Compare from revision">
                {view.revisions.map((r) => <option key={r.id} value={r.revNo}>Rev.{r.revNo}</option>)}
              </select>
            </label>
            <label className="font-semibold text-slate-700">with
              <select className="ml-1 border border-slate-300 px-1 py-1" value={String(to)} onChange={(e) => setTo(e.target.value === 'pending' ? 'pending' : Number(e.target.value))} aria-label="Compare to revision">
                {view.revisions.map((r) => <option key={r.id} value={r.revNo}>Rev.{r.revNo}</option>)}
                {pending && <option value="pending">{view.orderRefusal ? 'Prepared version' : 'Prepared version (waiting)'}</option>}
              </select>
            </label>
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => void compare()} data-testid="so-revisions-compare-button">Compare</button>
          </div>
          {comparison && (
            <div data-testid="so-revisions-comparison">
              <p className="font-semibold">{comparison.from} → {comparison.to}</p>
              {comparison.differences.length === 0 ? (
                <p className="text-slate-500" data-testid="so-revisions-no-difference">No difference.</p>
              ) : (
                <table className="w-full">
                  <thead className="bg-slate-50"><tr><th className="p-1 text-left">Where</th><th className="p-1 text-left">Field</th><th className="p-1 text-left">Was</th><th className="p-1 text-left">Now</th></tr></thead>
                  <tbody>
                    {comparison.differences.map((d, i) => (
                      <tr key={`${d.scope}-${d.lineNumber ?? 'h'}-${d.key}-${i}`} className="border-t border-slate-100" data-testid={`so-diff-${d.scope === 'LINE' ? `line${d.lineNumber}` : 'header'}-${d.key}`}>
                        <td className="p-1">{d.scope === 'LINE' ? `Line ${d.lineNumber}` : 'Header'}</td>
                        <td className="p-1 font-semibold">{d.label}</td>
                        <td className="p-1">{show(d.from)}</td>
                        <td className="p-1">{show(d.to)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );

  // Folded (the order release page): one line until it is opened, open by itself while an amendment waits.
  if (fold) {
    return (
      <details className="eq-panel group" aria-label="Sales Order revisions" data-testid="so-revisions" open={Boolean(pending) || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-2.5 px-[18px] py-3.5">
          <ChevronRight className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden />
          <span>
            <b className="block text-[15px] font-semibold text-ink">Revisions of {view.salesOrderNumber}</b>
            <small className="block text-[13px] text-muted" data-testid="so-revisions-current">Now {view.currentRevNo == null ? view.currentLabel : `Rev.${view.currentRevNo}`}</small>
          </span>
        </summary>
        <div className="space-y-3 px-[18px] pb-4 text-[13px]">{body}</div>
      </details>
    );
  }
  return (
    <section className="border border-line bg-white p-3 space-y-3 text-[12px]" aria-label="Sales Order revisions" data-testid="so-revisions">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold text-ink">Revisions of {view.salesOrderNumber}</h3>
        <span className="border border-line px-2 py-0.5 font-semibold" data-testid="so-revisions-current">Now {view.currentLabel}</span>
      </div>
      {body}
    </section>
  );
};
