/**
 * Import Center API client (Task 11). Every call is server-driven: the browser never parses a
 * workbook, never base64-encodes a file and never holds more than one page of rows.
 */

export class ImportCenterApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ImportCenterApiError';
    this.status = status;
    this.code = code;
  }
}

const BASE = '/api/import-center';

function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function parse<T>(res: Response): Promise<T> {
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const body = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    const e = body as { error?: string; code?: string };
    throw new ImportCenterApiError(e.error || `Request failed (${res.status})`, res.status, e.code);
  }
  return body as T;
}

async function call<T>(token: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: init?.method ?? 'GET',
    headers: { ...authHeader(token), ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  return parse<T>(res);
}

// ---- types ---------------------------------------------------------------------------------------

export type LifecycleStatus =
  | 'DRAFT'
  | 'VALIDATED'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'REJECTED'
  | 'FAILED'
  | 'CANCELLED'
  | 'ROLLED_BACK';

export interface Capabilities {
  canCreate: boolean;
  canView: boolean;
  canApprove: boolean;
  canExecute: boolean;
  canRollback: boolean;
  canManageProfiles: boolean;
}

export interface BatchSummary {
  id: string;
  batchNumber: string;
  sourceFile: string;
  importedBy: string;
  importedDate: string;
  lifecycleStatus: LifecycleStatus;
  approvedBy: string | null;
  approvedById: string | null;
  approvedAt: string | null;
  submittedById: string | null;
  submittedAt: string | null;
  rejectionReason: string | null;
  rowCount: number;
  completedAt: string | null;
  stageLabel: string | null;
  failureMessage: string | null;
  masterDatabase: string | null;
  dryRunTotals: { toInsert: number; toUpdate: number; unchanged: number; held: number } | null;
}

export interface ColumnProfileDto {
  key: string;
  header: string;
  index: number;
  nonEmpty?: number;
  inferredType?: string;
  samples?: string[];
  materialNumberColumn?: boolean;
  [k: string]: unknown;
}

export interface SheetDto {
  id: string;
  fileId: string;
  sheetName: string;
  sheetIndex: number;
  rowCount: number;
  maxColumns: number;
  excludedReason: string | null;
  detectedDataType: string | null;
  detectionConfidence: number | null;
  headerRowNumber: number | null;
  headerConfidence: number | null;
  selectedDataType: string | null;
  action: 'IMPORT' | 'RAW_ONLY' | 'IGNORE';
  columnsJson: ColumnProfileDto[];
  sampleJson: { rowNumber: number; cells: unknown[] }[];
  countsJson: Record<string, number> | null;
}

export interface FileDto {
  id: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
}

export interface JobDto {
  id: string;
  type: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  attempts: number;
  lastError: string | null;
  progressJson: { stage?: string; percent?: number; processed?: number; total?: number } | null;
}

export interface MasterSnapshotDto {
  databaseName?: string;
  cableMasterCount?: number;
  drumMasterCount?: number;
  rawMaterialCount?: number;
  capturedAt?: string;
}

export type DifferenceKind = 'VALUE' | 'COSMETIC' | 'ROUNDING' | 'MASTER_DERIVED' | 'MASTER_EMPTY';

export interface EntityCountsDto {
  rows: number;
  toInsert: number;
  toUpdate: number;
  unchanged: number;
  held: Record<string, number>;
  differences?: Partial<Record<DifferenceKind, number>>;
}

export interface DryRunDto {
  fingerprint: string;
  rowCount: number;
  at: string;
  durationMs: number;
  masterSnapshot?: MasterSnapshotDto;
  entities: Record<string, EntityCountsDto>;
  targets: Record<string, { toInsert: number; unchanged: number }>;
  totals: { toInsert: number; toUpdate: number; unchanged: number; held: number };
  held: Record<string, number>;
}

export interface PromotionResultDto extends Omit<DryRunDto, 'fingerprint' | 'rowCount' | 'at'> {
  completedAt?: string;
  mastersChangedSinceDryRun?: boolean;
}

export interface BatchDetailDto {
  batch: {
    id: string;
    batchNumber: string;
    sourceFile: string;
    importedBy: string;
    importedDate: string;
    lifecycleStatus: LifecycleStatus;
    stagedFingerprint: string | null;
    submittedById: string | null;
    submittedAt: string | null;
    approvedById: string | null;
    approvedBy: string | null;
    approvedAt: string | null;
    approvalReason: string | null;
    rejectedAt: string | null;
    rejectionReason: string | null;
    rowCount: number;
    stageLabel: string | null;
    progressPercent: number | null;
    failureJson: { message?: string; code?: string | null } | null;
    rollbackSummary: unknown;
    metricsJson: { masterSnapshot?: MasterSnapshotDto; dryRun?: DryRunDto; promotionResult?: PromotionResultDto } | null;
  };
  files: FileDto[];
  sheets: SheetDto[];
  counts: unknown;
  job: JobDto | null;
  masterSnapshot: MasterSnapshotDto | null;
}

export interface DuplicateFileMatch {
  batchId: string;
  batchNumber: string;
  lifecycleStatus: string | null;
  fileName: string;
}

export interface UploadResult {
  file: { id: string; fileName: string; sha256: string; sizeBytes: number };
  discovery: unknown[];
  duplicates: DuplicateFileMatch[];
}

export interface ProposedColumnDto {
  sourceColumnKey: string;
  sourceHeader: string;
  targetField: string | null;
  confidence: number;
  matchReason: string;
  ambiguous: boolean;
  candidates: { field: string; confidence: number }[];
}

export interface MappingViewDto {
  sheet: { id: string; sheetName: string; selectedDataType: string | null; headerRowNumber: number | null };
  columns: ColumnProfileDto[];
  proposals: ProposedColumnDto[];
  decisions: { sourceColumnKey: string; targetField: string | null; status: string; confidence: number; ambiguous: boolean }[];
  unresolved: { ambiguous: string[]; missingRequired: string[] };
  fields: { key: string; label: string; required: boolean; requiredFor: string[]; valueType: string }[];
}

export interface MappingColumnInput {
  sourceColumnKey: string;
  targetField: string | null;
  confirm: boolean;
}

export interface IssuesPage {
  issues: {
    id: string;
    sheetId: string;
    sheetName: string;
    rowNumber: number | null;
    severity: 'ERROR' | 'WARNING' | 'INFO';
    code: string;
    field: string | null;
    sourceColumn: string | null;
    value: string | null;
    message: string;
  }[];
  total: number;
  page: number;
  pageSize: number;
  bySeverity: Record<string, number>;
  byCode: { code: string; count: number }[];
  rowStatusCounts: Record<string, number>;
  rowStatusBySheet: Record<string, Record<string, number>>;
}

export type RelationsDto = Record<string, { total: number; resolved: number; unresolvedSample: { fromKey: string; toKey: string }[] }>;

export interface IssuesQuery {
  sheetId?: string;
  severity?: string;
  code?: string;
  page?: number;
  pageSize?: number;
}

// ---- endpoints -----------------------------------------------------------------------------------

export const getCapabilities = (token: string) => call<Capabilities>(token, '/capabilities');
export const getCatalog = (token: string) => call<{ dataTypes: { key: string; label: string; target: string }[] }>(token, '/catalog');
export const createBatch = (token: string, name?: string) =>
  call<{ batch: { id: string; batchNumber: string } }>(token, '/batches', { method: 'POST', body: { name } });
export const listBatches = (token: string, page = 1, pageSize = 20, status?: string) =>
  call<{ batches: BatchSummary[]; total: number }>(
    token,
    `/batches?page=${page}&pageSize=${pageSize}${status ? `&status=${encodeURIComponent(status)}` : ''}`
  );
export const getBatch = (token: string, id: string) => call<BatchDetailDto>(token, `/batches/${id}`);
export const patchSheet = (
  token: string,
  batchId: string,
  sheetId: string,
  body: { action?: string; selectedDataType?: string; headerRowNumber?: number; profileId?: string }
) => call<{ sheet: SheetDto }>(token, `/batches/${batchId}/sheets/${sheetId}`, { method: 'PATCH', body });
export const getMappingView = (token: string, batchId: string, sheetId: string) =>
  call<MappingViewDto>(token, `/batches/${batchId}/sheets/${sheetId}/mapping`);
export const putMapping = (token: string, batchId: string, sheetId: string, columns: MappingColumnInput[]) =>
  call<{ unresolved: { ambiguous: string[]; missingRequired: string[] } }>(token, `/batches/${batchId}/sheets/${sheetId}/mapping`, {
    method: 'PUT',
    body: { columns },
  });
export const saveProfile = (token: string, batchId: string, sheetId: string, name: string) =>
  call<{ profile: { id: string; code: string; name: string } }>(token, `/batches/${batchId}/sheets/${sheetId}/save-profile`, {
    method: 'POST',
    body: { name },
  });
export const getJob = (token: string, batchId: string, jobId: string) => call<{ job: JobDto }>(token, `/batches/${batchId}/jobs/${jobId}`);
export const getRelations = (token: string, batchId: string) => call<RelationsDto>(token, `/batches/${batchId}/relations`);
export const getIssues = (token: string, batchId: string, q: IssuesQuery = {}) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, String(v));
  return call<IssuesPage>(token, `/batches/${batchId}/issues?${params.toString()}`);
};
export const startValidate = (token: string, batchId: string) => call<{ jobId: string }>(token, `/batches/${batchId}/validate`, { method: 'POST', body: {} });
export const startDryRun = (token: string, batchId: string) => call<{ jobId: string }>(token, `/batches/${batchId}/dry-run`, { method: 'POST', body: {} });
export const submitBatch = (token: string, batchId: string) => call<unknown>(token, `/batches/${batchId}/submit`, { method: 'POST', body: {} });
export const approveBatch = (token: string, batchId: string, reason?: string) =>
  call<unknown>(token, `/batches/${batchId}/approve`, { method: 'POST', body: { reason } });
export const rejectBatch = (token: string, batchId: string, reason: string) =>
  call<unknown>(token, `/batches/${batchId}/reject`, { method: 'POST', body: { reason } });
export const cancelBatch = (token: string, batchId: string) => call<unknown>(token, `/batches/${batchId}/cancel`, { method: 'POST', body: {} });
/** Execute sends the approved batch number and the staged-file fingerprint the approval covered. */
export const executeBatch = (token: string, batchId: string, input: { approvedBatchNumber: string; workbookSha256: string }) =>
  call<{ jobId: string }>(token, `/batches/${batchId}/execute`, { method: 'POST', body: input });
export const rollbackBatch = (token: string, batchId: string) => call<{ jobId: string }>(token, `/batches/${batchId}/rollback`, { method: 'POST', body: {} });

/**
 * Streams the File straight to the intake route as the request body (no FileReader, no base64, no
 * multipart buffering in React). XMLHttpRequest is used because fetch has no upload progress.
 */
export function uploadFile(token: string, batchId: string, file: File, onProgress: (pct: number) => void): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${BASE}/batches/${batchId}/files?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(new ImportCenterApiError('Network error while uploading the file.', 0));
    xhr.onload = () => {
      let body: any = {};
      try {
        body = JSON.parse(xhr.responseText || '{}');
      } catch {
        body = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve(body as UploadResult);
      } else {
        reject(new ImportCenterApiError(body.error || `Upload failed (${xhr.status})`, xhr.status, body.code));
      }
    };
    xhr.send(file);
  });
}

export type ReportKind = 'validation' | 'rejected' | 'dry-run';

/** Downloads a CSV report through an authenticated fetch (the bearer token cannot ride on a plain link). */
export async function downloadReport(token: string, batchId: string, kind: ReportKind): Promise<void> {
  const path = kind === 'dry-run' ? `/batches/${batchId}/dry-run.csv` : `/batches/${batchId}/report.csv?kind=${kind}`;
  const res = await fetch(`${BASE}${path}`, { headers: authHeader(token) });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ImportCenterApiError((body as { error?: string }).error || `Download failed (${res.status})`, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `import-${batchId}-${kind}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
