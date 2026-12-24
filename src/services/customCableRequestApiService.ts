import { httpClient } from '../api/httpClient';
import type { CustomCableAction, CustomCableState } from '../domain/customCableWorkflow';
import type { RevisionDiff } from '../domain/quotationRevisionDiff';
import type { CustomCableStatusCounts } from '../domain/customCableStatusGroups';
import type { CableAttributes } from '../domain/cableWorkbook';
import type { CustomCableMatchPrefill, MatchedFieldsBreakdown } from '../domain/designBomCableMatch';

export type CustomCableStage = 'technical_office' | 'costing' | 'sales' | 'all';

export interface CustomCableRequestDto {
  id: string;
  requestNumber: string;
  state: CustomCableState;
  inquiryId: string | null;
  inquiryNumber: string | null;
  customerName: string | null;
  lineId: string | null;
  lineNumber: number | null;
  description: string;
  requestedLengthMeters: number | null;
  requestedQuantity: number | null;
  configuration: unknown;
  holderUserId: string | null;
  holderName: string | null;
  createdMaterialNumber: string | null;
  lastReason: string | null;
  lineCosted: boolean;
  processCode: string | null;
  approvedByUserName: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Item 16: the inquiry version the request belongs to. */
  inquiryVersion?: { versionNo: number; isCurrent: boolean; status: string | null; commercialMetadata: { portalLifecycle?: string } } | null;
  /** Item 16: who sent the request to the Technical Office. */
  sentByName?: string | null;
}

export interface CustomerCableLineStatusDto {
  requestId: string;
  lineId: string;
  lineNumber: number;
  state: CustomCableState;
  label: string;
  materialNumber: string | null;
  drumOptimizationAvailable: boolean;
}

export interface CreateCustomCableInput {
  materialNumber: string;
  outerDiameterMm: number;
  weightKgKm: number;
  bomLines: Array<{ rawMaterialCode: string; consumption: number; uom: string; stage?: string }>;
  description?: string;
  itemCode?: string;
  specificationCode?: string;
  attributes?: CableAttributes;
  parameters?: Record<string, string>;
}

const BASE = '/api/custom-cable-requests';

/** The list plus the pill counts over the caller's visible set (before pill filtering, after the co-worker filter). */
export async function listCustomCableWorkbench(
  token: string,
  stage: CustomCableStage = 'all',
  coworkerUserId?: string
): Promise<{ requests: CustomCableRequestDto[]; statusCounts: CustomCableStatusCounts }> {
  const coworker = coworkerUserId ? `&coworkerUserId=${encodeURIComponent(coworkerUserId)}` : '';
  return httpClient.get<{ requests: CustomCableRequestDto[]; statusCounts: CustomCableStatusCounts }>(
    `${BASE}?stage=${encodeURIComponent(stage)}${coworker}`,
    { token }
  );
}

export async function listCustomCableRequests(
  token: string,
  stage: CustomCableStage = 'all',
  coworkerUserId?: string
): Promise<CustomCableRequestDto[]> {
  return (await listCustomCableWorkbench(token, stage, coworkerUserId)).requests;
}

export interface CustomCableDetailDto {
  request: CustomCableRequestDto & { vip: boolean };
  cable: {
    materialNumber: string;
    outerDiameterMm: number;
    weightKgKm: number;
    approvalStatus: string;
    attributes: Record<string, string | null>;
    description: string;
    itemCode: string;
    specificationCode: string;
    parameters: Record<string, string>;
  } | null;
  bom: Array<{ rawMaterialCode: string; rawMaterialName: string | null; quantity: number; unit: string; processStage: string; bomVersion?: number }>;
  /** Which BOM `bom` shows; ONLY: its one version, none written; NONE_IN_FORCE: all the cable's lines. Older servers leave it out. */
  bomVersion?: { versionNo: number; basis: 'LINE' | 'IN_FORCE' | 'ONLY' } | { versionNo: null; basis: 'NONE_IN_FORCE' } | null;
  /** The reader (Sales) does not receive the bill of materials: `bom` is empty because of that, not because the cable has none. */
  bomHidden?: true;
  comments: Array<{ id: string; authorName: string; authorRole: string; content: string; createdAt: string }>;
  engineer: { userId: string | null; name: string | null };
  engineerHistory: Array<{ at: string; action: string; byName: string | null; holderUserId: string | null; holderName: string | null }>;
  timestamps: { openedAt: string; assignedAt: string | null; submittedForApprovalAt: string | null; approvedAt: string | null };
  sla: { totalMs: number | null; withEngineerMs: number | null; waitingForLeadMs: number | null };
  /** Prefill of the costing form; null for users outside Costing. */
  costingInputs: {
    currency: string;
    costingDate: string;
    copperUsdPerMt: number | null;
    aluminiumUsdPerMt: number | null;
    currencies: string[];
  } | null;
}

export async function getCustomCableDetailApi(token: string, requestId: string): Promise<CustomCableDetailDto> {
  const data = await httpClient.get<{ detail: CustomCableDetailDto }>(`${BASE}/${encodeURIComponent(requestId)}/detail`, { token });
  return data.detail;
}

export async function transitionCustomCableRequestApi(
  token: string,
  requestId: string,
  action: CustomCableAction,
  reason?: string,
  assigneeUserId?: string
): Promise<CustomCableRequestDto> {
  const data = await httpClient.post<{ request: CustomCableRequestDto }>(
    `${BASE}/${encodeURIComponent(requestId)}/${action}`,
    { ...(reason ? { reason } : {}), ...(assigneeUserId ? { assigneeUserId } : {}) },
    { token }
  );
  return data.request;
}

export interface CustomCableWarningDto {
  code: 'IDENTICAL_BOM';
  materialNumber: string;
}

export async function createCustomCableApi(
  token: string,
  requestId: string,
  input: CreateCustomCableInput
): Promise<{ request: CustomCableRequestDto; warnings: CustomCableWarningDto[] }> {
  const data = await httpClient.post<{ request: CustomCableRequestDto; warnings: CustomCableWarningDto[] }>(
    `${BASE}/${encodeURIComponent(requestId)}/create-cable`,
    input,
    { token }
  );
  return { request: data.request, warnings: data.warnings || [] };
}

export async function fetchCustomerCableLineStatuses(token: string, inquiryId: string): Promise<CustomerCableLineStatusDto[]> {
  const data = await httpClient.get<{ lines: CustomerCableLineStatusDto[] }>(
    `${BASE}/inquiry/${encodeURIComponent(inquiryId)}/status`,
    { token }
  );
  return data.lines;
}

export interface QuotationRevisionDiffDto {
  current: { quotationNumber: string; versionNo: number };
  previous: { versionNo: number } | null;
  diff: RevisionDiff | null;
}

export async function fetchQuotationRevisionDiff(token: string, inquiryId: string): Promise<QuotationRevisionDiffDto | null> {
  const data = await httpClient.get<{ revision: QuotationRevisionDiffDto | null }>(
    `${BASE}/inquiry/${encodeURIComponent(inquiryId)}/revision-diff`,
    { token }
  );
  return data.revision;
}

export async function reviseQuotationWithReadyCustomCablesApi(
  token: string,
  inquiryId: string
): Promise<{ quotationNumber: string; versionNo: number; addedLineCount: number }> {
  const data = await httpClient.post<{ revision: { quotationNumber: string; versionNo: number; addedLineCount: number } }>(
    `${BASE}/inquiry/${encodeURIComponent(inquiryId)}/revise-quotation`,
    {},
    { token }
  );
  return data.revision;
}

export interface RequestCommentDto {
  id: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
}

export async function listRequestCommentsApi(token: string | null, requestId: string): Promise<RequestCommentDto[]> {
  const data = await httpClient.get<{ comments: RequestCommentDto[] }>(`${BASE}/${encodeURIComponent(requestId)}/comments`, { token });
  return data.comments;
}

export async function addRequestCommentApi(token: string | null, requestId: string, content: string): Promise<RequestCommentDto> {
  const data = await httpClient.post<{ comment: RequestCommentDto }>(`${BASE}/${encodeURIComponent(requestId)}/comments`, { content }, { token });
  return data.comment;
}

export async function assignCustomCableRequestApi(token: string | null, requestId: string, assigneeUserId: string): Promise<CustomCableRequestDto> {
  const data = await httpClient.post<{ request: CustomCableRequestDto }>(
    `${BASE}/${encodeURIComponent(requestId)}/assign`,
    { assigneeUserId },
    { token }
  );
  return data.request;
}

export interface KpiDto {
  hours: 'business' | 'calendar';
  from: string;
  to: string;
  users: Record<string, string>;
  perTicket: Array<{ requestId: string; openToCloseMs: number | null; engineerMs: number; managerMs: number }>;
  perUser: Array<{ userId: string; engineerMs: number; tickets: number }>;
  closedPerDay: Array<{ day: string; count: number }>;
  averages: { engineerMs: number; managerMs: number; openToCloseMs: number | null };
}

export function fetchTechnicalOfficeKpi(token: string | null, q: { from: string; to: string; hours: 'business' | 'calendar' }): Promise<KpiDto> {
  return httpClient.get<KpiDto>(`${BASE}/kpi?from=${q.from}&to=${q.to}&hours=${q.hours}`, { token });
}

export interface NearestCableDto {
  design: { materialNumber: string; description: string } | null;
  nearest: { materialNumber: string; description: string; approvalStatus: string; score: number } | null;
  rows: Array<{ label: string; design: string; nearest: string; same: boolean }>;
}

/** The released cable closest to this request's new design, row by row. */
export function fetchNearestCableApi(token: string, requestId: string): Promise<NearestCableDto> {
  return httpClient.get<NearestCableDto>(`${BASE}/${encodeURIComponent(requestId)}/nearest`, { token });
}

/**
 * rc6: revise the offer with the costed custom cables, or do nothing when the inquiry has no offer yet
 * (a Standard inquiry with only custom lines gets its first offer from "Approve Pricing & Issue Offer").
 */
export async function reviseQuotationIfOfferExistsApi(token: string, inquiryId: string): Promise<boolean> {
  try {
    await reviseQuotationWithReadyCustomCablesApi(token, inquiryId);
    return true;
  } catch (err) {
    if ((err as { status?: number })?.status === 404) return false;
    throw err;
  }
}

export interface UploadedCableRowDto {
  id: string;
  importBatchId: string;
  materialNumber: string;
  variant: string;
  designation: string | null;
  type: string | null;
  status: string | null;
  sourceInquiryLineId: string | null;
  createdAt: string;
  itemCount: number;
  attributes: Record<string, string | undefined>;
  statusChip: 'approved' | 'matched' | 'pending' | 'rejected' | 'unresolved';
  linkedInquiries: Array<{
    matchId: string;
    matchStatus: string;
    matchScore: number | null;
    inquiryLineId: string;
    inquiryId: string | null;
    inquiryNumber: string | null;
    lineNumber: number | null;
    customerName: string | null;
    requestId: string | null;
    requestNumber: string | null;
  }>;
}

export interface RequestCableMatchDto {
  id: string;
  inquiryLineId: string;
  source: string;
  designBomId: string | null;
  cableMasterMaterialNumber: string | null;
  materialNumber: string | null;
  designation: string | null;
  variant: string | null;
  designBomStatus: string | null;
  matchScore: number | null;
  matchPercent: number | null;
  matchedFields: MatchedFieldsBreakdown | null;
  status: string;
  linkedByUserId: string | null;
  linkedAt: string | null;
  bomItemCount: number;
  prefill: CustomCableMatchPrefill | null;
}

export interface TicketUploadResultDto {
  batch: { id: string; batchNumber: string; lifecycleStatus: string };
  detectedTypes: string[];
  promotedDesignBoms: Array<{ id: string; materialNumber: string; variant: string; designation: string | null; itemCount: number }>;
  linkedMatch: RequestCableMatchDto | null;
  skippedErrorRows: number;
}

export async function fetchUploadedDesignBomsApi(
  token: string,
  q: { q?: string; status?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}
): Promise<{ rows: UploadedCableRowDto[]; total: number; page: number; pageSize: number }> {
  const params = new URLSearchParams();
  if (q.q) params.set('q', q.q);
  if (q.status && q.status !== 'all') params.set('status', q.status);
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if (q.page) params.set('page', String(q.page));
  if (q.pageSize) params.set('pageSize', String(q.pageSize));
  const qs = params.toString();
  return httpClient.get<{ rows: UploadedCableRowDto[]; total: number; page: number; pageSize: number }>(
    `${BASE}/design-boms${qs ? `?${qs}` : ''}`,
    { token }
  );
}

export async function fetchRequestCableMatchesApi(token: string, requestId: string): Promise<RequestCableMatchDto[]> {
  const data = await httpClient.get<{ matches: RequestCableMatchDto[] }>(
    `${BASE}/${encodeURIComponent(requestId)}/matches`,
    { token }
  );
  return data.matches;
}

export async function suggestRequestCableMatchesApi(
  token: string,
  requestId: string,
  limit = 10
): Promise<{ inquiryLineId: string; matches: RequestCableMatchDto[] }> {
  return httpClient.post<{ inquiryLineId: string; matches: RequestCableMatchDto[] }>(
    `${BASE}/${encodeURIComponent(requestId)}/matches/suggest`,
    { limit },
    { token }
  );
}

export async function linkRequestCableMatchApi(token: string, requestId: string, matchId: string): Promise<RequestCableMatchDto> {
  const data = await httpClient.post<{ match: RequestCableMatchDto }>(
    `${BASE}/${encodeURIComponent(requestId)}/matches/${encodeURIComponent(matchId)}/link`,
    {},
    { token }
  );
  return data.match;
}

export async function rejectRequestCableMatchApi(token: string, requestId: string, matchId: string): Promise<RequestCableMatchDto> {
  const data = await httpClient.post<{ match: RequestCableMatchDto }>(
    `${BASE}/${encodeURIComponent(requestId)}/matches/${encodeURIComponent(matchId)}/reject`,
    {},
    { token }
  );
  return data.match;
}

export async function uploadSingleTicketWorkbookApi(
  token: string,
  requestId: string,
  file: File
): Promise<TicketUploadResultDto> {
  const res = await fetch(`${BASE}/${encodeURIComponent(requestId)}/ticket-upload?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/octet-stream',
    },
    body: file,
  });
  const payload = (await res.json().catch(() => ({}))) as { error?: string } & Partial<TicketUploadResultDto>;
  if (!res.ok) {
    throw new Error(payload.error || `Single-ticket upload failed (${res.status}).`);
  }
  return payload as TicketUploadResultDto;
}
