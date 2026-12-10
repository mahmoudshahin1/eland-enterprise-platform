/** List helpers of the customer "Custom Cable Requests" page: KPI cards, counts and filtering (pure). */

import type { KpiCardDefinition } from './customerListKpi';
import type { CustomerCableRequestDto } from './customerCableRequestView';
import { customerCableKpiBucket, type CustomerCableKpiBucket } from './customerCableLifecycle';

export type CableRequestStatusFilter = '' | CustomerCableKpiBucket | 'REJECTED';

export const CABLE_REQUEST_KPI_CARDS: readonly KpiCardDefinition<CustomerCableKpiBucket>[] = [
  { bucket: 'TOTAL', label: 'Total Requests', tone: 'neutral' },
  { bucket: 'TECHNICAL_OFFICE', label: 'In Technical Office', tone: 'info' },
  { bucket: 'COSTING', label: 'In Costing', tone: 'copper' },
  { bucket: 'SALES', label: 'In Sales', tone: 'muted' },
  { bucket: 'COMPLETED', label: 'Completed', caption: 'Sales order created', tone: 'success' },
];

export const CABLE_REQUEST_STATUS_OPTIONS: ReadonlyArray<{ value: CableRequestStatusFilter; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'TECHNICAL_OFFICE', label: 'In Technical Office' },
  { value: 'COSTING', label: 'In Costing' },
  { value: 'SALES', label: 'In Sales' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'REJECTED', label: 'Not accepted' },
];

export const CABLE_REQUEST_SEARCH_PLACEHOLDER = 'Search by TCR number, inquiry number or cable';

export function cableRequestBucketCounts(requests: readonly CustomerCableRequestDto[]): Record<CustomerCableKpiBucket, number> {
  const counts: Record<CustomerCableKpiBucket, number> = { TECHNICAL_OFFICE: 0, COSTING: 0, SALES: 0, COMPLETED: 0 };
  for (const request of requests) {
    const bucket = customerCableKpiBucket(request.lifecycle.holderDepartment);
    if (bucket) counts[bucket] += 1;
  }
  return counts;
}

export function filterCableRequests(
  requests: readonly CustomerCableRequestDto[],
  search: string,
  status: CableRequestStatusFilter
): CustomerCableRequestDto[] {
  const q = search.trim().toLowerCase();
  return requests.filter((request) => {
    if (status === 'REJECTED') {
      if (request.lifecycle.holderDepartment !== 'CLOSED') return false;
    } else if (status && customerCableKpiBucket(request.lifecycle.holderDepartment) !== status) {
      return false;
    }
    if (!q) return true;
    return [request.requestNumber, request.inquiryNumber, request.construction].some((v) => (v || '').toLowerCase().includes(q));
  });
}
