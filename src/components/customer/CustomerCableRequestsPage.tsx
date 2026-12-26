import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Calculator, CheckCircle2, ClipboardList, FileText, Ruler } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { CustomerStats, type CustomerStat } from './CustomerStats';
import { usePhoneWidth } from './usePhoneWidth';
import { CustomerCableRequestPanel } from './CustomerCableRequestPanel';
import { day, requestLook, stepIndex } from './customerCableRequestLook';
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
  type CustomerCableRequestDto,
} from '../../services/customerCableRequestApiService';
import { QueueViewToggle, useQueueView } from '../technical-office/QueueViewToggle';

/**
 * Customer "Custom cable requests" (canvas PortalTickets, rc7) — replaces the old cards/drawer page.
 * Cards are grouped per inquiry; the panel shows the 4-step track (Technical Office → Costing → Sales / Quotation →
 * Sales order). The panel also
 * holds the message thread with the team that has the request.
 */

const KPI_LOOK: Record<string, Pick<CustomerStat, 'icon' | 'tone'>> = {
  TOTAL: { icon: ClipboardList, tone: 'info' },
  TECHNICAL_OFFICE: { icon: Ruler, tone: 'info' },
  COSTING: { icon: Calculator, tone: 'honey' },
  SALES: { icon: FileText, tone: 'copper' },
  COMPLETED: { icon: CheckCircle2, tone: 'done' },
};

export const CustomerCableRequestsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { token, requests, loading, error, reload } = useCustomerCableRequests();
  // Item 11: opens on the table on every visit; the card choice is not stored.
  const [chosenView, setView] = useQueueView();
  // A phone has no room for the wide table: it shows the cards.
  const phone = usePhoneWidth();
  const view = phone ? 'cards' : chosenView;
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

  /** The panel stands beside the list, and under it on a narrow screen: there it comes into view. */
  const openRequest = (id: string) => {
    setSelectedId(id);
    if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1279px)').matches) {
      window.requestAnimationFrame(() => document.getElementById('cable-request-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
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
          <Link to="/customer/build-cable" className="eq-btn">
            + Request new cables
          </Link>
        }
      />

      <CustomerStats
        label="Request counts"
        stats={CABLE_REQUEST_KPI_CARDS.map((k) => ({
          id: k.bucket,
          label: k.label,
          value: k.bucket === 'TOTAL' ? requests.length : (counts[k.bucket as keyof typeof counts] ?? 0),
          note: k.caption,
          ...KPI_LOOK[k.bucket],
          pressed: k.bucket === 'TOTAL' ? kpiSelected === '' : kpiSelected === k.bucket,
          onClick: () => setStatus(k.bucket === 'TOTAL' ? '' : (k.bucket as CableRequestStatusFilter)),
        }))}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="eq-input w-full flex-1 sm:w-auto sm:min-w-[240px]"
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
          {phone ? null : <QueueViewToggle value={view} onChange={setView} label="Requests view" />}
        </div>
      </Card>

      {(actionError || (error && !loading)) && (
        <p role="alert" className="rounded-field border border-error-500 bg-error-50 px-3 py-2 text-[13px] text-error-600">{actionError || error}</p>
      )}

      <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {loading && <p className="eq-muted">Loading custom cable requests…</p>}
          {!loading && visible.length === 0 && (
            <EmptyState
              title={search || status ? 'No requests match your filters' : 'No custom cable requests yet'}
              hint="Build a cable via parameters; a design with no released match is sent to the Technical Office and tracked here with its TCR number."
            />
          )}

          {!loading && view === 'cards' &&
            groups.map((g) => (
              <section key={g.key} className="space-y-2" data-testid="cable-request-group">
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="eq-h2">
                      Inquiry{' '}
                      {g.inquiryId ? (
                        <Link className="eq-link" to={customerInquiryDetailPath(g.inquiryId)}>
                          {g.inquiryNumber}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </h2>
                    <p className="eq-muted">
                      {g.items.length} cable{g.items.length > 1 ? 's' : ''} · {g.open} open · {g.items.length - g.open} closed · submitted {day(g.submittedAt)}
                    </p>
                  </div>
                  <Badge tone={g.open ? 'info' : 'neutral'}>{g.open ? 'Open' : 'Closed'}</Badge>
                </header>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {g.items.map((r) => {
                    const look = requestLook(r);
                    const pos = stepIndex(r);
                    const steps = r.lifecycle.steps;
                    const priced = r.lifecycle.holderDepartment === 'SALES' || r.lifecycle.holderDepartment === 'SALES_ORDER';
                    return (
                      <article
                        key={r.id}
                        data-tone={look.row}
                        className={`eq-row flex min-w-0 flex-col gap-3 !p-4 ${selected?.id === r.id ? 'outline outline-2 outline-brand-500' : ''}`}
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button type="button" className="eq-row-no text-[15px] hover:underline" onClick={() => openRequest(r.id)}>
                              {r.requestNumber}
                            </button>
                            <Badge tone={look.badge}>{r.lifecycle.customerLabel}</Badge>
                            {r.messageCount > 0 && <Badge>{r.messageCount} {r.messageCount === 1 ? 'message' : 'messages'}</Badge>}
                          </div>
                          <p className="mt-1 break-words text-[14px]">{r.construction}</p>
                        </div>
                        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
                          <dt className="text-muted">Line</dt>
                          <dd>{r.lineNumber ?? '—'}</dd>
                          <dt className="text-muted">Material no.</dt>
                          <dd>{r.materialNumber || '—'}</dd>
                          <dt className="text-muted">Quantity</dt>
                          <dd>{r.quantity != null ? `${r.quantity.toLocaleString()} ${r.quantityUom || 'm'}` : '—'}</dd>
                          <dt className="text-muted">Submitted</dt>
                          <dd>{day(r.submittedAt)}</dd>
                          <dt className="text-muted">Request progress</dt>
                          <dd>
                            <span className="mt-1.5 block h-2 overflow-hidden rounded-chip bg-line" aria-hidden>
                              <span className="block h-2 rounded-chip bg-brand-500" style={{ width: `${(Math.min(pos + 1, steps.length) / Math.max(steps.length, 1)) * 100}%` }} />
                            </span>
                            <span className="mt-1 block font-semibold">
                              {Math.min(pos + 1, steps.length)} of {steps.length} · {steps[Math.min(pos, steps.length - 1)]?.label}
                            </span>
                          </dd>
                        </dl>
                        <div className="mt-auto flex flex-wrap gap-2">
                          <Button variant="secondary" size="sm" onClick={() => openRequest(r.id)}>
                            Message
                          </Button>
                          {priced && r.inquiryId && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => navigate(r.lifecycle.holderDepartment === 'SALES_ORDER' ? '/customer/sales-orders' : customerInquiryDetailPath(r.inquiryId as string))}
                            >
                              {r.lifecycle.holderDepartment === 'SALES_ORDER' ? 'Open sales order' : 'View quotation'}
                            </Button>
                          )}
                          {r.canCancel && (
                            <Button variant="tertiary" size="sm" className="!text-error-600" onClick={() => void handleCancel(r)}>
                              Cancel
                            </Button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}

          {!loading && view === 'table' && visible.length > 0 && (
            <Table raised minWidth={860}>
              <THead>
                <tr>
                  <Th>TCR No.</Th>
                  <Th>Inquiry</Th>
                  <Th>Line</Th>
                  <Th>Cable construction</Th>
                  <Th>Material No. / cable code</Th>
                  <Th>Cable status</Th>
                  <Th>Progress</Th>
                </tr>
              </THead>
              <TBody>
                {visible.map((r) => {
                  const look = requestLook(r);
                  return (
                    <Tr key={r.id} tone={look.row} className={selected?.id === r.id ? 'outline outline-2 outline-brand-500' : ''}>
                      <Td>
                        <button type="button" className="eq-row-no hover:underline" onClick={() => openRequest(r.id)}>
                          {r.requestNumber}
                        </button>
                      </Td>
                      <Td className="whitespace-nowrap">{r.inquiryNumber || '—'}</Td>
                      <Td>{r.lineNumber ?? '—'}</Td>
                      <Td className="break-words">{r.construction}</Td>
                      <Td>{r.materialNumber || '—'}</Td>
                      <Td><Badge tone={look.badge}>{r.lifecycle.customerLabel}</Badge></Td>
                      <Td className="whitespace-nowrap">{Math.min(stepIndex(r) + 1, 4)} / 4</Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </div>

        <CustomerCableRequestPanel request={selected} token={token} onSent={() => void reload()} />
      </div>
    </div>
  );
};
