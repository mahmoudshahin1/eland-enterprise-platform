/**
 * Client for /api/quotation-flow: the Technical Office path for Sales quotations.
 * Every screen of the path (Sales, Technical Office, Procurement, Costing, Planning) uses this file.
 */
import { HttpError, httpClient } from '../api/httpClient';
import { fileToBase64 } from './rfqIntakeApiService';

export type MarketRegion = 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA';
export type QuotationPriority = 'NORMAL' | 'URGENT';
export type FlowStage = 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'COSTING_QUESTION' | 'CLOSED';
export type FlowToStatus =
  | 'NOT_SENT'
  | 'IN_BOX'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'AT_PROCUREMENT'
  | 'RETURNED_TO_SALES'
  | 'RELEASED'
  | 'REJECTED';
export type FlowAction =
  | 'send_to_technical_office'
  | 'send_to_costing'
  | 'take'
  | 'assign'
  | 'delegate'
  | 'return_to_box'
  | 'hold'
  | 'resume'
  | 'send_to_procurement'
  | 'procurement_reply'
  | 'return_to_sales'
  | 'reject'
  | 'release'
  | 'costing_reply'
  | 'costing_complete';
export type CounterTone = 'ON_TIME' | 'LATE' | 'DONE' | 'DONE_LATE' | 'PAUSED' | 'NOT_STARTED';

export const MARKET_REGIONS: Array<{ value: MarketRegion; label: string }> = [
  { value: 'LOCAL', label: 'Local' },
  { value: 'EXPORT_EUROPE', label: 'Export Europe' },
  { value: 'EXPORT_AFRICA', label: 'Export Africa' },
];

export const REGION_LABEL: Record<MarketRegion, string> = {
  LOCAL: 'Local',
  EXPORT_EUROPE: 'Export Europe',
  EXPORT_AFRICA: 'Export Africa',
};

/** Actions that need a comment before they run. */
export const COMMENT_REQUIRED: Partial<Record<FlowAction, true>> = {
  hold: true,
  return_to_sales: true,
  reject: true,
  send_to_procurement: true,
  procurement_reply: true,
  send_to_costing: true,
  costing_reply: true,
};

export const ACTION_LABEL: Record<FlowAction, string> = {
  send_to_technical_office: 'Send to Technical Office',
  send_to_costing: 'Send to Costing',
  take: 'Take',
  assign: 'Assign',
  delegate: 'Delegate',
  return_to_box: 'Return to box',
  hold: 'Hold',
  resume: 'Resume',
  send_to_procurement: 'Send to Procurement',
  procurement_reply: 'Reply to Technical Office',
  return_to_sales: 'Return to Sales',
  reject: 'Reject',
  release: 'Release',
  costing_reply: 'Reply to Sales',
  costing_complete: 'Costing done',
};

export interface FlowCounters {
  totalWorkingDays: number;
  technicalOfficeWorkingDays: number;
  technicalOfficeDueDays: number;
  technicalOfficeTone: CounterTone;
  departmentWorkingDays: Record<'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING', number>;
  holdWorkingDays: number;
}

export interface FlowListRow {
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  isUpdate: boolean;
  customerName: string | null;
  projectName: string | null;
  customerReference: string | null;
  lineCount: number;
  marketRegion: MarketRegion | null;
  marketRegionLabel: string | null;
  priority: QuotationPriority;
  stage: FlowStage;
  stageLabel: string;
  toStatus: FlowToStatus;
  toStatusLabel: string;
  whereNow: string;
  holderUserId: string | null;
  holderName: string | null;
  salesUserName: string | null;
  stageEnteredAt: string | null;
  lastComment: string | null;
  lastAction: string | null;
  lastActionAt: string | null;
  releasedAt: string | null;
  counters: FlowCounters;
}

export interface FlowPage {
  page: number;
  pageSize: number;
  total: number;
  rows: FlowListRow[];
}

export interface FlowEvent {
  id: string;
  versionNo: number;
  action: string;
  actionLabel: string;
  department: string;
  fromStage: string | null;
  toStage: string;
  toStatus: string;
  actorName: string | null;
  targetName: string | null;
  comment: string | null;
  answer: string | null;
  createdAt: string;
}

export interface FlowVersion {
  id: string;
  inquiryNumber: string;
  versionNo: number;
  isCurrent: boolean;
  createdAt: string;
  stage: FlowStage;
  toStatus: FlowToStatus;
}

export interface QuotationFlowDetail {
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  isCurrent: boolean;
  customerName: string | null;
  projectName: string | null;
  marketRegion: MarketRegion | null;
  marketRegionLabel: string | null;
  priority: QuotationPriority;
  stage: FlowStage;
  stageLabel: string;
  toStatus: FlowToStatus;
  toStatusLabel: string;
  whereNow: string;
  holderUserId: string | null;
  holderName: string | null;
  salesUserName: string | null;
  lastComment: string | null;
  stageEnteredAt: string | null;
  counters: FlowCounters;
  availableActions: FlowAction[];
  containerStudyShownByDefault: boolean;
  /** When Sales first sent this version to the Technical Office; region and priority are fixed from then on. */
  sentToTechnicalOfficeAt: string | null;
  /** False for VIP (Eland) inquiries, which keep their own flow and never go to the Technical Office. */
  onTechnicalOfficePath: boolean;
  versions: FlowVersion[];
  events: FlowEvent[];
}

export interface TechnicalOfferFile {
  id: string;
  fileName: string;
  mimeType?: string | null;
  byteSize?: number | null;
  createdAt?: string;
}

export interface DrumScheduleRowValue {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
  drumTolerancePercent: number;
  drumTolerancePositivePercent?: number;
  drumToleranceNegativePercent?: number;
}

export interface DrumScheduleValue {
  cableTolerancePercent: number;
  rows: DrumScheduleRowValue[];
  source?: 'AUTO' | 'MANUAL';
  [key: string]: unknown;
}

export interface TechnicalLine {
  id: string;
  lineNumber: number;
  materialNumber: string | null;
  itemCode: string | null;
  customerCode: string | null;
  description: string | null;
  description2: string | null;
  voltage: string | null;
  conductorMaterial: string | null;
  size: string | null;
  cores: string | number | null;
  colorCoding: string | null;
  diameterMm: number | null;
  weightKgPerKm: number | null;
  requestedQuantity: number | null;
  quantityUom: string | null;
  requestedLengthMeters: number | null;
  cuttingLengthMeters: number | null;
  drumType: string | null;
  cableTolerancePercent: number | null;
  drumSchedule: DrumScheduleValue | null;
  notes: string | null;
  /** True for a cable built from parameters or designed by the engineer (not in the Cable Master). */
  isCustom?: boolean;
  technicalOffer: TechnicalOfferFile | null;
  /** The design file kept on a custom cable. */
  designFile?: TechnicalOfferFile | null;
}

/** Drum type and empty weight from the Drum Master, by drum code (never the drum's price). */
export interface TechnicalDrumInfo {
  drumType: string | null;
  description: string | null;
  emptyWeightKg: number | null;
  flangeMm?: number | null;
  widthMm?: number | null;
}

export interface TechnicalContainerStudyStamp {
  calculatedAt: string;
  calculatedBy: string | null;
  /** True when a cable, its length or its drums changed after the containers were calculated. */
  stale: boolean;
}

export interface TechnicalQuotation {
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  isCurrent: boolean;
  customerName: string | null;
  projectName: string | null;
  customerReference: string | null;
  requestedDeliveryDate: string | null;
  marketRegion: MarketRegion | null;
  priority: QuotationPriority;
  canEdit: boolean;
  lockedReason: string | null;
  adverseConnected: boolean;
  lines: TechnicalLine[];
  /** Export, and not Ex-Works. */
  containerStudyShownByDefault?: boolean;
  containerStudyHiddenReason?: 'LOCAL' | 'EX_WORKS' | null;
  containerStudy?: TechnicalContainerStudyStamp | null;
  drums?: Record<string, TechnicalDrumInfo>;
}

export interface DrumSuggestion {
  lineId: string;
  totalLengthM: number;
  cableTolerancePercent: number;
  rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number; drumTolerancePercent: number }>;
  summary: { drumCount: number; totalLengthM: number; expression: string };
  warnings: string[];
}

export interface RecalculateLineResult {
  lineId: string;
  lineNumber: number;
  status: 'UPDATED' | 'KEPT' | 'SKIPPED' | 'FAILED';
  message: string;
}

export interface QuotationChatMessage {
  id: string;
  authorName: string;
  authorRole: string;
  versionNo: number | null;
  content: string;
  createdAt: string;
  mine: boolean;
}

export interface QuotationChat {
  messages: QuotationChatMessage[];
  available: boolean;
  reason: string | null;
}

export interface TechnicalActivityItem {
  id: string;
  at: string;
  versionNo: number | null;
  actorName: string | null;
  action: string;
  message: string | null;
}

export interface CustomCableInput {
  description: string;
  requestedLengthMeters: number;
  source: 'PARAMETERS' | 'DESIGN_FILE';
  notes?: string;
  designFile?: File | null;
}

export interface TechnicalOfficeEngineer {
  id: string;
  name: string;
  isManager: boolean;
  teamName: string | null;
  marketRegion: MarketRegion | null;
}

export interface EngineerDashboard {
  inBox: number;
  urgentInBox: number;
  mineInProgress: number;
  mineOnHold: number;
  mineAtProcurement: number;
  releasedToday: number;
  returnedToday: number;
  rejectedToday: number;
  mineLate: number;
}

export interface ManagerDashboard {
  generatedAt: string;
  receivedToday: number;
  workedOnToday: number;
  finishedToday: number;
  releasedToday: number;
  returnedToday: number;
  rejectedToday: number;
  completionPercent: number | null;
  receivedByRegion: Record<MarketRegion, { new: number; updates: number }>;
  newToday: number;
  updatesToday: number;
  status: { inBox: number; inProgress: number; onHold: number; atProcurement: number; urgentOpen: number; late: number };
  engineers: Array<{
    userId: string;
    name: string;
    teamName: string | null;
    marketRegion: MarketRegion | null;
    isManager: boolean;
    inProgress: number;
    onHold: number;
    atProcurement: number;
    late: number;
    finishedToday: number;
    quotations: Array<{ inquiryId: string; inquiryNumber: string; versionNo: number; priority: QuotationPriority; toStatus: FlowToStatus; tone: CounterTone; days: number }>;
  }>;
}

export interface CableSearchResult {
  cables: Array<{
    materialNumber: string;
    itemCode: string | null;
    description: string | null;
    voltage: string | null;
    conductor: string | null;
    conductorSize: string | null;
    cores: string | number | null;
    diameter: number | string | null;
    weight: number | string | null;
  }>;
  adverse: { status: string; [key: string]: unknown };
}

export interface QuotationFile {
  id: string;
  fileName: string;
  mimeType?: string | null;
  byteSize?: number | null;
  createdAt?: string;
}

export interface FlowListQuery {
  page?: number;
  pageSize?: number;
  scope?: string;
  region?: MarketRegion | '';
  priority?: QuotationPriority | '';
  status?: string;
  search?: string;
}

export interface FlowActionInput {
  action: FlowAction;
  comment?: string;
  targetUserId?: string;
  answer?: 'AVAILABLE' | 'NOT_AVAILABLE';
  marketRegion?: MarketRegion;
  priority?: QuotationPriority;
}

const BASE = '/api/quotation-flow';
const id = (v: string) => encodeURIComponent(v);

function qs(query: FlowListQuery = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Turns an HttpError into a plain sentence for a banner. */
export function flowErrorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (err instanceof HttpError) {
    const body = err.body as { error?: string } | undefined;
    return body?.error || err.error || err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

async function download(token: string, url: string, fileName: string) {
  const { blob } = await httpClient.getBlob(url, { token });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export const quotationFlowApi = {
  engineers: (token: string) => httpClient.get<{ engineers: TechnicalOfficeEngineer[] }>(`${BASE}/engineers`, { token }).then((r) => r.engineers),
  searchCables: (token: string, search: string) => httpClient.get<CableSearchResult>(`${BASE}/cables?search=${id(search)}`, { token }),

  technicalOfficeList: (token: string, query: FlowListQuery) => httpClient.get<FlowPage>(`${BASE}/technical-office/quotations${qs(query)}`, { token }),
  engineerDashboard: (token: string) => httpClient.get<EngineerDashboard>(`${BASE}/technical-office/dashboard`, { token }),
  managerDashboard: (token: string) => httpClient.get<ManagerDashboard>(`${BASE}/technical-office/manager-dashboard`, { token }),
  salesList: (token: string, query: FlowListQuery) => httpClient.get<FlowPage>(`${BASE}/sales/quotations${qs(query)}`, { token }),
  departmentList: (token: string, department: 'procurement' | 'costing' | 'planning', query: FlowListQuery) =>
    httpClient.get<FlowPage>(`${BASE}/departments/${department}/quotations${qs(query)}`, { token }),

  detail: (token: string, inquiryId: string) => httpClient.get<QuotationFlowDetail>(`${BASE}/quotations/${id(inquiryId)}`, { token }),
  runAction: (token: string, inquiryId: string, input: FlowActionInput) => httpClient.post<unknown>(`${BASE}/quotations/${id(inquiryId)}/actions`, input, { token }),
  setRouting: (token: string, inquiryId: string, input: { marketRegion?: MarketRegion; priority?: QuotationPriority }) =>
    httpClient.patch<unknown>(`${BASE}/quotations/${id(inquiryId)}/routing`, input, { token }),

  technical: (token: string, inquiryId: string) => httpClient.get<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical`, { token }),
  addLine: (token: string, inquiryId: string, input: { materialNumber: string; requestedLengthMeters?: number }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines`, input, { token }),
  updateLine: (token: string, inquiryId: string, lineId: string, patch: Partial<Pick<TechnicalLine, 'description2' | 'requestedLengthMeters' | 'requestedQuantity' | 'cuttingLengthMeters' | 'drumType' | 'cableTolerancePercent' | 'drumSchedule' | 'notes'>>) =>
    httpClient.patch<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}`, patch, { token }),
  deleteLine: (token: string, inquiryId: string, lineId: string) =>
    httpClient.del<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}`, { token }),
  recalculateLine: (token: string, inquiryId: string, lineId: string, input: { totalLengthM?: number; cableTolerancePercent?: number } = {}) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/recalculate`, input, { token }),
  uploadTechnicalOffer: async (token: string, inquiryId: string, lineId: string, file: File) =>
    httpClient.post<TechnicalQuotation>(
      `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-offer`,
      { fileName: file.name, mimeType: file.type, contentBase64: await fileToBase64(file) },
      { token }
    ),
  addCustomLine: async (token: string, inquiryId: string, input: CustomCableInput) =>
    httpClient.post<TechnicalQuotation>(
      `${BASE}/quotations/${id(inquiryId)}/technical/lines`,
      {
        custom: true,
        description: input.description,
        requestedLengthMeters: input.requestedLengthMeters,
        source: input.source,
        notes: input.notes ?? '',
        ...(input.designFile
          ? { designFile: { fileName: input.designFile.name, mimeType: input.designFile.type, contentBase64: await fileToBase64(input.designFile) } }
          : {}),
      },
      { token }
    ),
  /** Dry run: the drums the optimizer proposes. Nothing is saved. */
  suggestDrums: (token: string, inquiryId: string, lineId: string, input: { totalLengthM: number; cableTolerancePercent?: number }) =>
    httpClient.post<DrumSuggestion>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/suggest`, input, { token }),
  recalculateQuotation: (token: string, inquiryId: string) =>
    httpClient.post<{ results: RecalculateLineResult[]; technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/technical/recalculate`, {}, { token }),
  stampContainerStudy: (token: string, inquiryId: string) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/container-study/calculated`, {}, { token }),
  activity: (token: string, inquiryId: string) =>
    httpClient.get<{ items: TechnicalActivityItem[] }>(`${BASE}/quotations/${id(inquiryId)}/technical/activity`, { token }).then((r) => r.items),
  chat: (token: string, inquiryId: string) => httpClient.get<QuotationChat>(`${BASE}/quotations/${id(inquiryId)}/chat`, { token }),
  postChat: (token: string, inquiryId: string, content: string) =>
    httpClient.post<QuotationChatMessage>(`${BASE}/quotations/${id(inquiryId)}/chat`, { content }, { token }),
  downloadLineFile: (token: string, inquiryId: string, lineId: string, file: TechnicalOfferFile) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/files/${id(file.id)}`, file.fileName),
  removeTechnicalOffer: (token: string, inquiryId: string, lineId: string, attachmentId: string) =>
    httpClient.del<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-offer/${id(attachmentId)}`, { token }),
  downloadTechnicalOffer: (token: string, inquiryId: string, lineId: string, file: TechnicalOfferFile) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-offer/${id(file.id)}`, file.fileName),

  files: (token: string, inquiryId: string) => httpClient.get<{ files: QuotationFile[] }>(`${BASE}/quotations/${id(inquiryId)}/files`, { token }).then((r) => r.files),
  downloadFile: (token: string, inquiryId: string, file: QuotationFile) => download(token, `${BASE}/quotations/${id(inquiryId)}/files/${id(file.id)}`, file.fileName),
};

/** Where each department opens a quotation. Matches the links in the server's notifications. */
export const quotationFlowLinks = {
  technicalOffice: (inquiryId: string) => `/internal/technical-office/quotations/${id(inquiryId)}`,
  sales: (inquiryId: string) => `/internal/quotations?tab=technical_path&inquiry=${id(inquiryId)}`,
  costing: (inquiryId: string) => `/internal/costing?tab=quotation_box&inquiry=${id(inquiryId)}`,
  procurement: (inquiryId: string) => `/internal/departments?box=procurement&inquiry=${id(inquiryId)}`,
  planning: (inquiryId: string) => `/internal/departments?box=planning&inquiry=${id(inquiryId)}`,
};
