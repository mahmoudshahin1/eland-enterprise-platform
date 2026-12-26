import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useSalesWorkbench } from './useSalesWorkbench';
import { SalesFilterBar } from './SalesFilterBar';
import { SalesRowActions } from './SalesRowActions';
import { SalesRequestDrawer } from './SalesRequestDrawer';
import { SalesRequestsTable } from './SalesRequestsTable';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { TicketCard } from '../technical-office/TicketCard';
import { useQueueView } from '../technical-office/QueueViewToggle';
import { SALES_WORKBENCH_STATE_LABEL } from '../../domain/salesWorkbench';
import { salesPillMatches, type SalesStatusCounts, type SalesStatusPill } from '../../domain/salesStatusGroups';
import { requestMatchesSearch } from '../../domain/customCableStatusGroups';
import { formatDuration } from '../../domain/requestSlaTimeline';
import type { SalesRequestDto } from '../../services/salesWorkbenchApiService';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { liveTopics } from '../../domain/liveTopics';

/** Requests sent to Sales are inquiries and their Technical Office requests: a change to either refreshes the list. */
const SALES_WORKBENCH_TOPICS = [liveTopics.quotations, liveTopics.requests];

const ageOf = (iso: string) => formatDuration(Date.now() - new Date(iso).getTime());
const money = (r: SalesRequestDto) =>
  r.value == null ? '—' : `${r.value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${r.currency ?? ''}`.trim();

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
    <section className="space-y-3" aria-label="Sales requests">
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
        <p role="alert" className="flex items-start gap-1.5 rounded-field bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {wb.error}
        </p>
      )}
      {wb.notice && (
        <p role="status" className="flex items-start gap-1.5 rounded-field bg-success-50 px-3.5 py-2.5 text-[14px] text-ink">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {wb.notice}
        </p>
      )}
      {wb.loading && wb.requests.length === 0 && <p className="text-[14px] text-muted">Loading Sales requests...</p>}
      {!wb.loading && visible.length === 0 && <p className="py-6 text-center text-[14px] text-muted">No requests match the current filters.</p>}

      {visible.length > 0 && view === 'table' && (
        <SalesRequestsTable
          requests={visible}
          openId={drawerId}
          // Item 14: a row opens its request in place (the drawer); clicks on the row's own controls do not.
          onRowClick={(event, r) => {
            if (shouldOpenOnRowClick(event)) setDrawerId(r.id);
          }}
          onOpen={setDrawerId}
          valueOf={money}
          ageOf={ageOf}
          actionsFor={actionsFor}
        />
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
