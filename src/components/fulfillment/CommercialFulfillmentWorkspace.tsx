import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, RefreshCw, ShoppingCart, Warehouse } from 'lucide-react';
import { INTERNAL_HOME_PATH } from '../../app/shellRoutes';
import { isSalesManagement } from '../../domain/accessPolicy';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { canChangeSalesOwner } from '../../domain/quotationSalesOwner';
import { MY_ORDERS_LABEL, isSalesStaff } from '../../domain/salesQuotationPage';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import {
  formatFulfillmentError,
  listSalesAgreementsApi,
  listSalesOrdersApi,
  type EpcSalesOrderDto,
  type SalesAgreementDto,
} from '../../services/commercialFulfillmentApiService';
import {
  parseFulfillmentWorkspaceView,
  resolveFulfillmentActions,
  type FulfillmentWorkspaceView,
} from '../../services/commercialFulfillmentWorkflow';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, Input, Select } from '../ui/Form';
import { LoadingState } from '../ui/LoadingState';
import { PageHeader, type Breadcrumb } from '../ui/PageHeader';
import { RowNumber } from '../ui/Row';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { Tabs } from '../ui/Tabs';
import { DirectMtsPane } from './DirectMtsPane';
import {
  FulfillmentExceptionAlert,
  fulfillmentRowTone,
  IntegrationFutureBadge,
  OperationalStatusBadge,
  OriginModeBadges,
  QtyCell,
} from './FulfillmentUi';
import { SalesAgreementDetailView } from './SalesAgreementDetailView';
import { SalesOrderDetailView } from './SalesOrderDetailView';
import { SalesOrdersTable } from './SalesOrdersTable';

/** The list of raised rows stands in the card's own frame. */
const IN_CARD = 'mt-3 rounded-t-none border-0 shadow-none';

type DetailMode = { kind: 'order'; id: string } | { kind: 'agreement'; id: string } | null;

export const CommercialFulfillmentWorkspace: React.FC = () => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const actions = resolveFulfillmentActions({
    userType: currentUser?.userType,
    hasSalesQuotations: hasPermission('salesQuotations'),
  });

  // A direct order sets its own price: a Sales manager's (the server refuses the others).
  const mayOrderDirect = isSalesManagement(currentUser?.roles ?? []);
  const asked = parseFulfillmentWorkspaceView(searchParams.get('view'));
  const view = asked === 'direct-mts' && !mayOrderDirect ? 'orders' : asked;
  const selectedId = searchParams.get('id');

  const setView = (next: FulfillmentWorkspaceView) => {
    const p = new URLSearchParams(searchParams);
    p.set('view', next);
    p.delete('id');
    setSearchParams(p, { replace: true });
  };

  const openDetail = (kind: 'order' | 'agreement', id: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('view', kind === 'order' ? 'orders' : 'agreements');
    p.set('id', id);
    setSearchParams(p, { replace: false });
  };

  const clearDetail = () => {
    const p = new URLSearchParams(searchParams);
    p.delete('id');
    setSearchParams(p, { replace: true });
  };

  if (!jwtToken || currentUser?.userType === 'customer' || !actions.canCreateSalesOrder) {
    return (
      <div className="p-4 sm:p-6 max-w-3xl">
        <PageHeader
          title="Sales fulfillment"
          description="Commercial fulfillment actions are available to internal Sales only."
        />
        <Card>
          <p className="text-sm text-muted">
            Customers cannot create Direct MTS orders, sales agreements, or releases. Use Inquiries &amp; Quotes for
            inquiry status.
          </p>
        </Card>
      </div>
    );
  }

  const detail: DetailMode = selectedId
    ? { kind: view === 'agreements' ? 'agreement' : 'order', id: selectedId }
    : null;

  const pageName = isSalesStaff(currentUser) ? MY_ORDERS_LABEL : 'Sales fulfillment';
  const home: Breadcrumb = { label: 'Home', onClick: () => navigate(INTERNAL_HOME_PATH) };
  const detailCrumbs: Breadcrumb[] = [home, { label: pageName, onClick: clearDetail }];

  return (
    <div className="p-4 sm:p-6 max-w-[1200px] mx-auto space-y-[18px]">
      {/* An open order or agreement is a page of its own, with its number as the title. */}
      {!detail && (
        <>
          <PageHeader
            className="mb-0"
            title={pageName}
            description={
              isSalesStaff(currentUser)
                ? 'The orders made from your quotations, with the customer PO, the status and the total.'
                : 'Cable sales paths: quotation → order, agreement releases, and Direct MTS. D365 stays future-only.'
            }
            breadcrumbs={[home, { label: 'Commercial' }, { label: pageName }]}
          />

          <Tabs
            items={[
              { id: 'orders', label: 'Sales orders', icon: ShoppingCart },
              { id: 'agreements', label: 'Agreements', icon: FileSpreadsheet },
              ...(mayOrderDirect ? [{ id: 'direct-mts', label: 'Direct MTS', icon: Warehouse }] : []),
            ]}
            activeId={view}
            onChange={(id) => setView(id as FulfillmentWorkspaceView)}
          />
        </>
      )}

      {view === 'orders' && (
        <OrdersPane
          token={jwtToken}
          detailId={detail?.kind === 'order' ? detail.id : null}
          onOpen={(id) => openDetail('order', id)}
          crumbs={detailCrumbs}
          onCloseDetail={clearDetail}
          onOpenAgreement={(id) => openDetail('agreement', id)}
        />
      )}
      {view === 'agreements' && (
        <AgreementsPane
          token={jwtToken}
          canRelease={actions.canCreateRelease}
          detailId={detail?.kind === 'agreement' ? detail.id : null}
          onOpen={(id) => openDetail('agreement', id)}
          crumbs={detailCrumbs}
          onCloseDetail={clearDetail}
          onOpenOrder={(id) => openDetail('order', id)}
        />
      )}
      {view === 'direct-mts' && (
        <DirectMtsPane
          token={jwtToken}
          canCreate={actions.canCreateDirectMts}
          onCreated={(id) => openDetail('order', id)}
        />
      )}
    </div>
  );
};

function OrdersPane({
  token,
  detailId,
  crumbs,
  onOpen,
  onCloseDetail,
  onOpenAgreement,
}: {
  token: string;
  detailId: string | null;
  crumbs: Breadcrumb[];
  onOpen: (id: string) => void;
  onCloseDetail: () => void;
  onOpenAgreement: (id: string) => void;
}) {
  const [orders, setOrders] = useState<EpcSalesOrderDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string; kind?: string } | null>(null);
  const [originFilter, setOriginFilter] = useState<string>('ALL');
  // As the list of quotations: a Sales representative starts on their own, everyone else on all.
  const { currentUser } = useAuth();
  const [scope, setScope] = useState<'mine' | 'all'>(isSalesStaff(currentUser) && !canChangeSalesOwner(currentUser) ? 'mine' : 'all');
  const [query, setQuery] = useState('');

  /** `quiet` (a live refresh) keeps the list on screen instead of a loading state. */
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setOrders(await listSalesOrdersApi(token, { scope }));
    } catch (err) {
      setError(formatFulfillmentError(err));
    } finally {
      setLoading(false);
    }
  }, [token, scope]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Live refresh (item 8): the list follows order changes (the open order reloads itself).
  useLiveRefresh([liveTopics.orders], () => void reload(true), { enabled: Boolean(token) && !detailId });

  const filtered = useMemo(() => {
    return orders.filter((o) => {
      if (originFilter !== 'ALL' && o.orderOrigin !== originFilter) return false;
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (
        o.salesOrderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        (o.customerReference || '').toLowerCase().includes(q) ||
        (o.commercialOffer?.quotationNumber || '').toLowerCase().includes(q) ||
        (o.lines || []).some(
          (l) =>
            (l.materialNumber || '').toLowerCase().includes(q) ||
            l.itemDescription.toLowerCase().includes(q)
        )
      );
    });
  }, [orders, originFilter, query]);

  if (detailId) {
    return (
      <SalesOrderDetailView
        key={detailId}
        token={token}
        id={detailId}
        crumbs={crumbs}
        onBack={onCloseDetail}
        onOpenAgreement={onOpenAgreement}
      />
    );
  }

  return (
    <div className="space-y-[18px]">
      <section className="eq-panel flex flex-wrap items-end gap-3 px-[18px] py-4" aria-label="Filters">
        <Field label="Search" htmlFor="orders-search" className="min-w-[12rem] flex-1">
          <Input
            id="orders-search"
            placeholder="SO #, customer, cable…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Field>
        {isSalesStaff(currentUser) && (
          <Field label="Show" htmlFor="orders-scope">
            <Select id="orders-scope" value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'all')} data-testid="orders-scope">
              <option value="mine">Mine</option>
              <option value="all">All</option>
            </Select>
          </Field>
        )}
        <Field label="Origin" htmlFor="orders-origin">
          <Select id="orders-origin" value={originFilter} onChange={(e) => setOriginFilter(e.target.value)}>
            <option value="ALL">All origins</option>
            <option value="QUOTATION">From quotation</option>
            <option value="AGREEMENT_RELEASE">Agreement release</option>
            <option value="DIRECT_MTS">Direct MTS</option>
          </Select>
        </Field>
        <Button variant="secondary" leadingIcon={RefreshCw} onClick={() => void reload()}>
          Refresh
        </Button>
      </section>

      {error && <FulfillmentExceptionAlert title={error.title} message={error.message} />}

      <Card flushBody title="Sales orders" subtitle={`${filtered.length} shown · EPC documents only`}>
        {loading ? (
          <LoadingState inline text="Loading orders…" className="p-4" />
        ) : filtered.length === 0 ? (
          <p className="p-4 text-sm text-muted">
            No sales orders yet. Create from an approved quotation, an agreement release, or Direct MTS.
          </p>
        ) : isSalesStaff(currentUser) ? (
          <SalesOrdersTable orders={filtered} onOpen={onOpen} className={IN_CARD} />
        ) : (
          <Table raised minWidth={920} className={IN_CARD}>
            <THead>
              <Tr>
                <Th>Order</Th>
                <Th>Customer</Th>
                <Th>Origin / mode</Th>
                <Th>Status</Th>
                <Th>Integration</Th>
                <Th>Cable</Th>
              </Tr>
            </THead>
            <TBody>
              {filtered.map((o) => {
                const line = o.lines?.[0];
                return (
                  <Tr
                    key={o.id}
                    tone={fulfillmentRowTone(o.status)}
                    className="cursor-pointer"
                    onClick={() => onOpen(o.id)}
                  >
                    <Td>
                      <RowNumber onClick={(e) => { e.stopPropagation(); onOpen(o.id); }}>{o.salesOrderNumber}</RowNumber>
                    </Td>
                    <Td className="min-w-[150px] wrap-anywhere">{o.customerName}</Td>
                    <Td>
                      <OriginModeBadges origin={o.orderOrigin} mode={o.orderFulfillmentMode} />
                    </Td>
                    <Td>
                      <OperationalStatusBadge status={o.status} />
                    </Td>
                    <Td>
                      <IntegrationFutureBadge status={o.integrationStatus} />
                    </Td>
                    <Td className="min-w-[200px] max-w-[280px] wrap-anywhere">
                      {line ? (
                        <>
                          <b className="block font-semibold">{line.materialNumber || '—'}</b>
                          <span className="block text-[13px] text-muted">{line.itemDescription}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function AgreementsPane({
  token,
  canRelease,
  detailId,
  crumbs,
  onOpen,
  onCloseDetail,
  onOpenOrder,
}: {
  token: string;
  canRelease: boolean;
  detailId: string | null;
  crumbs: Breadcrumb[];
  onOpen: (id: string) => void;
  onCloseDetail: () => void;
  onOpenOrder: (id: string) => void;
}) {
  const [agreements, setAgreements] = useState<SalesAgreementDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setAgreements(await listSalesAgreementsApi(token));
    } catch (err) {
      setError(formatFulfillmentError(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (detailId) {
    return (
      <SalesAgreementDetailView
        token={token}
        id={detailId}
        canRelease={canRelease}
        crumbs={crumbs}
        onBack={onCloseDetail}
        onOpenOrder={onOpenOrder}
        onUpdated={reload}
      />
    );
  }

  return (
    <div className="space-y-3">
      {error && <FulfillmentExceptionAlert title={error.title} message={error.message} />}
      <Card
        flushBody
        title="Sales agreements"
        subtitle="Committed totals, remaining qty, releases"
        action={
          <Button variant="secondary" leadingIcon={RefreshCw} onClick={() => void reload()}>
            Refresh
          </Button>
        }
      >
        {loading ? (
          <LoadingState inline text="Loading agreements…" className="p-4" />
        ) : agreements.length === 0 ? (
          <p className="p-4 text-sm text-muted">
            No agreements yet. Commercially approve a quotation as Sales Agreement, then create from the inquiry
            workspace.
          </p>
        ) : (
          <Table raised minWidth={820} className={IN_CARD}>
            <THead>
              <Tr>
                <Th>Agreement</Th>
                <Th>Customer</Th>
                <Th numeric>Committed</Th>
                <Th numeric>Released</Th>
                <Th numeric>Remaining</Th>
                <Th>Status</Th>
                <Th>Integration</Th>
              </Tr>
            </THead>
            <TBody>
              {agreements.map((a) => (
                <Tr
                  key={a.id}
                  tone={fulfillmentRowTone(a.status)}
                  className="cursor-pointer"
                  onClick={() => onOpen(a.id)}
                >
                  <Td>
                    <RowNumber onClick={(e) => { e.stopPropagation(); onOpen(a.id); }}>{a.agreementNumber}</RowNumber>
                  </Td>
                  <Td className="min-w-[150px] wrap-anywhere">{a.customerName}</Td>
                  <Td numeric>
                    <QtyCell value={a.totalCommittedQuantity} uom={a.quantityUom} />
                  </Td>
                  <Td numeric>
                    <QtyCell value={a.totalReleasedQuantity} uom={a.quantityUom} />
                  </Td>
                  <Td numeric>
                    <QtyCell value={a.remainingQuantity} uom={a.quantityUom} />
                  </Td>
                  <Td>
                    <OperationalStatusBadge status={a.status} />
                  </Td>
                  <Td>
                    <IntegrationFutureBadge status={a.integrationStatus} />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export { SalesOrdersTable };
