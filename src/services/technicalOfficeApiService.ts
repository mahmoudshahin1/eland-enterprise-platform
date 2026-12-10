import type {
  AuditTrailEntry,
  SelectionStateV2,
  TechnicalCableRequest,
  TechnicalRequestStatus,
} from '../components/cable-configurator/v2/types';

/** Shape of a TechnicalOfficeRequest row (with events) as returned by /api/technical-office. */
export interface TechnicalOfficeRequestRow {
  id: string;
  requestNumber: string;
  canonicalStatus: string;
  displayStatus: string;
  configuration: unknown;
  customer?: string | null;
  requesterName?: string | null;
  requesterEmail?: string | null;
  reason?: string | null;
  /** Set on custom cable requests: those are worked in the Custom Cables tab, never in the TCR queue. */
  customCableState?: string | null;
  createdAt: string;
  events?: Array<{
    id: string;
    fromDisplayStatus?: string | null;
    toDisplayStatus: string;
    changedByUserName?: string | null;
    notes?: string | null;
    createdAt: string;
  }>;
}

/** What the V2 configurator stores in TechnicalOfficeRequest.configuration. */
export interface TcrConfigurationPayload {
  selections: SelectionStateV2;
  generatedDescription: string;
  estimatedDiameterMm: number;
  estimatedWeightKgKm: number;
  technicalNotes?: string;
  companyName?: string;
  customerCode?: string;
  assignedEngineer?: string;
  approvedBy?: string;
  approvalDate?: string;
  erpMaterialNumber?: string;
}

function authHeaders(jwtToken?: string | null): Record<string, string> {
  return jwtToken ? { Authorization: `Bearer ${jwtToken}` } : {};
}

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}

export function formatTcrTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Maps a persisted row to the UI model. Tolerates older rows where `configuration`
 * is the raw selections object, or an Advanced Search "no match" payload.
 */
export function tcrFromApiRow(row: TechnicalOfficeRequestRow): TechnicalCableRequest {
  const config = asRecord(row.configuration);
  const hasWrappedSelections = config.selections && typeof config.selections === 'object';
  const selections = (hasWrappedSelections ? config.selections : config) as SelectionStateV2;

  const temporaryTechnicalId = /^TCR-\d{4}-\d+$/.test(row.requestNumber)
    ? row.requestNumber.replace(/^TCR-/, 'TC-')
    : row.requestNumber;

  const auditTrail: AuditTrailEntry[] = (row.events || []).map((e) => ({
    id: e.id,
    timestamp: formatTcrTimestamp(e.createdAt),
    author: e.changedByUserName || 'System',
    action: e.fromDisplayStatus ? `Status changed to ${e.toDisplayStatus}` : `Request ${e.toDisplayStatus}`,
    oldStatus: (e.fromDisplayStatus || undefined) as TechnicalRequestStatus | undefined,
    newStatus: e.toDisplayStatus as TechnicalRequestStatus,
    comments: e.notes || undefined,
  }));

  return {
    id: row.id,
    requestNumber: row.requestNumber,
    requestDate: formatTcrTimestamp(row.createdAt),
    requesterName: row.requesterName || 'Unknown requester',
    requesterEmail: row.requesterEmail || '',
    companyName: str(config.companyName) || row.customer || 'Unknown company',
    customerCode: str(config.customerCode) || str(selections?.customerCode) || row.customer || 'Standard',
    status: row.displayStatus as TechnicalRequestStatus,
    assignedEngineer: str(config.assignedEngineer),
    selections: selections || ({} as SelectionStateV2),
    generatedDescription:
      str(config.generatedDescription) ||
      (config.kind === 'ADVANCED_CABLE_SEARCH_NO_MATCH' ? 'Cable not found in Cable Master (search request)' : row.requestNumber),
    estimatedDiameterMm: num(config.estimatedDiameterMm),
    estimatedWeightKgKm: num(config.estimatedWeightKgKm),
    technicalNotes: str(config.technicalNotes) || row.reason || undefined,
    revision: 1,
    approvalDate: str(config.approvalDate),
    approvedBy: str(config.approvedBy),
    temporaryTechnicalId,
    erpMaterialNumber: str(config.erpMaterialNumber),
    auditTrail,
  };
}

async function readJson(res: Response, fallbackError: string): Promise<any> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || fallbackError);
  return body;
}

export async function listTechnicalOfficeRequestsViaApi(jwtToken?: string | null): Promise<TechnicalCableRequest[]> {
  const res = await fetch('/api/technical-office/requests', { headers: authHeaders(jwtToken) });
  const body = await readJson(res, 'Unable to load Technical Office requests.');
  return ((body.requests || []) as TechnicalOfficeRequestRow[]).filter((row) => !row.customCableState).map(tcrFromApiRow);
}

export async function submitTechnicalOfficeRequestViaApi(
  jwtToken: string | null | undefined,
  input: {
    configuration: TcrConfigurationPayload;
    customer?: string;
    cuttingLength?: string;
    requesterName: string;
    requesterEmail: string;
    reason: string;
  }
): Promise<TechnicalCableRequest> {
  const res = await fetch('/api/technical-office/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(jwtToken) },
    body: JSON.stringify({ ...input, status: 'Submitted' }),
  });
  const body = await readJson(res, 'Unable to submit Technical Office request.');
  return tcrFromApiRow(body.request as TechnicalOfficeRequestRow);
}

export async function updateTechnicalOfficeRequestStatusViaApi(
  jwtToken: string | null | undefined,
  requestId: string,
  input: { status: TechnicalRequestStatus; comments?: string; assignedToUserId?: string }
): Promise<TechnicalCableRequest> {
  const res = await fetch(`/api/technical-office/requests/${encodeURIComponent(requestId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(jwtToken) },
    body: JSON.stringify(input),
  });
  const body = await readJson(res, 'Unable to update Technical Office request status.');
  return tcrFromApiRow(body.request as TechnicalOfficeRequestRow);
}

export async function approveTechnicalOfficeRequestViaApi(
  jwtToken: string | null | undefined,
  requestId: string,
  input: { comments?: string } = {}
): Promise<TechnicalCableRequest> {
  const res = await fetch(`/api/technical-office/requests/${encodeURIComponent(requestId)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(jwtToken) },
    body: JSON.stringify(input),
  });
  const body = await readJson(res, 'Unable to approve Technical Office request.');
  return tcrFromApiRow(body.request as TechnicalOfficeRequestRow);
}
