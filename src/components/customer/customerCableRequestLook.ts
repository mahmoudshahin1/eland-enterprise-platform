import type { CustomerCableRequestDto } from '../../services/customerCableRequestApiService';
import type { BadgeTone } from '../ui';
import { rowTone, type RowTone } from '../ui/rowTone';

/** The chip and the edge colour of a request, by who holds it now. */
export function requestLook(r: CustomerCableRequestDto): { badge: BadgeTone; row: RowTone } {
  switch (r.lifecycle.holderDepartment) {
    case 'SALES_ORDER':
      return { badge: 'success', row: rowTone({ done: true }) };
    case 'COSTING':
      return { badge: 'warning', row: rowTone({ waiting: true }) };
    case 'CLOSED':
      // A request the customer cancelled is closed too, but nothing refused it.
      return r.lifecycle.steps.some((s) => s.status === 'rejected') && !/cancel/i.test(r.lifecycle.customerLabel)
        ? { badge: 'error', row: rowTone({ stopped: true }) }
        : { badge: 'neutral', row: rowTone({}) };
    default:
      return { badge: 'info', row: rowTone({ active: true }) };
  }
}

export const day = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export function stepIndex(r: CustomerCableRequestDto): number {
  const i = r.lifecycle.steps.findIndex((s) => s.status === 'current' || s.status === 'rejected');
  return i < 0 ? r.lifecycle.steps.length : i;
}
