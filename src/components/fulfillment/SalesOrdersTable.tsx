import React from 'react';
import type { EpcSalesOrderDto } from '../../services/commercialFulfillmentApiService';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { RowNumber } from '../ui/Row';
import { fulfillmentRowTone, OperationalStatusBadge } from './FulfillmentUi';

const dayText = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** What Sales reads on My Orders: the order, the quotation and customer PO it came from, its state and its total. */
export function SalesOrdersTable({ orders, onOpen, className }: { orders: EpcSalesOrderDto[]; onOpen: (id: string) => void; className?: string }) {
  return (
    <Table raised minWidth={920} className={className}>
      <THead>
        <Tr>
          <Th>Order</Th>
          <Th>Date</Th>
          <Th>Customer</Th>
          <Th>Quotation</Th>
          <Th>Customer PO</Th>
          <Th numeric>Cables</Th>
          <Th>Status</Th>
          <Th numeric>Total</Th>
        </Tr>
      </THead>
      <TBody>
        {orders.map((o) => (
          <Tr key={o.id} tone={fulfillmentRowTone(o.status)} className="cursor-pointer" onClick={() => onOpen(o.id)}>
            <Td>
              <RowNumber onClick={(e) => { e.stopPropagation(); onOpen(o.id); }}>{o.salesOrderNumber}</RowNumber>
            </Td>
            <Td className="whitespace-nowrap">{dayText(o.createdAt)}</Td>
            <Td className="min-w-[150px] wrap-anywhere">
              {o.customerName}
              {o.projectName ? <span className="block text-[12px] text-muted">{o.projectName}</span> : null}
            </Td>
            <Td className="whitespace-nowrap">{o.commercialOffer ? `${o.commercialOffer.quotationNumber} V${o.commercialOffer.versionNo}` : '—'}</Td>
            <Td className="max-w-[160px] wrap-anywhere">{o.customerReference || '—'}</Td>
            <Td numeric>{o.lines?.length ?? 0}</Td>
            <Td><OperationalStatusBadge status={o.status} /></Td>
            <Td numeric className="whitespace-nowrap">{orderTotalText(o)}</Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

function orderTotalText(order: EpcSalesOrderDto): string {
  const total = order.grandTotal == null ? null : Number(order.grandTotal);
  if (total == null || !Number.isFinite(total)) return '—';
  return `${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${order.currency || ''}`.trim();
}
