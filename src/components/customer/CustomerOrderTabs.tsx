import React from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CreditCard, FileText, Wallet } from 'lucide-react';
import type { CustomerOrderTrackingRow, CustomerStatementRow } from '../../services/customerPortalApiService';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import { Badge, Card, Steps, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { TABLE_PHONE_ROWS } from '../ui/Table';
import { rowTone } from '../ui/rowTone';
import { CustomerStats } from './CustomerStats';
import { day, money, num } from './customerOrderFormat';
import { RELEASE_TRACK, releaseTrackPosition, releaseTrackState, shipmentStatus } from './customerOrdersModel';

/** The Production, Shipments and Statement tabs of the customer's sales orders page. */

const MES_STAGES = ['Drawing', 'Stranding', 'Insulation', 'Armoring', 'Sheathing', 'Testing', 'Packing'];

const STATE_LABEL = { done: 'Done', now: 'Now', next: 'Upcoming' } as const;

/** The five steps after an order is placed, with what the open step means under them. */
export function OrderReleaseTrack({ order }: { order: CustomerOrderTrackingRow }) {
  const open = RELEASE_TRACK[releaseTrackPosition(order)];
  return (
    <Card title="Order release track" data-testid="customer-order-release-track">
      <Steps
        label="Order release track"
        items={RELEASE_TRACK.map((step, i) => {
          const state = releaseTrackState(order, i);
          return { title: `${i + 1}. ${step.title}`, note: STATE_LABEL[state], state: state === 'next' ? 'todo' : state };
        })}
      />
      {open ? (
        <p className="eq-muted mt-3">
          <b className="font-semibold text-ink">{open.title}:</b> {open.text}
        </p>
      ) : null}
    </Card>
  );
}

export function OrderProductionTab({
  orders,
  selected,
  onSelect,
}: {
  orders: CustomerOrderTrackingRow[];
  selected: CustomerOrderTrackingRow | null;
  onSelect: (id: string) => void;
}) {
  const workOrders = selected?.release?.workOrders || [];
  return (
    <div className="space-y-4" data-testid="customer-orders-production">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <label className="eq-label w-full sm:w-64">
            Order
            <select className="eq-input w-full" value={selected?.id || ''} onChange={(e) => onSelect(e.target.value)}>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>{o.salesOrderNumber}</option>
              ))}
            </select>
          </label>
          <p className="eq-muted">Release track and work orders for {selected?.salesOrderNumber || '—'}</p>
        </div>
      </Card>
      {selected ? (
        <>
          <OrderReleaseTrack order={selected} />
          {workOrders.length > 0 ? (
            <div className="space-y-2">
              <h2 className="eq-h2">Work orders</h2>
              <Table minWidth={720} className={`${TABLE_PHONE_ROWS} eq-stack-plain px-3`}>
                <THead>
                  <tr>
                    <Th>Work order</Th>
                    <Th numeric>Quantity</Th>
                    <Th>Planned finish</Th>
                    <Th>Production stages</Th>
                  </tr>
                </THead>
                <TBody>
                  {workOrders.map((w, i) => (
                    <tr key={i}>
                      <Td data-label="Work order" className="break-words">
                        <b className="font-semibold">{w.workOrder || `L${w.lineNumber ?? i + 1}`}</b>
                        <span className="block text-[13px] text-muted">{w.description || 'Cable line'}</span>
                      </Td>
                      <Td data-label="Quantity" numeric className="whitespace-nowrap">{w.quantityKm != null ? `${num(w.quantityKm).toLocaleString()} km` : '—'}</Td>
                      <Td data-label="Planned finish" className="whitespace-nowrap">{day(w.plannedFinish)}</Td>
                      <Td data-label="Production stages" className="text-[13px] !text-muted">{MES_STAGES.join(' · ')}</Td>
                    </tr>
                  ))}
                </TBody>
              </Table>
              <p className="eq-muted">Stage-by-stage progress (drawing → packing) appears once the plant MES feed is connected.</p>
            </div>
          ) : (
            <Card>
              <p className="eq-muted">Work orders are created when Energya releases this order to production.</p>
            </Card>
          )}
        </>
      ) : (
        <p className="eq-muted">No orders yet.</p>
      )}
    </div>
  );
}

export function OrderShipmentsTab({ orders }: { orders: CustomerOrderTrackingRow[] }) {
  return (
    <div className="space-y-3" data-testid="customer-orders-shipments">
      <Table raised minWidth={900} className={TABLE_PHONE_ROWS}>
        <THead>
          <tr>
            <Th>Loading plan</Th>
            <Th>Order</Th>
            <Th>Containers</Th>
            <Th>Drums</Th>
            <Th>Deliver to</Th>
            <Th>Status</Th>
            <Th>Requested delivery</Th>
          </tr>
        </THead>
        <TBody>
          {orders.map((o) => {
            const status = shipmentStatus(o);
            const planned = status.tone === 'now' && Boolean(o.containerPlan);
            const pending = status.tone === 'now' && !o.containerPlan;
            return (
              <Tr key={o.id} tone={rowTone({ waiting: pending, done: planned })}>
                <Td data-label="Loading plan">
                  <b className="eq-row-no">{o.containerPlan?.studyNumber || '—'}</b>
                  {o.containerPlan && o.inquiryId ? (
                    <Link className="eq-link block text-[13px]" to={customerInquiryDetailPath(o.inquiryId)} state={{ tab: 'container_study' }}>
                      Open the container study
                    </Link>
                  ) : null}
                </Td>
                <Td data-label="Order" className="whitespace-nowrap">{o.salesOrderNumber}</Td>
                <Td data-label="Containers">{o.containerPlan ? `${o.containerPlan.containerTypes || o.containerPlan.containers}` : '—'}</Td>
                <Td data-label="Drums" className="whitespace-nowrap">{o.containerPlan ? `${o.containerPlan.drums} drums` : '—'}</Td>
                <Td data-label="Deliver to" className="break-words">{o.shipTo || '—'}</Td>
                <Td data-label="Status"><Badge tone={planned ? 'success' : pending ? 'warning' : 'neutral'}>{status.label}</Badge></Td>
                <Td data-label="Requested delivery" className="whitespace-nowrap">{day(o.requestedDeliveryDate)}</Td>
              </Tr>
            );
          })}
          {orders.length === 0 && (
            <tr><td colSpan={7} className="text-center text-muted">No orders yet.</td></tr>
          )}
        </TBody>
      </Table>
      <p className="eq-muted">
        The loading plan is the container study of your inquiry. Packing list, bill of lading and certificates are added to{' '}
        <Link className="eq-link" to="/customer/documents">Documents</Link> when the shipment is booked.
      </p>
    </div>
  );
}

export function OrderStatementTab({ statement }: { statement: CustomerStatementRow[] }) {
  const latest = statement[0] || null;
  const currency = latest?.currency || 'USD';
  const figure = (value?: number | null) =>
    value == null ? '—' : num(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <div className="space-y-4" data-testid="customer-orders-statement">
      <CustomerStats
        label="Account figures"
        stats={[
          { id: 'used', label: `Credit used (${currency})`, value: figure(latest?.creditUsed), icon: CreditCard },
          { id: 'open', label: `Open invoices (${currency})`, value: figure(latest?.openInvoices), icon: FileText, tone: 'honey' },
          { id: 'overdue', label: `Overdue (${currency})`, value: figure(latest?.overdueAmount), icon: AlertCircle, tone: num(latest?.overdueAmount) > 0 ? 'late' : 'info' },
          { id: 'limit', label: `Credit limit (${currency})`, value: figure(latest?.creditLimit), icon: Wallet, tone: 'done' },
        ]}
      />
      <div className="space-y-2">
        <h2 className="eq-h2">Statement</h2>
        <p className="eq-muted">
          {latest ? `As of ${day(latest.asOfDate)} · payment terms ${latest.paymentTerms || '—'}` : 'Energya Finance has not published a statement for your account yet.'}
        </p>
        <Table minWidth={760} className={`${TABLE_PHONE_ROWS} eq-stack-plain px-3`}>
          <THead>
            <tr>
              <Th>As of date</Th>
              <Th numeric>Open invoices</Th>
              <Th numeric>Overdue</Th>
              <Th numeric>Credit used</Th>
              <Th>Payment terms</Th>
              <Th>Note</Th>
            </tr>
          </THead>
          <TBody>
            {statement.map((s, i) => (
              <tr key={i}>
                <Td data-label="As of date">{day(s.asOfDate)}</Td>
                <Td data-label="Open invoices" numeric>{s.openInvoices == null ? '—' : money(s.openInvoices, s.currency)}</Td>
                <Td data-label="Overdue" numeric>{s.overdueAmount == null ? '—' : money(s.overdueAmount, s.currency)}</Td>
                <Td data-label="Credit used" numeric>{s.creditUsed == null ? '—' : money(s.creditUsed, s.currency)}</Td>
                <Td data-label="Payment terms">{s.paymentTerms || '—'}</Td>
                <Td data-label="Note">{s.note || ''}</Td>
              </tr>
            ))}
            {statement.length === 0 && (
              <tr><td colSpan={6} className="text-center text-muted">No statement entries yet.</td></tr>
            )}
          </TBody>
        </Table>
        <p className="eq-muted">Figures are published by Energya Finance until the ERP is connected; invoice-level detail follows with the ERP link.</p>
      </div>
    </div>
  );
}
