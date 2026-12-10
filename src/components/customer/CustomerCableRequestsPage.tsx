import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CustomerPageHero } from './CustomerPageHero';
import { useCustomerCableRequests } from './useCustomerCableRequests';
import { CUSTOMER_HOME_PATH, customerInquiryDetailPath } from '../../app/shellRoutes';
import {
  CABLE_REQUEST_KPI_CARDS,
  CABLE_REQUEST_SEARCH_PLACEHOLDER,
  CABLE_REQUEST_STATUS_OPTIONS,
  cableRequestBucketCounts,
  filterCableRequests,
  type CableRequestStatusFilter,
} from '../../domain/customerCableRequestList';
import {
  cancelCustomerCableRequestApi,
  listCustomerCableMessagesApi,
  sendCustomerCableMessageApi,
  type CustomerCableRequestDto,
} from '../../services/customerCableRequestApiService';
import type { CustomerCableMessageDto } from '../../domain/customerCableRequestView';

/**
 * Customer "Custom cable requests" (canvas PortalTickets, rc7) — replaces the old cards/drawer page.
 * Requests are grouped per inquiry; each TCR shows the 4-step track (Technical Office → Costing → Sales / Quotation →
 * Sales order). The panel on the right holds the selected request and its message thread with the team that holds it.
 */
type ViewMode = 'cards' | 'table';

const KPI_COLORS: Record<string, string> = {
  TOTAL: '#0050a2',
  TECHNICAL_OFFICE: '#f05335',
  COSTING: '#3373b5',
  SALES: '#003d7c',
  COMPLETED: '#99b9da',
};

const HOLDER_TEAM: Record<string, string> = {
  TECHNICAL_OFFICE: 'Technical Office',
  COSTING: 'Costing',
  SALES: 'Sales',
  SALES_ORDER: 'Sales',
  CLOSED: 'Technical Office',
};

function statusChip(r: CustomerCableRequestDto): { bg: string; fg: string } {
  switch (r.lifecycle.holderDepartment) {
    case 'TECHNICAL_OFFICE':
      return { bg: '#fcddd7', fg: '#000' };
    case 'COSTING':
      return { bg: '#eef4fa', fg: '#0050a2' };
    case 'SALES':
      return { bg: '#3373b5', fg: '#fff' };
    case 'SALES_ORDER':
      return { bg: '#0050a2', fg: '#fff' };
    default:
      return { bg: '#ccdcec', fg: '#000' };
  }
}

const day = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

function stepIndex(r: CustomerCableRequestDto): number {
  const i = r.lifecycle.steps.findIndex((s) => s.status === 'current' || s.status === 'rejected');
  return i < 0 ? r.lifecycle.steps.length : i;
}

export const CustomerCableRequestsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { token, requests, loading, error, reload } = useCustomerCableRequests();
  const [view, setView] = useState<ViewMode>('cards');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<CableRequestStatusFilter>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Notification deep link (?request=<id>) selects that request and opens its thread.
  const linkedRequestId = searchParams.get('request');
  useEffect(() => {
    if (linkedRequestId && requests.some((r) => r.id === linkedRequestId)) {
      setSelectedId(linkedRequestId);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('request');
          return next;
        },
        { replace: true }
      );
    }
  }, [linkedRequestId, requests, setSearchParams]);

  const counts = useMemo(() => cableRequestBucketCounts(requests), [requests]);
  const visible = useMemo(() => filterCableRequests(requests, search, status), [requests, search, status]);
  const selected = requests.find((r) => r.id === selectedId) || visible[0] || null;

  const groups = useMemo(() => {
    const byInquiry = new Map<string, CustomerCableRequestDto[]>();
    for (const r of visible) {
      const key = r.inquiryId || 'none';
      byInquiry.set(key, [...(byInquiry.get(key) || []), r]);
    }
    return Array.from(byInquiry.entries()).map(([key, items]) => {
      const open = items.filter((r) => r.lifecycle.holderDepartment !== 'SALES_ORDER' && r.lifecycle.holderDepartment !== 'CLOSED').length;
      return { key, inquiryId: items[0].inquiryId, inquiryNumber: items[0].inquiryNumber, submittedAt: items[0].submittedAt, items, open };
    });
  }, [visible]);

  const handleCancel = async (r: CustomerCableRequestDto) => {
    setActionError(null);
    try {
      await cancelCustomerCableRequestApi(token, r.id);
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The cable could not be cancelled.');
    }
  };

  const kpiSelected = status === 'REJECTED' ? '' : status;

  return (
    <div className="space-y-4" data-testid="customer-cable-requests-page">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Custom cable requests' }]}
        title="Custom cable requests"
        subtitle="Follow each custom cable request from the Technical Office to your quotation, and message the team that holds it."
        actions={
          <Link to="/customer/build-cable" className="eq-btn3">
            + Request new cables
          </Link>
        }
      />

      <section className="eq-card flex flex-wrap items-center gap-2 p-3">
        <input
          className="eq-input min-w-[240px] flex-1"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={CABLE_REQUEST_SEARCH_PLACEHOLDER}
          aria-label="Search custom cable requests"
        />
        <select className="eq-input" value={status} onChange={(e) => setStatus(e.target.value as CableRequestStatusFilter)} aria-label="Status">
          {CABLE_REQUEST_STATUS_OPTIONS.map((o) => (
            <option key={o.value || 'all'} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {(['cards', 'table'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={view === v ? 'eq-btn' : 'eq-btn2'}
          >
            {v === 'cards' ? 'Cards' : 'Table'}
          </button>
        ))}
      </section>

      <section className="grid grid-cols-2 gap-2 md:grid-cols-5" aria-label="Request counts">
        {CABLE_REQUEST_KPI_CARDS.map((k) => {
          const n = k.bucket === 'TOTAL' ? requests.length : counts[k.bucket as keyof typeof counts] ?? 0;
          const on = k.bucket === 'TOTAL' ? kpiSelected === '' : kpiSelected === k.bucket;
          return (
            <button
              key={k.bucket}
              type="button"
              aria-pressed={on}
              onClick={() => setStatus(k.bucket === 'TOTAL' ? '' : (k.bucket as CableRequestStatusFilter))}
              className={`eq-card flex items-center justify-between px-3 py-3 text-left ${on ? 'bg-[#eef4fa]' : ''}`}
              style={{ borderLeft: `4px solid ${KPI_COLORS[k.bucket] || '#0050a2'}` }}
            >
              <span className="text-[13px] text-[#003d7c]">{k.label}</span>
              <span className="text-[24px] font-semibold text-[#0050a2]">{n}</span>
            </button>
          );
        })}
      </section>

      {(actionError || (error && !loading)) && (
        <p className="border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-[13px]">{actionError || error}</p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-3">
          {loading && <p className="eq-muted">Loading custom cable requests…</p>}
          {!loading && visible.length === 0 && (
            <div className="eq-card px-4 py-10 text-center">
              <p className="text-[14px] font-semibold">{search || status ? 'No requests match your filters' : 'No custom cable requests yet'}</p>
              <p className="mt-1 text-[13px] text-[#3373b5]">
                Build a cable via parameters; a design with no released match is sent to the Technical Office and tracked here with its TCR number.
              </p>
            </div>
          )}

          {!loading && view === 'cards' &&
            groups.map((g) => (
              <section key={g.key} className="eq-card" data-testid="cable-request-group">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ccdcec] bg-[#eef4fa] px-4 py-2.5">
                  <div className="text-[13px]">
                    Inquiry{' '}
                    {g.inquiryId ? (
                      <Link className="font-semibold text-[#0050a2] hover:underline" to={customerInquiryDetailPath(g.inquiryId)}>
                        {g.inquiryNumber}
                      </Link>
                    ) : (
                      <strong>—</strong>
                    )}
                    <span className="text-[#3373b5]">
                      {' '}
                      · {g.items.length} cable{g.items.length > 1 ? 's' : ''} · {g.open} open · {g.items.length - g.open} closed · submitted {day(g.submittedAt)}
                    </span>
                  </div>
                  <span className={`eq-chip ${g.open ? 'bg-[#fcddd7] text-black' : 'bg-[#ccdcec] text-black'}`}>{g.open ? 'Open' : 'Closed'}</span>
                </header>
                <div className="divide-y divide-[#ccdcec]">
                  {g.items.map((r) => {
                    const chip = statusChip(r);
                    const pos = stepIndex(r);
                    const isSel = selected?.id === r.id;
                    const priced = r.lifecycle.holderDepartment === 'SALES' || r.lifecycle.holderDepartment === 'SALES_ORDER';
                    return (
                      <article key={r.id} className={`p-4 ${isSel ? 'outline outline-2 -outline-offset-2 outline-[#0050a2]' : ''}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => setSelectedId(r.id)}>
                            {r.requestNumber}
                          </button>
                          <span className="text-[12px] text-[#3373b5]">Line {r.lineNumber ?? '—'}</span>
                          <span className="eq-chip" style={{ background: chip.bg, color: chip.fg }}>
                            {r.lifecycle.customerLabel}
                          </span>
                          {r.messageCount > 0 && <span className="text-[12px] text-[#3373b5]">{r.messageCount} messages</span>}
                        </div>
                        <p className="mt-1 text-[14px]">{r.construction}</p>
                        <dl className="mt-1 flex flex-wrap gap-x-5 text-[12px]">
                          <div><dt className="inline text-[#3373b5]">Material no. </dt><dd className="inline font-mono">{r.materialNumber || '—'}</dd></div>
                          <div><dt className="inline text-[#3373b5]">Quantity </dt><dd className="inline">{r.quantity != null ? `${r.quantity.toLocaleString()} ${r.quantityUom || 'm'}` : '—'}</dd></div>
                          <div><dt className="inline text-[#3373b5]">Submitted </dt><dd className="inline">{day(r.submittedAt)}</dd></div>
                        </dl>
                        <ol className="mt-3 grid grid-cols-4 gap-1" aria-label="Request progress">
                          {r.lifecycle.steps.map((s, i) => (
                            <li
                              key={s.key}
                              className="border-t-4 pt-1 text-[11px]"
                              style={{
                                borderColor: s.status === 'done' ? '#0050a2' : s.status === 'current' || s.status === 'rejected' ? '#f05335' : '#ccdcec',
                                fontWeight: i === pos ? 700 : 400,
                              }}
                            >
                              {i + 1} · {s.label}
                            </li>
                          ))}
                        </ol>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {r.canCancel && (
                            <button type="button" className="eq-btn2" onClick={() => void handleCancel(r)}>
                              Cancel
                            </button>
                          )}
                          {priced && r.inquiryId && (
                            <Link
                              className="eq-btn2"
                              to={r.lifecycle.holderDepartment === 'SALES_ORDER' ? '/customer/sales-orders' : customerInquiryDetailPath(r.inquiryId)}
                            >
                              {r.lifecycle.holderDepartment === 'SALES_ORDER' ? 'Open sales order' : 'View quotation'}
                            </Link>
                          )}
                          <button type="button" className="eq-btn" onClick={() => setSelectedId(r.id)}>
                            Message
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}

          {!loading && view === 'table' && visible.length > 0 && (
            <section className="eq-card overflow-x-auto">
              <table className="eq-table">
                <thead>
                  <tr>
                    <th>TCR No.</th>
                    <th>Inquiry</th>
                    <th>Line</th>
                    <th>Cable construction</th>
                    <th>Material No. / cable code</th>
                    <th>Cable status</th>
                    <th>Progress</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id} className={selected?.id === r.id ? 'bg-[#eef4fa]' : ''}>
                      <td>
                        <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => setSelectedId(r.id)}>
                          {r.requestNumber}
                        </button>
                      </td>
                      <td>{r.inquiryNumber || '—'}</td>
                      <td>{r.lineNumber ?? '—'}</td>
                      <td>{r.construction}</td>
                      <td className="font-mono">{r.materialNumber || '—'}</td>
                      <td>{r.lifecycle.customerLabel}</td>
                      <td>{Math.min(stepIndex(r) + 1, 4)} / 4</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>

        <RequestPanel request={selected} token={token} onSent={() => void reload()} />
      </div>
    </div>
  );
};

function RequestPanel({ request, token, onSent }: { request: CustomerCableRequestDto | null; token: string | null; onSent: () => void }) {
  const [messages, setMessages] = useState<CustomerCableMessageDto[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = request?.id;

  const load = useCallback(async () => {
    if (!requestId || !token) return setMessages([]);
    try {
      setMessages(await listCustomerCableMessagesApi(token, requestId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Messages could not be loaded.');
    }
  }, [requestId, token]);

  useEffect(() => {
    setText('');
    void load();
  }, [load]);

  if (!request) {
    return (
      <aside className="eq-card h-fit p-4 text-[13px] text-[#3373b5]" aria-label="Selected request">
        Select a request to see its track and messages.
      </aside>
    );
  }

  const team = HOLDER_TEAM[request.lifecycle.holderDepartment] || 'Technical Office';
  const chip = statusChip(request);
  const send = async () => {
    if (!text.trim() || !token) return;
    setBusy(true);
    try {
      await sendCustomerCableMessageApi(token, request.id, text.trim());
      setText('');
      await load();
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your message could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="eq-card h-fit space-y-3 p-4 lg:sticky lg:top-[84px]" aria-label="Selected request" data-testid="cable-request-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-[16px] text-[#0050a2]">{request.requestNumber}</strong>
        <span className="eq-chip" style={{ background: chip.bg, color: chip.fg }}>{request.lifecycle.customerLabel}</span>
      </div>
      <p className="text-[13px]">{request.construction}</p>
      <p className="text-[12px] text-[#3373b5]">
        Inquiry {request.inquiryNumber || '—'} · line {request.lineNumber ?? '—'} · now with <strong className="text-black">{team}</strong>
      </p>
      <h2 className="eq-h2">Messages to {team}</h2>
      <div className="max-h-[320px] space-y-2 overflow-y-auto">
        {messages.length === 0 && (
          <p className="text-[12px] text-[#3373b5]">No messages yet. Your message goes to the team currently handling this request.</p>
        )}
        {messages.map((m) => {
          const mine = m.from === 'customer';
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] px-3 py-2 text-[13px] ${mine ? 'bg-[#0050a2] text-white' : 'bg-[#eef4fa] text-black'}`}>
                <div className="text-[11px] opacity-80">
                  <strong>{m.senderLabel}</strong> · {day(m.createdAt)}
                </div>
                {m.body}
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="text-[12px] text-[#f05335]">{error}</p>}
      <label className="eq-label">
        New message
        <textarea className="eq-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message about this request" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="eq-btn" disabled={busy || !text.trim()} onClick={() => void send()}>
          {busy ? 'Sending…' : 'Send'}
        </button>
        <Link to="/customer/support" className="text-[13px] text-[#0050a2] underline">
          Open a support case
        </Link>
      </div>
    </aside>
  );
}
