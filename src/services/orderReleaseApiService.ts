/** Client for /api/order-release (rc5): sales order release queue, stage actions and the commercial audit trail. */
import type { ReleaseCheck, ReleaseStage } from '../domain/salesOrderRelease';

export interface ReleaseQueueRow {
  salesOrderId: string;
  salesOrderNumber: string;
  customerName: string;
  currency: string;
  totalValue: number | null;
  totalQuantityKm: number | null;
  lineCount: number;
  stage: ReleaseStage;
  stageLabel: string;
  owner: string;
  stageStartedAt: string;
  hoursInStage: number;
  late: boolean;
  returnedReason: string | null;
  started: boolean;
  /** R13-10B: the order's latest revision (0 = Rev.0) and whether an amendment waits for the Sales owner's approval. */
  revisionNo?: number;
  amendmentPending?: boolean;
}

export interface ReleaseCapabilities {
  view: boolean;
  po: boolean;
  finance: boolean;
  money?: boolean;
  technical: boolean;
}

export interface ReleaseQueue {
  rows: ReleaseQueueRow[];
  counts: Record<ReleaseStage, number>;
  capabilities: ReleaseCapabilities;
}

export interface ReleaseEvent {
  id: string;
  action: string;
  fromStage: string | null;
  toStage: string | null;
  overridden: boolean;
  note: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface WorkOrder {
  workOrder: string;
  lineNumber: number;
  materialNumber: string | null;
  description: string;
  quantity: number | null;
  quantityUom: string;
  drums: string | null;
  plannedFinish: string | null;
}

export interface ReleaseDetail {
  salesOrder: {
    id: string;
    salesOrderNumber: string;
    customerName: string;
    customerReference: string | null;
    status: string;
    currency: string;
    paymentTerms: string | null;
    incoterms: string | null;
    inquiryId: string | null;
    createdAt: string;
    lines: Array<{
      lineNumber: number;
      materialNumber: string | null;
      description: string;
      quantity: number | null;
      quantityUom: string;
      lineAmount: number | null;
      drumType: string | null;
      drumQuantity: number | null;
      cuttingLengthMeters: number | null;
    }>;
    figures: { currency: string; totalValue: number | null; totalQuantityKm: number | null; paymentTerms?: string | null };
  };
  release: {
    id: string;
    stage: ReleaseStage;
    stageLabel: string;
    owner: string;
    stageStartedAt: string;
    hoursInStage: number;
    targetHours: number | null;
    late: boolean;
    po: { poNumber: string | null; poDate: string | null; poValue: number | null; poCurrency: string | null; poQuantityKm: number | null; poNote: string | null };
    workOrders: WorkOrder[];
    returnedReason: string | null;
    releasedAt: string | null;
    events: ReleaseEvent[];
  };
  checks: { po: ReleaseCheck[]; finance: ReleaseCheck[]; technical: ReleaseCheck[] };
  finance: { asOfDate?: string | null; currency?: string | null; creditLimit: number | null; creditUsed: number | null; overdueAmount: number | null; source?: string | null } | null;
}

export interface AuditRow {
  id: string;
  at: string;
  actorName: string | null;
  entity: string;
  entityId: string;
  action: string;
  message: string | null;
}

async function call<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/order-release${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  return body as T;
}

export const fetchReleaseQueue = (token: string, stage?: ReleaseStage) =>
  call<ReleaseQueue>(token, stage ? `?stage=${encodeURIComponent(stage)}` : '');

export const fetchRelease = (token: string, salesOrderId: string) =>
  call<ReleaseDetail>(token, `/${encodeURIComponent(salesOrderId)}`);

export interface PoForm {
  poNumber: string;
  poDate: string;
  poCurrency: string;
  poValue: string;
  poQuantityKm: string;
  poNote: string;
}

export const savePo = (token: string, id: string, po: PoForm) =>
  call<ReleaseDetail>(token, `/${encodeURIComponent(id)}/po`, { method: 'PUT', body: JSON.stringify(po) });

export const validatePo = (token: string, id: string, po: PoForm, overrideReason?: string) =>
  call<ReleaseDetail>(token, `/${encodeURIComponent(id)}/validate-po`, { method: 'POST', body: JSON.stringify({ ...po, overrideReason }) });

export const releaseFinance = (token: string, id: string, overrideReason?: string) =>
  call<ReleaseDetail>(token, `/${encodeURIComponent(id)}/finance-release`, { method: 'POST', body: JSON.stringify({ overrideReason }) });

export const releaseTechnical = (
  token: string,
  id: string,
  body: { overrideReason?: string; workOrders: Array<{ lineNumber: number; plannedFinish: string | null }> }
) => call<ReleaseDetail>(token, `/${encodeURIComponent(id)}/technical-release`, { method: 'POST', body: JSON.stringify(body) });

export const returnStage = (token: string, id: string, reason: string) =>
  call<ReleaseDetail>(token, `/${encodeURIComponent(id)}/return`, { method: 'POST', body: JSON.stringify({ reason }) });

export const fetchAudit = (token: string, q: string, entity: string, filters: { actorId?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}) => {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (entity) p.set('entity', entity);
  if (filters.actorId) p.set('actorId', filters.actorId);
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  p.set('page', String(filters.page || 1));
  p.set('pageSize', String(filters.pageSize || 50));
  return call<{ events: AuditRow[]; entities: Array<{ entity: string; count: number }>; total: number; page: number; pageSize: number; hasNext: boolean }>(token, `/audit?${p.toString()}`);
};
