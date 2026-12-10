/**
 * Groups custom cable requests into one ticket per inquiry (pure).
 * A ticket is OPEN while any of its cables is still being worked on and CLOSED once every cable is closed
 * (sales order created, rejected or cancelled by the customer).
 */

import type { CustomerCableRequestDto } from './customerCableRequestView';

export type CableTicketStatus = 'OPEN' | 'CLOSED';

export interface CableRequestTicket {
  key: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  cables: CustomerCableRequestDto[];
  openCount: number;
  closedCount: number;
  status: CableTicketStatus;
  submittedAt: string;
  closedAt: string | null;
}

export function isCableClosed(request: CustomerCableRequestDto): boolean {
  const holder = request.lifecycle.holderDepartment;
  return holder === 'CLOSED' || holder === 'SALES_ORDER';
}

export function groupCableRequestsIntoTickets(requests: readonly CustomerCableRequestDto[]): CableRequestTicket[] {
  const byKey = new Map<string, CustomerCableRequestDto[]>();
  for (const request of requests) {
    const key = request.inquiryId || `request:${request.id}`;
    const list = byKey.get(key);
    if (list) list.push(request);
    else byKey.set(key, [request]);
  }
  const tickets: CableRequestTicket[] = [];
  for (const [key, list] of byKey) {
    const cables = [...list].sort((a, b) => (a.lineNumber ?? 0) - (b.lineNumber ?? 0) || a.requestNumber.localeCompare(b.requestNumber));
    const closedCount = cables.filter(isCableClosed).length;
    const status: CableTicketStatus = closedCount === cables.length ? 'CLOSED' : 'OPEN';
    const submittedAt = cables.map((c) => c.submittedAt).sort()[0];
    const closedDates = cables.map((c) => c.closedAt).filter((d): d is string => Boolean(d)).sort();
    tickets.push({
      key,
      inquiryId: cables[0].inquiryId,
      inquiryNumber: cables[0].inquiryNumber,
      cables,
      openCount: cables.length - closedCount,
      closedCount,
      status,
      submittedAt,
      closedAt: status === 'CLOSED' ? closedDates[closedDates.length - 1] ?? null : null,
    });
  }
  // Open tickets first, newest first within each group.
  return tickets.sort((a, b) => (a.status === b.status ? b.submittedAt.localeCompare(a.submittedAt) : a.status === 'OPEN' ? -1 : 1));
}
