import type { SalesOrderStatus } from '../../types';

/** API lifecycle used for customer DRAFT / CONFIRMED tabs. */
export type ApiOrderLifecycle = 'DRAFT' | 'CONFIRMED' | 'CANCELLED' | 'OTHER';

export function toApiLifecycle(apiStatus: string | undefined): ApiOrderLifecycle {
  switch (String(apiStatus || '').toUpperCase()) {
    case 'DRAFT':
      return 'DRAFT';
    case 'CONFIRMED':
      return 'CONFIRMED';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'OTHER';
  }
}

export type CustomerOrderTab = 'ALL' | 'DRAFT' | 'CONFIRMED';

/** Customer KPI / nav hints → initial customer card. No hint (or "All") opens on All. */
export function customerTabFromFilter(filter: SalesOrderStatus | 'All' | undefined): CustomerOrderTab {
  if (filter === undefined || filter === 'All') return 'ALL';
  if (filter === 'Delivered' || filter === 'Open' || filter === 'Invoiced' || filter === 'Closed') return 'CONFIRMED';
  return 'DRAFT';
}

export interface SalesOrderSearchFields {
  soNumber: string;
  orderDate: string;
  deliveryDate: string;
  customerName: string;
  customerCode?: string;
  projectName: string;
}

/** "03/12/2026" → "2026-12-03", "03/12" → "-12-03", "12/2026" → "2026-12"; anything else → null. */
function dayFirstDateToIso(text: string): string | null {
  const full = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (full) return `${full[3]}-${full[2].padStart(2, '0')}-${full[1].padStart(2, '0')}`;
  const monthYear = text.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (monthYear) return `${monthYear[2]}-${monthYear[1].padStart(2, '0')}`;
  const dayMonth = text.match(/^(\d{1,2})[/.](\d{1,2})$/);
  if (dayMonth) return `-${dayMonth[2].padStart(2, '0')}-${dayMonth[1].padStart(2, '0')}`;
  return null;
}

/**
 * Sales Order search: SO number (partial), order or delivery date (ISO full or partial such as
 * 2026-12-03 / 2026-12, or day-first 03/12/2026), and customer name / code / project.
 */
export function salesOrderMatchesSearch(order: SalesOrderSearchFields, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const dates = [order.orderDate, order.deliveryDate].map((d) => String(d || '').toLowerCase());
  const iso = dayFirstDateToIso(q);
  if (iso && dates.some((d) => d.includes(iso))) return true;
  const text = [order.soNumber, order.customerName, order.customerCode, order.projectName, ...dates]
    .map((v) => String(v || '').toLowerCase())
    .filter((v) => v && v !== '—');
  return text.some((v) => v.includes(q));
}
/** Customer-visible order fields only (defense in depth if API projection slips). */
export const CUSTOMER_ORDER_DETAIL_ALLOWED_KEYS = [
  'id',
  'salesOrderNumber',
  'status',
  'customerName',
  'customerReference',
  'currency',
  'createdAt',
  'requestedDeliveryDate',
  'projectName',
  'grandTotal',
  'shipTo',
  'commercialOffer',
  'formDetails',
  'documentApprovedAt',
  'lines',
] as const;

export const CUSTOMER_ORDER_LINE_ALLOWED_KEYS = [
  'lineNumber',
  'materialNumber',
  'itemDescription',
  'quantity',
  'quantityUom',
  'unitPrice',
  'lineAmount',
] as const;

export function stripOrderForCustomerDisplay(order: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const key of CUSTOMER_ORDER_DETAIL_ALLOWED_KEYS) {
    if (key in order) next[key] = order[key];
  }
  if (Array.isArray(order.lines)) {
    next.lines = order.lines.map((line) => {
      const raw = line && typeof line === 'object' ? (line as Record<string, unknown>) : {};
      const out: Record<string, unknown> = {};
      for (const key of CUSTOMER_ORDER_LINE_ALLOWED_KEYS) {
        if (key in raw) out[key] = raw[key];
      }
      return out;
    });
  }
  return next;
}
