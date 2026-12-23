/** Client for Sales Order revisions (R13-10B): the list, the comparison and the one write, "Approve Sales Order Amendment". */
import { httpClient } from '../api/httpClient';
import type { RevisionDifference } from '../domain/salesOrderRevision/salesOrderRevisionRules';

export type { RevisionDifference };

export interface RevisionDto {
  id: string;
  revNo: number;
  label: string;
  quotationId: string | null;
  quotationNumber: string | null;
  quotationVersionNo: number | null;
  approvedBy: string;
  approvedAt: string;
  reason: string;
  previousRevisionId: string | null;
  amendmentId: string | null;
  lineCount: number;
}

export interface AmendmentDto {
  id: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'SUPERSEDED';
  path: 'A' | 'B';
  fromRevNo: number | null;
  toQuotationId: string;
  toQuotationNumber: string | null;
  toQuotationVersionNo: number | null;
  preparedBy: string;
  preparedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  supersededByAmendmentId: string | null;
}

export interface SalesOrderRevisionsDto {
  salesOrderId: string;
  salesOrderNumber: string;
  status: string;
  integrationStatus: string;
  currentRevNo: number;
  currentLabel: string;
  revisions: RevisionDto[];
  amendments: AmendmentDto[];
  pending: AmendmentDto | null;
  canApprove: boolean;
  approveBlockedReason: string | null;
  /** Why the order itself can no longer be amended (server's words), or null. */
  orderRefusal?: string | null;
  sentToErp?: boolean;
}

export interface RevisionComparisonDto {
  from: string;
  to: string;
  differences: RevisionDifference[];
}

const enc = encodeURIComponent;

export const salesOrderRevisionApi = {
  /** The live Sales Order of the inquiry's family (null when it has none). */
  forInquiry: (token: string, inquiryId: string) => httpClient.get<{ salesOrder: { salesOrderNumber: string; status: string } | null }>(`/api/sales-orders/by-inquiry/${enc(inquiryId)}`, { token }).then((r) => r.salesOrder),
  list: (token: string, orderIdOrNumber: string) => httpClient.get<SalesOrderRevisionsDto>(`/api/sales-orders/${enc(orderIdOrNumber)}/revisions`, { token }),
  compare: (token: string, orderIdOrNumber: string, from: number, to: number | 'pending') =>
    httpClient.get<RevisionComparisonDto>(`/api/sales-orders/${enc(orderIdOrNumber)}/revisions/compare?from=${from}&to=${to}`, { token }),
  approve: (token: string, amendmentId: string, reason: string) =>
    httpClient.post<{ amendmentId: string; salesOrderNumber: string; revNo: number; label: string }>(`/api/sales-orders/amendments/${enc(amendmentId)}/approve`, { reason }, { token }),
};
