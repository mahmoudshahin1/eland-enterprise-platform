import { httpClient } from '../api/httpClient';
import type { SalesAction, SalesActionFlags, SalesWorkbenchState } from '../domain/salesWorkbench';
import type { SalesStatusCounts } from '../domain/salesStatusGroups';
import type { SalesTimeline } from '../domain/salesSlaTimeline';

export interface SalesRequestDto {
  id: string;
  inquiryNumber: string;
  customerName: string;
  vip: boolean;
  tcrNumbers: string[];
  cableSummary: string;
  cableCodes: string[];
  lineCount: number;
  value: number | null;
  currency: string | null;
  assigneeUserId: string | null;
  assigneeName: string | null;
  state: SalesWorkbenchState;
  /** The customer's reason when the state is "Cancelled by the customer". */
  customerCancelReason?: string | null;
  /** The customer asked to cancel after the sales order was created; Sales has not answered yet. */
  cancelRequestPending?: boolean;
  hasTechnicalOfficeLines: boolean;
  receivedAt: string;
  updatedAt: string;
  actions: SalesActionFlags;
}

export interface SalesLineDto {
  id: string;
  lineNumber: number;
  materialNumber: string | null;
  description: string;
  quantity: number;
  uom: string;
  lengthMeters: number;
  tcr: { id: string; requestNumber: string; state: string | null } | null;
  /**
   * `breakdownWithheld`: the server keeps the cost breakdown from a Sales representative on a Sales quotation (preview
   * null) and sends only the drum facts offer readiness needs (`assumedDrumPlan`, `unpricedDrums`: drum codes, no prices).
   */
  costing: {
    label: 'Costing Approved' | 'Auto-Costed VIP' | null;
    preview: unknown;
    breakdownWithheld?: boolean;
    assumedDrumPlan?: boolean;
    unpricedDrums?: string[];
  } | null;
}

export interface SalesDetailDto {
  inquiry: {
    id: string;
    inquiryNumber: string;
    status: string;
    customerName: string;
    contactPerson: string | null;
    currency: string;
    incoterms: string | null;
    paymentTerms: string | null;
    deliveryTerms: string | null;
    projectName: string | null;
    requestedDeliveryDate: string | null;
    notes: string | null;
    outcome: string | null;
    outcomeReason: string | null;
    quotation: { id: string; quotationNumber: string; versionNo: number; status: string; issuedAt: string | null } | null;
  };
  vip: boolean;
  assigneeUserId: string | null;
  assigneeName: string | null;
  state: SalesWorkbenchState;
  lines: SalesLineDto[];
  tcrs: Array<{ id: string; requestNumber: string; state: string | null }>;
  timeline: SalesTimeline;
  actions: SalesActionFlags;
  /** An ordinary customer's request on the Technical Office path: its next steps are on the quotation page. */
  onPath?: boolean;
  /** The files the customer sent with the request. */
  requestFiles?: Array<{ id: string; fileName: string; byteSize: number }>;
  /** The customer's cancellation: a request waiting for Sales after the sales order, its answer, or a direct cancel. */
  customerCancel?: {
    inquiryCancelled: boolean;
    note: string | null;
    request: {
      requestedAt: string;
      requestedBy: string | null;
      reason: string;
      status: 'PENDING' | 'CONFIRMED' | 'DECLINED';
      decidedAt: string | null;
      decidedBy: string | null;
      replyReason: string | null;
    } | null;
    canDecide: boolean;
  };
}

const BASE = '/api/sales-workbench';

export async function listSalesWorkbenchApi(token: string) {
  return httpClient.get<{ requests: SalesRequestDto[]; statusCounts: SalesStatusCounts; canAssign: boolean }>(BASE, { token });
}

export async function listSalesUsersApi(token: string): Promise<Array<{ userId: string; name: string }>> {
  return (await httpClient.get<{ users: Array<{ userId: string; name: string }> }>(`${BASE}/sales-users`, { token })).users;
}

export async function getSalesDetailApi(token: string, id: string): Promise<SalesDetailDto> {
  return (await httpClient.get<{ detail: SalesDetailDto }>(`${BASE}/${encodeURIComponent(id)}`, { token })).detail;
}

const PATH: Record<SalesAction, string> = {
  assign: 'assign',
  take: 'take',
  release: 'release',
  mark_won: 'mark-won',
  mark_lost: 'mark-lost',
  return_to_costing: 'return-to-costing',
  return_to_technical_office: 'return-to-technical-office',
};

export async function salesActionApi(
  token: string,
  id: string,
  action: SalesAction,
  body: { userId?: string; reason?: string } = {}
): Promise<SalesDetailDto> {
  return (await httpClient.post<{ detail: SalesDetailDto }>(`${BASE}/${encodeURIComponent(id)}/${PATH[action]}`, body, { token })).detail;
}

export async function salesQuotationStepApi(token: string, id: string, step: 'generate' | 'send'): Promise<SalesDetailDto> {
  return (await httpClient.post<{ detail: SalesDetailDto }>(`${BASE}/${encodeURIComponent(id)}/quotation/${step}`, {}, { token })).detail;
}

/** Answer a customer's cancel request: confirm cancels the inquiry and its sales order; decline needs a reply. */
export async function salesCancelRequestDecisionApi(
  token: string,
  id: string,
  decision: 'confirm' | 'decline',
  reason?: string
): Promise<SalesDetailDto> {
  return (
    await httpClient.post<{ detail: SalesDetailDto }>(
      `${BASE}/${encodeURIComponent(id)}/cancel-request/${decision}`,
      decision === 'decline' ? { reason } : {},
      { token }
    )
  ).detail;
}
