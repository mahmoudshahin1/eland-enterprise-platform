import type { CustomerOrderTrackingRow } from '../../services/customerPortalApiService';
import { soLineLengthKm } from '../../domain/salesOrderLineLength';
import type { BadgeTone } from '../ui';
import { rowTone, type RowTone } from '../ui/rowTone';

/** Texts and colours shared by the four tabs of the customer's sales orders page. */
export const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const money = (v: unknown, currency = 'USD') =>
  `${num(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export const day = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export function itemsSummary(o: CustomerOrderTrackingRow): string {
  const lines = o.lines || [];
  const parts = lines.slice(0, 2).map((l) => {
    const km = soLineLengthKm(l as never);
    const qtyText = km != null ? `${km.toLocaleString(undefined, { maximumFractionDigits: 3 })} km` : '—';
    return `${l.materialNumber || l.itemDescription || 'Line ' + l.lineNumber} (${qtyText})`;
  });
  return parts.join(' · ') + (lines.length > 2 ? ` +${lines.length - 2}` : '') || '—';
}

export const lineCountLabel = (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`;

/** The chip and the edge colour of an order row, by the order's own status and release stage. */
export function customerOrderLook(order: Pick<CustomerOrderTrackingRow, 'status' | 'release'>): { badge: BadgeTone; row: RowTone } {
  const status = String(order.status || '').toUpperCase();
  if (status === 'CANCELLED') return { badge: 'neutral', row: rowTone({}) };
  if (status === 'DRAFT') return { badge: 'warning', row: rowTone({ urgent: true }) };
  if (order.release?.stage === 'RELEASED') return { badge: 'success', row: rowTone({ done: true }) };
  return { badge: 'info', row: rowTone({ active: true }) };
}
