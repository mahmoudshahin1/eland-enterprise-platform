import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useSalesWorkbench } from './useSalesWorkbench';
import { SalesFilterBar } from './SalesFilterBar';
import { SalesRowActions } from './SalesRowActions';
import { SalesRequestDrawer } from './SalesRequestDrawer';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { TicketCard } from '../technical-office/TicketCard';
import { useQueueView } from '../technical-office/QueueViewToggle';
import { SALES_WORKBENCH_STATE_LABEL } from '../../domain/salesWorkbench';
import { salesPillMatches, type SalesStatusCounts, type SalesStatusPill } from '../../domain/salesStatusGroups';
import { requestMatchesSearch } from '../../domain/customCableStatusGroups';
import { formatDuration } from '../../domain/requestSlaTimeline';
import type { SalesRequestDto } from '../../services/salesWorkbenchApiService';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { liveTopics } from '../../domain/liveTopics';

/** Requests sent to Sales are inquiries and their Technical Office requests: a change to either refreshes the list. */
const SALES_WORKBENCH_TOPICS = [liveTopics.quotations, liveTopics.requests];

const ageOf = (iso: string) => formatDuration(Date.now() - new Date(iso).getTime());
const money = (r: SalesRequestDto) =>
  r.value == null ? '—' : `${r.value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${r.currency ?? ''}`.trim();

const Th: React.FC<{ children: React.ReactNode; right?: boolean }> = ({ children, right }) => (
  <th className={`px-2 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-500 ${right ? 'text-right' : 'text-left'}`}>{children}</th>
);

/** Sales workbench: every inquiry sent to Sales (catalog and custom cable) with the assignment lock and a detail drawer. */
export const SalesWorkbench: React.FC<{
  focusRequestId?: string | null;
  onStatusCounts?: (counts: SalesStatusCounts) => void;
  onOpenQuotation?: (inquiryId: string) => void;
}> = ({ focusRequestId, onStatusCounts, onOpenQuotation }) => {
  const wb = useSalesWorkbench(onStatusCounts);
  const [view, setView] = useQueueView();
  const [pill, setPill] = useState<SalesStatusPill>('all');
  const [search, setSearch] = useState('');
  const [repFilter, setRepFilter] = useState('');
  const [drawerId, setDrawerId] = useState<string | null>(focusRequestId ?? null);

  useEffect(() => {
    if (focusRequestId) setDrawerId(focusRequestId);
  }, [focusRequestId]);

  // Live refresh (item 8): quiet reload when a request changes; held while a request's drawer is open or an action runs.
  useLiveRefresh(SALES_WORKBENCH_TOPICS, () => void wb.load(true), { enabled: Boolean(wb.token), paused: drawerId !== null || wb.busyId !== null });

  const visible = useMemo(
    () =>
      wb.requests.filter(
        (r) =>
          salesPillMatches(pill, r.state) &&
          (!repFilter || (repFilter === '__unassigned' ? !r.assigneeUserId : r.assigneeUserId === repFilter)) &&
          requestMatchesSearch([r.inquiryNumber, ...r.tcrNumbers, r.customerName, ...r.cableCodes, r.cableSummary], search)
      ),
    [wb.requests, pill, repFilter, search]
  );

  if (wb.forbidden) return null;

  const actionsFor = (r: SalesRequestDto) => (
    <SalesRowActions
      request={r}
      salesUsers={wb.salesUsers}
      busy={wb.busyId === r.id}
      onAssign={(userId) => void wb.act(r.id, 'assign', { userId })}
      onTake={() => void wb.act(r.id, 'take')}
      onRelease={() => void wb.act(r.id, 'release')}
    />
  );

  return (
    <section className="space-y-3 rounded-none border border-slate-200 bg-white p-4 shadow-sm" aria-label="Sales requests">
      <SalesFilterBar
        counts={wb.counts}
        pill={pill}
        onPill={setPill}
        search={search}
        onSearch={setSearch}
        salesUsers={wb.salesUsers}
        repFilter={repFilter}
        onRepFilter={setRepFilter}
        view={view}
        onView={setView}
        onRefresh={() => void wb.load()}
        loading={wb.loading}
      />
      {wb.error && (
        <p role="alert" className="flex items-start gap-1.5 rounded-none border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {wb.error}
        </p>
      )}
      {wb.notice && (
        <p role="status" className="flex items-start gap-1.5 rounded-none border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {wb.notice}
        </p>
      )}
      {wb.loading && wb.requests.length === 0 && <p className="text-xs text-slate-500">Loading Sales requests...</p>}
      {!wb.loading && visible.length === 0 && <p className="py-6 text-center text-xs text-slate-500">No requests match the current filters.</p>}

      {visible.length > 0 && view === 'table' && (
        <div className="overflow-x-auto rounded-none border border-slate-200">
          <table className="w-full min-w-[960px] border-collapse text-xs">
            <thead className="bg-slate-50">
              <tr>
                <Th>INQ #</Th>
                <Th>Customer</Th>
                <Th>Type</Th>
                <Th>TCR #</Th>
                <Th>Cable</Th>
                <Th right>Value</Th>
                <Th>Sales Rep</Th>
                <Th>Status</Th>
                <Th right>In Sales</Th>
                <Th>Actions</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((r) => (
                <tr
                  key={r.id}
                  id={`sales-request-${r.id}`}
                  tabIndex={0}
                  // Item 14: a row opens its request in place (the drawer); clicks on the row's own controls do not.
                  onClick={(event) => {
                    if (shouldOpenOnRowClick(event)) setDrawerId(r.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && event.key === 'Enter') setDrawerId(r.id);
                  }}
                  className={`cursor-pointer hover:bg-slate-50 ${drawerId === r.id ? 'bg-blue-50/60' : ''}`}
                >
                  <td className="px-2 py-2 font-mono font-bold text-slate-900">{r.inquiryNumber}</td>
                  <td className="px-2 py-2 text-slate-700">{r.customerName}</td>
                  <td className="px-2 py-2">
                    <ProcessBadge processCode={r.vip ? 'VIP_FAST_TRACK' : 'STANDARD_WORKFLOW'} />
                  </td>
                  <td className="px-2 py-2 font-mono text-[11px] text-slate-600">{r.tcrNumbers.join(', ') || '—'}</td>
                  <td className="max-w-[240px] truncate px-2 py-2 text-slate-700" title={r.cableSummary}>
                    {r.cableSummary || '—'}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-700">{money(r)}</td>
                  <td className="px-2 py-2 text-slate-700">{r.assigneeName ?? 'Unassigned'}</td>
                  <td className="px-2 py-2">
                    {r.state === 'CANCELLED_BY_CUSTOMER' ? (
                      <span className="block max-w-[220px]" data-testid="sales-row-cancelled-by-customer">
                        <span className="border border-[#f05335] bg-[#fcddd7] px-2 py-0.5 text-[10px] font-bold text-[#7a1f0f]">
                          {SALES_WORKBENCH_STATE_LABEL[r.state]}
                        </span>
                        {r.customerCancelReason ? (
                          <span className="mt-1 block truncate text-[11px] text-slate-600" title={r.customerCancelReason}>
                            Reason: {r.customerCancelReason}
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      <span className=" border border-slate-300 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                        {SALES_WORKBENCH_STATE_LABEL[r.state]}
                      </span>
                    )}
                    {r.cancelRequestPending ? (
                      <span
                        className="mt-1 block w-fit border border-amber-400 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900"
                        data-testid="sales-row-cancel-requested"
                      >
                        Cancel requested
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-500">{ageOf(r.receivedAt)}</td>
                  <td className="px-2 py-2">{actionsFor(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {visible.length > 0 && view === 'cards' && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((r) => (
            <div key={r.id} role="button" tabIndex={0} onClick={() => setDrawerId(r.id)} onKeyDown={(e) => e.key === 'Enter' && setDrawerId(r.id)}>
              <TicketCard
                requestNumber={[r.inquiryNumber, ...r.tcrNumbers].join(' / ')}
                customerName={`${r.customerName} — ${money(r)}`}
                construction={r.cableSummary || 'No cable lines'}
                stateLabel={SALES_WORKBENCH_STATE_LABEL[r.state]}
                processCode={r.vip ? 'VIP_FAST_TRACK' : 'STANDARD_WORKFLOW'}
                holderName={r.assigneeName}
                ageLabel={ageOf(r.receivedAt)}
                actions={actionsFor(r)}
              />
            </div>
          ))}
        </div>
      )}

      {drawerId && <SalesRequestDrawer requestId={drawerId} token={wb.token} onClose={() => setDrawerId(null)} onAct={wb.act} onChanged={() => void wb.load()} onOpenQuotation={onOpenQuotation} salesUsers={wb.salesUsers} />}
    </section>
  );
};
