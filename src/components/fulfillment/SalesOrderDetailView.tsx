import React, { useEffect, useRef, useState } from 'react';
import { Database, PackageCheck, Truck, UserRound } from 'lucide-react';
import { CableMarks, mayReadCableMarks } from '../quotation-flow/CableMarks';
import { useAuth } from '../../context/AuthContext';
import { isInternalTabAllowed } from '../../domain/internalNavPolicy';
import { liveTopics } from '../../domain/liveTopics';
import { formatSoLineLength } from '../../domain/salesOrderLineLength';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { formatFulfillmentError, getSalesOrderApi, type EpcSalesOrderDto } from '../../services/commercialFulfillmentApiService';
import { buildSalesOrderTraceability } from '../../services/commercialFulfillmentWorkflow';
import { SalesOrderFormPanel } from '../common/SalesOrderFormPanel';
import { InquiryLifecyclePanel } from '../inquiry-quotation/InquiryLifecyclePanel';
import { TechQuoteCableSection } from '../quotation-flow/TechQuoteCableSection';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { KeyFacts, type KeyFact } from '../ui/KeyFacts';
import { LoadingState } from '../ui/LoadingState';
import { PageHeader, type Breadcrumb } from '../ui/PageHeader';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import {
  DoneNote,
  DrumCuttingSummary,
  FulfillmentExceptionAlert,
  IntegrationFutureBadge,
  OperationalStatusBadge,
  OriginModeBadges,
  TraceabilityRail,
} from './FulfillmentUi';

/** The order with the form Sales fills in: the server sends it to staff with the order. */
type OrderWithForm = EpcSalesOrderDto & { formDetails?: Record<string, string> | null };
const NO_FORM: Record<string, string> = {};

/**
 * Who the server lets save the form and approve the document (assertCanMutateCommercialFulfillment): staff whose role works
 * in Sales quotations, on top of the page's own check of the Sales permission. A Finance manager reads orders only.
 */
export function mayEditOrderForm(user: { userType?: string | null; roles?: readonly string[] | null; role?: string | null } | null | undefined): boolean {
  if (!user || user.userType !== 'internal') return false;
  return isInternalTabAllowed('sales_quotations', [...(user.roles || []), user.role || ''].filter(Boolean));
}

/** One sales order: its facts, its steps, its lines, and the Sales Order form Sales completes and sends. */
export function SalesOrderDetailView({
  token,
  id,
  crumbs,
  onBack,
  onOpenAgreement,
}: {
  token: string;
  id: string;
  crumbs: Breadcrumb[];
  onBack: () => void;
  onOpenAgreement: (id: string) => void;
}) {
  const { currentUser } = useAuth();
  const [order, setOrder] = useState<OrderWithForm | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  // Bumped by a live change to this order: reload in place (the page keeps showing the order meanwhile).
  const [liveVersion, setLiveVersion] = useState(0);
  const shownId = useRef<string | null>(null);
  useLiveRefresh([liveTopics.order(id)], () => setLiveVersion((v) => v + 1), { enabled: Boolean(token && id) });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (shownId.current !== id) setLoading(true);
      setError(null);
      try {
        const so = await getSalesOrderApi(token, id);
        if (!cancelled) {
          setOrder(so);
          shownId.current = id;
        }
      } catch (err) {
        if (!cancelled) setError(formatFulfillmentError(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, id, liveVersion]);

  if (loading) return <LoadingState text="Loading sales order…" />;
  // A reload that fails later keeps the order on the screen: the Sales Order Form on it may hold entries not saved yet.
  if (error && !order) {
    return (
      <div className="space-y-3">
        <Button variant="secondary" onClick={onBack}>
          ← Back to orders
        </Button>
        <FulfillmentExceptionAlert title={error.title} message={error.message} />
      </div>
    );
  }
  if (!order) return null;

  const steps = buildSalesOrderTraceability(order, {
    inquiryHref: (inquiryId) => `/internal/quotations?inquiry=${encodeURIComponent(inquiryId)}`,
  });
  const agreementId = order.agreementRelease?.agreement?.id;

  const inquiryId = order.inquiryId || order.quotation?.inquiryId || null;
  const status = String(order.status).toUpperCase();
  const facts: KeyFact[] = [
    { label: 'Ship to', value: order.shipTo || '—', icon: Truck },
    { label: 'Created by', value: `${order.createdBy || '—'}${order.createdAt ? ` · ${new Date(order.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}`, icon: UserRound },
    { label: 'Commitment', value: order.commitment?.commitmentNumber || (order.orderOrigin === 'DIRECT_MTS' ? 'None (Direct MTS)' : order.commitmentId || '—'), icon: PackageCheck },
    { label: 'D365 sales order #', value: order.d365SalesOrderNumber || 'Not posted yet', icon: Database },
  ];

  return (
    <div className="space-y-[18px]">
      {error && <FulfillmentExceptionAlert title={error.title} message={error.message} />}
      <PageHeader
        className="mb-0"
        breadcrumbs={[...crumbs, { label: order.salesOrderNumber }]}
        title={order.salesOrderNumber}
        description={
          <>
            {order.customerName}
            {order.customerReference ? ` · PO ${order.customerReference}` : ''}
            <span className="mt-2 flex flex-wrap items-center gap-1.5">
              <OperationalStatusBadge status={order.status} />
              <OriginModeBadges origin={order.orderOrigin} mode={order.orderFulfillmentMode} />
              <IntegrationFutureBadge status={order.integrationStatus} />
            </span>
          </>
        }
        actions={
          <>
            {inquiryId && (
              <>
                <a className="eq-btn" href={`/internal/order-release?order=${encodeURIComponent(order.id)}`}>
                  Open order release (PO · Finance · Production)
                </a>
                <a className="eq-btn2" href={`/internal/quotations?inquiry=${encodeURIComponent(inquiryId)}&tab=workflow`}>
                  Open the quotation
                </a>
              </>
            )}
            {agreementId && (
              <Button variant="secondary" onClick={() => onOpenAgreement(agreementId)}>
                Open related agreement
              </Button>
            )}
            <Button variant="secondary" onClick={onBack}>
              ← Back to orders
            </Button>
          </>
        }
      />

      {done && <DoneNote>{done}</DoneNote>}

      <KeyFacts cards facts={facts} label="Order facts" />

      {/* Full width: the panel draws its eight phases in one row and needs the room. */}
      {inquiryId && (
        <section className="eq-card" aria-label="Workflow status and lifecycle">
          <InquiryLifecyclePanel inquiryId={inquiryId} token={token} />
        </section>
      )}

      <div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0 space-y-[18px]">
          {inquiryId && mayReadCableMarks(currentUser) && <CableMarks token={token} inquiryId={inquiryId} />}

          <Card flushBody title="Lines — cable, drum & cutting">
            <Table minWidth={680} className="mt-3 rounded-t-none border-0 shadow-none">
              <THead>
                <Tr>
                  <Th>#</Th>
                  <Th>Cable</Th>
                  <Th>Length</Th>
                  <Th>Drum / cutting</Th>
                  <Th>Eng / BOM</Th>
                </Tr>
              </THead>
              <TBody>
                {(order.lines || []).map((l) => (
                  <Tr key={l.id}>
                    <Td>{l.lineNumber}</Td>
                    <Td className="min-w-[200px] wrap-anywhere">
                      <span className="flex items-center gap-3">
                        <TechQuoteCableSection line={{ description: l.itemDescription ?? '', cores: null, conductorMaterial: null, voltage: null }} />
                        <span className="min-w-0">
                          <b className="block font-semibold">{l.materialNumber || '—'}</b>
                          <span className="block text-[13px] text-muted">
                            {l.itemDescription}
                            {l.customerCableCode ? ` · Cust code ${l.customerCableCode}` : ''}
                          </span>
                        </span>
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap tabular-nums">{formatSoLineLength(l)}</Td>
                    <Td>
                      <DrumCuttingSummary
                        cuttingLengthMeters={l.cuttingLengthMeters}
                        numberOfCuts={l.numberOfCuts}
                        drumType={l.drumType}
                        drumQuantity={l.drumQuantity}
                        availableStockQuantity={l.availableStockQuantity}
                      />
                    </Td>
                    <Td className="whitespace-nowrap">{[l.engineeringRevision, l.bomVersion].filter(Boolean).join(' / ') || '—'}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Card>
        </div>

        <aside className="min-w-0 space-y-[18px]">
          <SalesOrderFormPanel
            key={order.id}
            orderId={order.id}
            soNumber={order.salesOrderNumber}
            customerName={order.customerName}
            isCustomer={false}
            canEdit={mayEditOrderForm(currentUser) && status !== 'CANCELLED' && status !== 'SUPERSEDED'}
            confirmed={status === 'CONFIRMED'}
            formDetails={order.formDetails || NO_FORM}
            documentApprovedAt={order.documentApprovedAt || null}
            token={token}
            onChanged={(message) => {
              setDone(message);
              setLiveVersion((v) => v + 1);
            }}
          />
          <TraceabilityRail steps={steps} />
        </aside>
      </div>
    </div>
  );
}
