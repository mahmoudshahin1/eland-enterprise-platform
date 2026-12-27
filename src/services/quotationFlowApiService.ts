/**
 * Client for /api/quotation-flow: the Technical Office path for Sales quotations.
 * Every screen of the path (Sales, Technical Office, Procurement, Costing, Planning) uses this file.
 */
import type { CableMark } from '../domain/cableLibrary/cableMark';
import type { ApprovedDrumSuggestion } from '../domain/approvedCableDrum';
import type { ContainerStudyView } from '../domain/containerStudy/containerStudyView';
import { HttpError, httpClient } from '../api/httpClient';
import { fileToBase64 } from './rfqIntakeApiService';
import type { CostPreview } from '../domain/costing/costPreview';
import type { OpenPriceRequest } from '../domain/costing/quotationPrice';
import type { LineLaggingView, QuotationLaggingView } from '../domain/lagging/lineLaggingView';

export type {
  CostPreview,
  CostPreviewLine,
  CostPreviewParts,
  CostPreviewMetal,
  CostPreviewExchangeRate,
  CostPreviewBomLine,
  CostPreviewDrumRow,
} from '../domain/costing/costPreview';
export type { OpenPriceRequest } from '../domain/costing/quotationPrice';

/** What Costing sends for the freight: a rate per container of the plan, one amount, none, or take it away. */
export type FreightInput = { mode: 'CONTAINERS'; rates: Record<string, string> } | { mode: 'AMOUNT'; amount: string } | { mode: 'NONE' | 'CLEAR' };

export interface PriceRequestAnswer {
  requestId: string;
  price: string;
  currency: string;
  per: 'kg' | 'tonne';
  supplier: string;
}

/** One price Costing typed in a quotation, as typed; the server checks it. */
export interface TypedMaterialPrice {
  materialCode: string;
  price: string;
  currency: string;
  per: 'kg' | 'tonne';
  /** The waiting price it takes the place of. */
  replaces?: string | null;
}

export interface BomScrapInput {
  materialCode: string;
  /** Scrap rule name, '' for no rule, null for the automatic rule. */
  rule: string | null;
  drum: boolean;
}

export interface DrumStandardLengthInput {
  drumCode: string;
  /** The drum length of the row (identifies it with the drum code). */
  cuttingLengthM: number;
  /** Standard production length in metres, at least the drum length; null clears it. */
  standardLengthM: number | null;
}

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
  | 'costing_complete'
  | 'return_to_costing'
  | 'costing_return_to_technical_office';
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
  return_to_box: true,
  return_to_sales: true,
  reject: true,
  send_to_procurement: true,
  procurement_reply: true,
  send_to_costing: true,
  costing_reply: true,
  return_to_costing: true,
  costing_return_to_technical_office: true,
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
  return_to_costing: 'Send back to Costing',
  costing_return_to_technical_office: 'Return to Technical Office',
};

export interface FlowOwner {
  department: 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | null;
  label: string;
  userId?: string | null;
}

export interface RejectReasonOption {
  code: string;
  label: string;
  requiresComment: boolean;
}

export interface AdminRejectReason extends RejectReasonOption {
  sortOrder: number;
  isActive: boolean;
}

export interface NotificationSetting {
  eventCode: string;
  channel: 'EMAIL' | 'WHATSAPP' | 'BELL';
  enabled: boolean;
}

export interface FlowCounters {
  totalWorkingDays: number;
  technicalOfficeWorkingDays: number;
  technicalOfficeDueDays: number;
  technicalOfficeTone: CounterTone;
  departmentWorkingDays: Record<'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING', number>;
  holdWorkingDays: number;
}

export interface FlowListRow {
  /** For a Section Head: the row is the own team's, so they may assign it (the server's answer). */
  canAssign?: boolean;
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
  /** R13-3: Local / Export / Region not set, from the region Sales set only. */
  classification?: 'Local' | 'Export' | 'Region not set';
  classificationSubLabel?: 'Europe' | 'Africa' | null;
  /** R13-3: the one department that owns the quotation now. */
  owner?: FlowOwner;
  /** Planning list (R13-4): the quotation's newest Sales Order, or null. */
  salesOrder?: { id: string; salesOrderNumber: string; status: string; revisionNo: number; amendmentPending?: boolean } | null;
  /** R13-3: "Read only — owned by {department}" when the viewer's department is not the owner. */
  readOnlyBanner?: string | null;
  /** Who holds it, or for a finished or returned one who worked on it last; null in the box. */
  engineerName?: string | null;
  /** When this version was made. */
  trxDate?: string | null;
  attachmentCount?: number;
  salesUserName: string | null;
  stageEnteredAt: string | null;
  lastComment: string | null;
  lastAction: string | null;
  lastActionAt: string | null;
  releasedAt: string | null;
  counters: FlowCounters;
  /** R13 step 6L: past the limit in the department that has it now (the server's one answer; screens never work it out). */
  late?: boolean;
  /** The department that has it now (TECHNICAL_OFFICE, PROCUREMENT, COSTING, SALES), or null once closed. */
  lateDepartment?: 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'SALES' | null;
  /** Not late yet and within a working day of the limit. */
  nearLimit?: boolean;
  /** R13-3: time in the department it is in now (hold left out). */
  timeInStage?: { workingDays: number; clockHours: number };
}

export interface FlowPage {
  page: number;
  pageSize: number;
  total: number;
  rows: FlowListRow[];
  /** "Late only" checked the most candidates it may; narrow the filters to be sure nothing is missed. */
  lateScanLimited?: boolean;
}

/** One version of a quotation in the Sales list, newest first. */
export interface SalesRowVersion {
  id: string;
  inquiryNumber: string;
  versionNo: number;
  isCurrent: boolean;
  createdAt: string;
  stage: FlowStage;
  toStatus: FlowToStatus;
  whereNow: string;
}

/** A Sales list row: the current version, its versions, and the counter of the department it is in now. */
export interface SalesFlowListRow extends FlowListRow {
  versionCreatedAt: string;
  departmentNow: { department: 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | null; label: string | null; workingDays: number; clockHours?: number };
  versions: SalesRowVersion[];
  /** The quotation's current Sales owner (null when nobody owns it). */
  salesOwnerName?: string | null;
  /** The reader (a Sales representative) may take this unowned quotation of their region. */
  canTakeOwnership?: boolean;
}

export interface SalesFlowPage extends Omit<FlowPage, 'rows'> {
  rows: SalesFlowListRow[];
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
  /** Work email of the person who took the step, when known. */
  actorEmail?: string | null;
  targetName: string | null;
  /** R13-3: the engineer who held it before a reassign or release. */
  fromName?: string | null;
  /** R13-3: the owning department before and after the step ("Nobody" once closed). */
  ownerFrom?: string | null;
  ownerTo?: string | null;
  /** R13-3: the listed reason of a Reject. */
  rejectReason?: string | null;
  comment: string | null;
  answer: string | null;
  createdAt: string;
}

/** Drums and containers on a version: no prices. */
export interface QuotationTechnicalSummary {
  cables: number;
  cablesWithDrums: number;
  drums: number;
  /** Null when no container study was calculated. */
  containers: number | null;
  containerTypeCode: string | null;
  containerTypeSelected: boolean;
  /** R13-8A: PRELIMINARY or FINAL for a plan saved with the checks; LEGACY for one saved before them ("not verified"); null when there is none. */
  containerState?: 'PRELIMINARY' | 'FINAL' | 'LEGACY' | null;
  /** The plan in words when it has several types, e.g. "1 × 40HQ + 1 × 20STD". */
  containerMix?: string | null;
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
  /** Item 6: "Quotation" for a Sales quotation, "Inquiry" for a customer's (Eland / VIP) inquiry. */
  recordNoun?: 'Quotation' | 'Inquiry';
  /** An ordinary customer's own request on the path: Sales works on it as on a quotation it made. */
  customerRequest?: boolean;
  inquiryNumber: string;
  versionNo: number;
  isCurrent: boolean;
  /** On an older version: the newest version of the quotation (opened read-only otherwise). */
  newestVersion?: { id: string; versionNo: number } | null;
  /** The signed-in user may copy this version to a new version (Sales owner or a Sales manager). */
  canCopyToNewVersion?: boolean;
  /** Why the copy would be refused right now, or null. */
  copyBlockedReason?: string | null;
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
  /** The holder, or who worked on it last once it left the office; null in the box. */
  engineerName?: string | null;
  /** R13-3: the one department that owns the quotation now, and the banner a non-owner reads. */
  owner?: FlowOwner;
  readOnlyBanner?: string | null;
  salesUserName: string | null;
  /** The quotation's Sales owner (who sends it to the Technical Office); null when nobody owns it. */
  salesOwner?: { userId: string; name: string | null; changedByManager: boolean } | null;
  /** The signed-in Sales manager may change the owner. */
  canChangeSalesOwner?: boolean;
  /** The signed-in Sales representative may take this unowned quotation of their region. */
  canTakeSalesOwnership?: boolean;
  lastComment: string | null;
  stageEnteredAt: string | null;
  counters: FlowCounters;
  /** R13 step 6L: past the limit in the department that has it now (the server's one answer; screens never work it out). */
  late?: boolean;
  /** The department that has it now (TECHNICAL_OFFICE, PROCUREMENT, COSTING, SALES), or null once closed. */
  lateDepartment?: 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'SALES' | null;
  /** Not late yet and within a working day of the limit. */
  nearLimit?: boolean;
  availableActions: FlowAction[];
  openReturnRequest?: { reason: string } | null;
  /** Why this Sales user cannot send the version to the Technical Office (only its Sales owner can), or null. */
  sendToTechnicalOfficeBlockedReason?: string | null;
  containerStudyShownByDefault: boolean;
  /** When Sales first sent this version to the Technical Office; region and priority are fixed from then on. */
  sentToTechnicalOfficeAt: string | null;
  /** False for VIP (Eland) inquiries, which keep their own flow and never go to the Technical Office. */
  onTechnicalOfficePath: boolean;
  /** The tracker's first step: when the first version was made, and by whom. */
  created?: { at: string; byName: string | null; byEmail: string | null };
  technicalSummary?: QuotationTechnicalSummary | null;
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

/** R13-7A: one row of a cable's packing (a spool or coil type with its pieces and pallets, or a drum). */
export interface PackingRowView {
  packingKind: 'DRUM' | 'COIL';
  coilType: 'AIR_COIL' | 'PLASTIC_SPOOL' | 'CARTON_SPOOL' | 'PLYWOOD_SPOOL' | null;
  code: string;
  label: string;
  pieceLengthM: number | null;
  pieces: number | null;
  lastPieceLengthM: number | null;
  piecesPerPallet: number | null;
  pallets: number | null;
  fullPallets: number | null;
  lastPalletPieces: number | null;
  piecesPerLayer: number | null;
  loadedHeightFullMm: number | null;
  loadedHeightLastMm: number | null;
}

export interface PackingAlarmView {
  code: string;
  level: 'ALARM' | 'NOTICE';
  message: string;
}

export interface PackingPlanView {
  source: 'AUTO' | 'MANUAL';
  rows: PackingRowView[];
  allowedDrumCodes: string[];
  totalPieces: number | null;
  totalPallets: number | null;
  cableWeightKg: number | null;
  packingWeightKg: number | null;
  palletWeightKg: number | null;
  totalWeightKg: number | null;
  weightComplete: boolean;
  alarms: PackingAlarmView[];
  refusals: string[];
  finality: 'PROVISIONAL' | 'FINAL';
}

export interface LinePacking {
  enabled: boolean;
  source: 'AUTO' | 'MANUAL' | null;
  plan: PackingPlanView | null;
  packingType: 'DRUM' | 'COIL' | null;
  coilType: PackingRowView['coilType'];
  reelCode: string | null;
}

export interface LinePackingChoices {
  drums: Array<{ code: string; type: string | null; description: string | null }>;
  packings: Array<{ code: string; coilType: NonNullable<PackingRowView['coilType']>; label: string; outerDiameterMm: number; heightMm: number }>;
}

export interface ManualPackingRowBody {
  packingKind: 'DRUM' | 'COIL';
  coilType?: PackingRowView['coilType'];
  code: string;
  pieceLengthM?: number | null;
  pieces?: number | null;
}

export interface ApprovedTdsSummary {
  fileName: string;
  versionNo: number;
  approvedByName: string | null;
  approvedAt: string;
}

export interface TechnicalLine {
  id: string;
  lineNumber: number;
  materialNumber: string | null;
  /** R13-10A: the cable version the line is made with, and whether a newer one exists. Null for a line without a Cable Master cable. */
  cableVersion?: { versionNo: number; latestVersionNo: number; isLatest: boolean; /** Uploaded on this quotation, not in the Cable Master yet. */ proposed?: boolean; validFrom: string; validTo: string | null } | null;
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
  /** R13-7A: the Packing button of the cable. Off by default. */
  packing?: LinePacking;
  /** R13-7B: the lagging of the cable and of each drum row, resolved by the server. */
  lagging?: LineLaggingView | null;
  notes: string | null;
  /** True for a cable built from parameters or designed by the engineer (not in the Cable Master). */
  isCustom?: boolean;
  technicalOffer: TechnicalOfferFile | null;
  /** R13-14.3: the approved TDS of the line's cable version; it covers the line without an upload. */
  approvedTds?: ApprovedTdsSummary | null;
  /** R13-14.6: the cable's approved default drum and length per drum: a suggestion for Cutting & Drums, or null. */
  approvedDrum?: ApprovedDrumSuggestion | null;
  /** The longest piece production makes of this cable (Costing done refuses a longer one); null when its size is not known. */
  productionLimitM?: number | null;
  /** Why the approved TDS of the cable does not cover this line (it is for another version), or null. */
  approvedTdsNote?: string | null;
  /** Costing-only Technical Sheet / BOM file (hidden from Sales & Customers). */
  technicalSheet?: TechnicalOfferFile | null;
  /** The design file kept on a custom cable. */
  designFile?: TechnicalOfferFile | null;
  /** The − side of the line tolerance; null when only the + side (or nothing) is set. */
  cableToleranceNegativePercent?: number | null;
  /** Diameter and weight for drums and containers: Cable Master, the line itself, or an estimate. */
  engineering?: TechnicalLineEngineering;
  /** The new cable built on this line (waiting for the Technical Office manager, or approved). */
  newCable?: TechnicalLineNewCable | null;
  /** The cable or BOM uploaded on this quotation: it waits for the Cable Master, or was returned (with the reason). */
  masterState?: { state: 'NOT_IN_MASTER' | 'NEW_BOM_WAITING' | 'RETURNED'; reason: string | null } | null;
}

export interface TechnicalLineNewCable {
  materialNumber: string;
  status: 'PENDING_APPROVAL' | 'APPROVED';
  builtBy: string | null;
  builtAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  /** Whether the reader decides this cable (a Section Head decides those of the own team). */
  canApprove?: boolean;
  /** Returned to the engineer, with the reason: it is corrected here and saved again. */
  returned?: { by: string | null; at: string | null; reason: string } | null;
  /** What the engineer saved, while the cable waits for approval. */
  cable: {
    description: string;
    itemCode: string;
    outerDiameterMm: number | null;
    weightKgKm: number | null;
    attributes: Record<string, string>;
    bomLines: Array<{ rawMaterialCode: string; consumption: number; uom: string; stage: string }>;
    /** The cable's last change; the approval sends it back so a cable saved again since is not approved unseen. */
    updatedAt?: string;
  } | null;
}

export interface TechnicalLineEngineering {
  diameterMm: number | null;
  weightKgPerKm: number | null;
  source: 'CABLE_MASTER' | 'LINE' | 'ESTIMATE' | null;
}

/** Drum type and empty weight from the Drum Master, by drum code (never the drum's price). */
export interface TechnicalDrumInfo {
  drumType: string | null;
  description: string | null;
  emptyWeightKg: number | null;
  flangeMm?: number | null;
  barrelMm?: number | null;
  widthMm?: number | null;
}

export interface TechnicalContainerStudyStamp {
  calculatedAt: string;
  calculatedBy: string | null;
  /** True when a cable, its length or its drums changed after the containers were calculated. */
  stale: boolean;
  /** The container type and count the engineer saw (no freight or prices). */
  plan?: TechnicalContainerPlan | null;
  /** R13-8A: PRELIMINARY or FINAL, the server's own answer; null for a plan saved before the checks existed. */
  state?: 'PRELIMINARY' | 'FINAL' | null;
  /** True for a plan saved before the checks existed: shown as "Legacy plan, not verified". */
  legacy?: boolean;
  /** The plan in words, e.g. "2 × 40HQ + 1 × 20STD". */
  mix?: string | null;
}

export type { ArrangementCheckView, ContainerStudyView, StudyOptionView, StudyPlanView, StudyUnitView, SavedPlanView } from '../domain/containerStudy/containerStudyView';

/** What the Save plan button sends: the arrangement shown, the engineer's confirmation of the stacking and the reason for a plan that is not the recommended one. */
export interface SaveContainerPlanRequest {
  arrangement: import('../domain/containerStudy/containerStudyTypes').Arrangement;
  confirmStacking?: boolean;
  rationale?: string;
  requestedState?: 'PRELIMINARY' | 'FINAL';
  /** R13-8B: replace the arrangement placed by hand with this calculated plan. */
  replaceManual?: boolean;
}

export interface TechnicalContainerPlan {
  /** One of the container engine's types: 20STD, 40STD, 40HQ or 40OT. */
  containerTypeCode: string;
  containers: number;
  /** True when the engineer picked the type; false when it is the study's best type. */
  selected: boolean;
}

export interface TechnicalQuotation {
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  isCurrent: boolean;
  customerName: string | null;
  contactPerson?: string | null;
  projectName: string | null;
  customerReference: string | null;
  requestedDeliveryDate: string | null;
  /** Sales' notes for the team, written when the quotation was made. */
  salesNotes?: string | null;
  marketRegion: MarketRegion | null;
  priority: QuotationPriority;
  canEdit: boolean;
  lockedReason: string | null;
  adverseConnected: boolean;
  /** Rematch and the cable history are for the Technical Office only. */
  canUseCableLibrary?: boolean;
  /** A Technical Office manager approves a new cable an engineer built on a line. */
  canApproveNewCables?: boolean;
  /** Release waits until the new cables are in the Cable Master (Administration's rule, off by default). */
  quotationWaitsForMaster?: boolean;
  lines: TechnicalLine[];
  /** The quotation is costed from its cables' saved drums (V2 configuration): Release waits for them. */
  costedFromDrums?: boolean;
  /** Export, and not Ex-Works. */
  containerStudyShownByDefault?: boolean;
  containerStudyHiddenReason?: 'LOCAL' | 'EX_WORKS' | null;
  containerStudy?: TechnicalContainerStudyStamp | null;
  drums?: Record<string, TechnicalDrumInfo>;
  /** R13-7B: the lagging of the quotation as a whole (the switch, the alarms, the gross weight). */
  lagging?: QuotationLaggingView;
}

export interface RecalculateLineResult {
  lineId: string;
  lineNumber: number;
  status: 'UPDATED' | 'KEPT' | 'SKIPPED' | 'FAILED';
  message: string;
}

/** R13-4: the departments a comment can be directed to. */
export type CommentDepartment = 'SALES' | 'TECHNICAL_OFFICE' | 'COSTING' | 'PROCUREMENT' | 'PLANNING';
export type ReturnRequestStatus = 'OPEN' | 'ACCEPTED' | 'DECLINED';

export interface ReturnRequestView {
  id: string;
  status: ReturnRequestStatus;
  toDepartment: CommentDepartment;
  requestedByName: string | null;
  requestedByDepartment: string;
  reason: string;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolutionReason: string | null;
  linkedAction: string | null;
  linkedFlowEventId: string | null;
}

export interface QuotationChatMessage {
  id: string;
  authorName: string;
  authorRole: string;
  authorDepartment: CommentDepartment | null;
  versionNo: number | null;
  /** Null when the reader may not read it (Costing's own talk, for Planning). */
  content: string | null;
  contentHidden: boolean;
  createdAt: string;
  mine: boolean;
  type: 'COMMENT' | 'RETURN_REQUEST';
  toDepartment: CommentDepartment | null;
  returnRequest: ReturnRequestView | null;
}

export interface QuotationChat {
  messages: QuotationChatMessage[];
  available: boolean;
  reason: string | null;
  ownerDepartment: CommentDepartment | null;
  /** The reader may send a return request to the owner now. */
  canRequestReturn: boolean;
  /** The reader's department owns the quotation: open requests show Accept and Decline. */
  canResolve: boolean;
}

export interface PostChatInput {
  content?: string;
  toDepartment?: CommentDepartment | null;
  type?: 'COMMENT' | 'RETURN_REQUEST';
  reason?: string;
}

export interface ClarificationMessageView {
  id: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
}
export interface ClarificationThreadView {
  id: string;
  kind: 'CUSTOMER' | 'TO_DRAFT';
  topic: string;
  status: string;
  versionNo: number | null;
  createdAt: string;
  updatedAt: string;
  waitingForSales: boolean;
  messages: ClarificationMessageView[];
}
export interface QuotationClarifications {
  threads: ClarificationThreadView[];
  canSend: boolean;
  canDraft: boolean;
  customerHasNoAccount?: boolean;
}

export type FlowCounterKey = 'new' | 'updates' | 'clarifications' | 'returnRequests';
export interface FlowCounter {
  key: FlowCounterKey;
  label: string;
  count: number;
  open: { list: 'technical-office' | 'sales'; query: Record<string, string> };
}
export interface FlowCountCards {
  audience: 'SALES' | 'TECHNICAL_OFFICE';
  counters: FlowCounter[];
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
  /** For a Section Head only: this person is in the own team, so the Section Head may assign to them. */
  inMyTeam?: boolean;
  id: string;
  name: string;
  isManager: boolean;
  teamName: string | null;
  marketRegion: MarketRegion | null;
}

export interface EngineerDashboard {
  inBox: number;
  urgentInBox: number;
  /** Everything I hold: in progress, on hold and at Procurement. */
  myWork: number;
  mineInProgress: number;
  mineOnHold: number;
  mineAtProcurement: number;
  /** Everyone's quotations on hold at the Technical Office. */
  onHold: number;
  /** Every open quotation past the due working days. */
  late: number;
  mineLate: number;
  releasedToday: number;
  returnedToday: number;
  rejectedToday: number;
  /** Item 15: what I finished (released, returned or rejected) today and this week. */
  doneToday: number;
  doneThisWeek: number;
  mineNearLimit: number;
  myOldest: { inquiryId: string; number: string; days: number } | null;
  myVipRequests: number;
  /** Only for a Section Head: the own team's open quotations and the cables waiting for their decision; `note` says what is missing (no team). */
  sectionHead?: { teamOpen: number; cablesWaiting: number; note: string | null };
}

export interface ManagerEngineerColumn {
  userId: string;
  name: string;
  teamName: string | null;
  marketRegion: MarketRegion | null;
  isManager: boolean;
  open: number;
  inProgress: number;
  onHold: number;
  atProcurement: number;
  late: number;
  finishedToday: number;
  oldestDays: number | null;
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
  finishedOfReceivedToday: number;
  receivedByRegion: Record<MarketRegion, { new: number; updates: number; done: number }>;
  newToday: number;
  updatesToday: number;
  openTotal: number;
  status: {
    inBox: number;
    inProgress: number;
    onHold: number;
    atProcurement: number;
    returnedToSales: number;
    releasedToday: number;
    rejectedToday: number;
    urgentOpen: number;
    late: number;
    /** Open, not on hold, within a working day of the limit. */
    nearLimit: number;
  };
  teams: Array<{ marketRegion: MarketRegion | null; label: string; inBox: number; engineers: ManagerEngineerColumn[] }>;
  engineers: ManagerEngineerColumn[];
}

export interface TechnicalOfficeFilterOptions {
  salesAgents: Array<{ id: string; name: string }>;
  engineers: Array<{ id: string; name: string; marketRegion: MarketRegion | null; teamName: string | null }>;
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
  uploadedBy?: string | null;
  /** R13-5: INTERNAL (the technical path only) or SALES_AND_CUSTOMER. */
  visibility?: 'INTERNAL' | 'SALES_AND_CUSTOMER' | string | null;
  uploadedByDepartment?: string | null;
}

/** R13-5 Urgent (D7). */
export type UrgentStatusValue = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface UrgentRequestRow {
  id: string;
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  customerName: string;
  region: string | null;
  regionLabel: string | null;
  requestedByName: string | null;
  reason: string;
  status: UrgentStatusValue;
  createdAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionBasis: 'REGION_MANAGER' | 'ADMIN_REGION_WITHOUT_MANAGER' | null;
  rejectionReason: string | null;
  /** Set while nobody can decide it yet (note): "No Sales Manager for this region". */
  note: string | null;
}
export interface UrgentState {
  request: UrgentRequestRow | null;
  canRequest: boolean;
  cannotRequestReason: string | null;
  canDecide: boolean;
}
export interface CombinedOfferInfo {
  fileName: string;
  byteSize: number;
  uploadedBy: string | null;
  createdAt: string;
  lines: Array<{ lineNumber: number; pageFrom: number | null; pageTo: number | null }>;
  attachmentId: string;
  lineId: string;
}
export interface CombinedOfferPlan {
  pageCount: number | null;
  ranges: Array<{ lineId: string; lineNumber: number; from: number; to: number; materialNumber?: string | null }>;
  /** TEXT: the pages were read. ORDER: no page names a cable, so the pages are a guess by line order. */
  basis?: 'TEXT' | 'ORDER';
  /** Cables without pages, and why. */
  unplaced?: Array<{ lineId: string; lineNumber: number; materialNumber?: string | null; why: string }>;
  /** Pages of no cable of the quotation. */
  otherPages?: Array<{ page: number; number: string | null }>;
  /** Pages without a number, taken with the page before. */
  continued?: number[];
}
export interface RegionCoverageView {
  gaps: Array<{ region: string; label: string }>;
  warning: string | null;
}

export interface FlowListQuery {
  /** R13-15: the list a dashboard card counted, and the period of its finished work. */
  state?: string;
  period?: string;
  page?: number;
  pageSize?: number;
  scope?: string;
  /** NONE (Sales list only): quotations without a region. */
  region?: MarketRegion | 'NONE' | '';
  priority?: QuotationPriority | '';
  status?: string;
  search?: string;
  /** Sales list only: "where now" groups (one, several joined by commas, or OPEN). */
  whereNow?: string;
  /** Sales list only: last sent to the Technical Office on or after this day (YYYY-MM-DD). */
  sentFrom?: string;
  customer?: string;
  refNo?: string;
  dateFrom?: string;
  dateTo?: string;
  salesUserId?: string;
  engineerId?: string;
  hasAttachments?: boolean;
  /** Sales list only (a Sales manager): the quotations of this Sales user. */
  owner?: string;
  /** Sales list only: the transaction type. */
  transactionType?: string;
  /** Tracking tab (R13-3). */
  classification?: 'LOCAL' | 'EXPORT' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' | 'NOT_SET' | '';
  owningDepartment?: 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | '';
  includeClosed?: boolean;
  /** Counter lists (R13-4): the filter a counter opens. */
  counter?: FlowCounterKey | 'approval';
  /** Planning list: with or without a Sales Order. */
  hasSalesOrder?: boolean;
  lateOnly?: boolean;
  nearOnly?: boolean;
}

export interface FlowActionInput {
  action: FlowAction;
  comment?: string;
  targetUserId?: string;
  answer?: 'AVAILABLE' | 'NOT_AVAILABLE';
  /** reject: the code of the listed reason. */
  rejectReasonCode?: string;
  marketRegion?: MarketRegion;
  priority?: QuotationPriority;
}

const BASE = '/api/quotation-flow';
const id = (v: string) => encodeURIComponent(v);

function qs(query: FlowListQuery = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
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
  // The browser's own words for a call that never reached the server ("Failed to fetch") tell the reader nothing.
  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) {
    return `${fallback} The server could not be reached. Check your connection and try again.`;
  }
  return err instanceof Error ? err.message : fallback;
}

async function download(token: string, url: string, fileName: string) {
  saveBlob((await httpClient.getBlob(url, { token })).blob, fileName);
}

function saveBlob(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export interface PilotCount {
  count: number;
  open: { list: 'technical-office'; query: Record<string, string> };
}
export interface TechnicalOfficeManagerPilot {
  classifications: Array<{ key: string; label: string; total: PilotCount; byStatus: Array<PilotCount & { key: string; label: string }> }>;
  owners: Array<PilotCount & { key: string; label: string }>;
}

/** Sales' delivery and VAT choices with the figures they go with. */
export interface SalesTermsState {
  applies: boolean;
  local: boolean;
  editable: boolean;
  currency: string;
  terms: { delivery: 'COLLECT' | 'SITE_INSIDE' | 'SITE_SEPARATE' | null; vatMode: 'INCLUDED' | 'ADDED' | null; incoterm: string | null };
  incoterms: string | null;
  incotermOptions: string[];
  place: string;
  transport: number | null;
  insurance: number | null;
  vatRatePercent: number | null;
  result: { reminders: string[]; grandTotal: number } | null;
}

export const quotationFlowApi = {
  salesTerms: (token: string, inquiryId: string) => httpClient.get<SalesTermsState>(`${BASE}/quotations/${id(inquiryId)}/sales-terms`, { token }),
  setSalesTerms: (token: string, inquiryId: string, input: SalesTermsState['terms'] & { place: string }) =>
    httpClient.put<SalesTermsState>(`${BASE}/quotations/${id(inquiryId)}/sales-terms`, input, { token }),
  /** Costing: the insurance and the VAT rate of this quotation. */
  setCostingTerms: (token: string, inquiryId: string, input: { insurance?: string; vatRatePercent?: string }) =>
    httpClient.put<unknown>(`${BASE}/quotations/${id(inquiryId)}/costing-terms`, input, { token }),
  managerPilot: (token: string) => httpClient.get<TechnicalOfficeManagerPilot>(`${BASE}/technical-office/manager-pilot`, { token }),
  /** R13-3: the listed reasons for Reject (manager or administrator). */
  rejectReasons: (token: string) => httpClient.get<{ reasons: RejectReasonOption[] }>(`${BASE}/reject-reasons`, { token }).then((r) => r.reasons),
  /** R13-3 (Administration > Workflows): every reason, active or not. */
  allRejectReasons: (token: string) => httpClient.get<{ reasons: AdminRejectReason[] }>(`${BASE}/reject-reasons?all=true`, { token }).then((r) => r.reasons),
  saveRejectReason: (token: string, input: { code: string; label: string; requiresComment?: boolean; sortOrder?: number; isActive?: boolean }) =>
    httpClient.put<{ reason: AdminRejectReason }>(`${BASE}/reject-reasons`, input, { token }).then((r) => r.reason),
  notificationSettings: (token: string) => httpClient.get<{ settings: NotificationSetting[] }>(`${BASE}/notification-settings`, { token }).then((r) => r.settings),
  setNotificationSetting: (token: string, input: NotificationSetting) => httpClient.put<NotificationSetting>(`${BASE}/notification-settings`, input, { token }),
  engineers: (token: string) => httpClient.get<{ engineers: TechnicalOfficeEngineer[] }>(`${BASE}/engineers`, { token }).then((r) => r.engineers),
  searchCables: (token: string, search: string) => httpClient.get<CableSearchResult>(`${BASE}/cables?search=${id(search)}`, { token }),

  technicalOfficeList: (token: string, query: FlowListQuery) => httpClient.get<FlowPage>(`${BASE}/technical-office/quotations${qs(query)}`, { token }),
  technicalOfficeFilterOptions: (token: string) => httpClient.get<TechnicalOfficeFilterOptions>(`${BASE}/technical-office/filter-options`, { token }),
  engineerDashboard: (token: string) => httpClient.get<EngineerDashboard>(`${BASE}/technical-office/dashboard`, { token }),
  managerDashboard: (token: string) => httpClient.get<ManagerDashboard>(`${BASE}/technical-office/manager-dashboard`, { token }),
  salesList: (token: string, query: FlowListQuery) => httpClient.get<SalesFlowPage>(`${BASE}/sales/quotations${qs(query)}`, { token }),
  departmentList: (token: string, department: 'procurement' | 'costing' | 'planning', query: FlowListQuery) =>
    httpClient.get<FlowPage>(`${BASE}/departments/${department}/quotations${qs(query)}`, { token }),

  detail: (token: string, inquiryId: string) => httpClient.get<QuotationFlowDetail>(`${BASE}/quotations/${id(inquiryId)}`, { token }),
  runAction: (token: string, inquiryId: string, input: FlowActionInput) => httpClient.post<unknown>(`${BASE}/quotations/${id(inquiryId)}/actions`, input, { token }),
  setRouting: (token: string, inquiryId: string, input: { marketRegion?: MarketRegion; priority?: QuotationPriority }) =>
    httpClient.patch<unknown>(`${BASE}/quotations/${id(inquiryId)}/routing`, input, { token }),
  /** Sales manager: name the active Sales user who owns the quotation from now on (item 0). */
  changeSalesOwner: (token: string, inquiryId: string, userId: string) =>
    httpClient.post<QuotationFlowDetail>(`${BASE}/quotations/${id(inquiryId)}/sales-owner`, { userId }, { token }),
  /** A Sales representative takes an unowned quotation of their region. */
  takeSalesOwnership: (token: string, inquiryId: string) =>
    httpClient.post<QuotationFlowDetail>(`${BASE}/quotations/${id(inquiryId)}/take-ownership`, {}, { token }),

  /** Costing: what Costing done would lock, computed now and saved nowhere (dry run). */
  costPreview: (token: string, inquiryId: string) => httpClient.get<CostPreview>(`${BASE}/quotations/${id(inquiryId)}/cost-preview`, { token }),
  /** Costing: the scrap rule ('' none, null automatic) and scrap-from-drums tick of one BOM line of a cable line. */
  setBomScrap: (token: string, inquiryId: string, lineId: string, input: BomScrapInput) =>
    httpClient.put<unknown>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/bom-scrap`, input, { token }),
  /** Costing: missing raw material prices typed in the quotation (they count there at once); a manager can approve them in the same press. */
  typeMaterialPrices: (token: string, inquiryId: string, input: { prices: TypedMaterialPrice[]; approve: boolean }) =>
    httpClient.post<{ notApproved: string[] }>(`${BASE}/quotations/${id(inquiryId)}/material-prices`, input, { token }),
  /** Costing manager: approve, or reject with a reason, a price typed in the quotation. */
  decideMaterialPrice: (token: string, inquiryId: string, priceId: string, input: { decision: 'approve' | 'reject'; reason?: string }) =>
    httpClient.post<unknown>(`${BASE}/quotations/${id(inquiryId)}/material-prices/${id(priceId)}/decision`, input, { token }),
  /** Costing: the price of a drum of the quotation that has none. */
  typeDrumPrice: (token: string, inquiryId: string, input: { drumCode: string; price: string; currency: string }) =>
    httpClient.post<unknown>(`${BASE}/quotations/${id(inquiryId)}/drum-prices`, input, { token }),
  /** Costing: ask Procurement for the prices of these materials. */
  askForPrices: (token: string, inquiryId: string, input: { materialCodes: string[]; note: string }) =>
    httpClient.post<{ asked: string[]; alreadyAsked: string[] }>(`${BASE}/quotations/${id(inquiryId)}/price-requests`, input, { token }),
  /** Costing: the freight of the whole quotation. */
  setFreight: (token: string, inquiryId: string, input: FreightInput) =>
    httpClient.put<{ total: number | null }>(`${BASE}/quotations/${id(inquiryId)}/freight`, input, { token }),
  /** Procurement: the open price requests, and its answers. */
  priceRequests: (token: string) => httpClient.get<{ currencies: string[]; requests: OpenPriceRequest[] }>(`${BASE}/price-requests`, { token }),
  answerPriceRequests: (token: string, answers: PriceRequestAnswer[]) =>
    httpClient.post<{ answered: string[]; notNeeded?: string[] }>(`${BASE}/price-requests/answers`, { answers }, { token }),
  declinePriceRequest: (token: string, requestId: string, reason: string) =>
    httpClient.post<unknown>(`${BASE}/price-requests/${id(requestId)}/decline`, { reason }, { token }),
  /** The cables that are not in the Cable Master yet, or changed after pricing (no material is named). */
  cableMarks: (token: string, inquiryId: string) => httpClient.get<{ marks: CableMark[] }>(`${BASE}/quotations/${id(inquiryId)}/cable-marks`, { token }),
  /** Costing: price the cables corrected at Add to master with their new design. */
  priceCorrectedDesign: (token: string, inquiryId: string) => httpClient.post<{ lines: number[] }>(`${BASE}/quotations/${id(inquiryId)}/corrected-design`, {}, { token }),
  /** Costing, after Costing done: typed prices rejected since. */
  rejectedPrices: (token: string, inquiryId: string) => httpClient.get<{ notices: string[] }>(`${BASE}/quotations/${id(inquiryId)}/rejected-prices`, { token }),
  /** Costing: the standard production length of one drum row of a cable line (null clears it). */
  setDrumStandardLength: (token: string, inquiryId: string, lineId: string, input: DrumStandardLengthInput) =>
    httpClient.put<unknown>(`${BASE}/quotations/${id(inquiryId)}/lines/${id(lineId)}/drum-standard-length`, input, { token }),
  technical: (token: string, inquiryId: string) => httpClient.get<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical`, { token }),
  addLine: (token: string, inquiryId: string, input: { materialNumber: string; requestedLengthMeters?: number }) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines`, input, { token }),
  updateLine: (
    token: string,
    inquiryId: string,
    lineId: string,
    patch: Partial<
      Pick<
        TechnicalLine,
        'description2' | 'requestedLengthMeters' | 'requestedQuantity' | 'cuttingLengthMeters' | 'drumType' | 'cableTolerancePercent' | 'cableToleranceNegativePercent' | 'drumSchedule' | 'notes'
      >
    >
  ) => httpClient.patch<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}`, patch, { token }),
  /** Every cable line of the version, in the new order (no new version). */
  reorderLines: (token: string, inquiryId: string, lineIds: string[]) =>
    httpClient.post<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/reorder`, { lineIds }, { token }),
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
  /** R13-7B: the Lagging switch of the quotation, a cable or a drum row; the reply is the new technical view. */
  setLagging: (token: string, inquiryId: string, body: { level: 'QUOTATION' | 'LINE' | 'DRUM'; choice: 'ON' | 'OFF' | 'INHERIT'; lineId?: string; drumKey?: string }) =>
    httpClient.put<{ technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/technical/lagging`, body, { token }),
  /** R13-7A: the Packing button of a cable: on (automatic, or the rows chosen by hand) or off. */
  setLinePacking: (token: string, inquiryId: string, lineId: string, input: { enabled: boolean; rows?: ManualPackingRowBody[] }) =>
    httpClient.put<{ packing: LinePacking; technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/packing`, input, { token }),
  linePackingChoices: (token: string, inquiryId: string, lineId: string) =>
    httpClient.get<LinePackingChoices>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/packing/choices`, { token }),
  recalculateQuotation: (token: string, inquiryId: string) =>
    httpClient.post<{ results: RecalculateLineResult[]; technical: TechnicalQuotation }>(`${BASE}/quotations/${id(inquiryId)}/technical/recalculate`, {}, { token }),
  /** R13-8A: the container study, worked out by the server from the quotation's own data (a read: nothing is saved). */
  containerStudy: (token: string, inquiryId: string, stuffing: 'Rolling' | 'Forklifting' = 'Rolling') =>
    httpClient.get<ContainerStudyView>(`${BASE}/quotations/${id(inquiryId)}/technical/container-study?stuffing=${stuffing}`, { token }),
  /** R13-8A: saves a plan; the server checks it again and answers with the study (or refuses, naming what is wrong). */
  saveContainerPlan: (token: string, inquiryId: string, body: SaveContainerPlanRequest) =>
    httpClient.put<ContainerStudyView>(`${BASE}/quotations/${id(inquiryId)}/technical/container-plan`, body, { token }),
  /** R13-8B: is this arrangement allowed (one move)? Nothing is saved. `before` is the arrangement before the move. */
  checkContainerArrangement: (token: string, inquiryId: string, body: { arrangement: import('../domain/containerStudy/containerStudyTypes').Arrangement; before?: import('../domain/containerStudy/containerStudyTypes').Arrangement | null }) =>
    httpClient.post<import('../domain/containerStudy/containerStudyView').ArrangementCheckView>(`${BASE}/quotations/${id(inquiryId)}/technical/container-plan/check`, body, { token }),
  activity: (token: string, inquiryId: string) =>
    httpClient.get<{ items: TechnicalActivityItem[] }>(`${BASE}/quotations/${id(inquiryId)}/technical/activity`, { token }).then((r) => r.items),
  chat: (token: string, inquiryId: string) => httpClient.get<QuotationChat>(`${BASE}/quotations/${id(inquiryId)}/chat`, { token }),
  postChat: (token: string, inquiryId: string, input: string | PostChatInput) =>
    httpClient.post<QuotationChatMessage>(`${BASE}/quotations/${id(inquiryId)}/chat`, typeof input === 'string' ? { content: input } : input, { token }),
  acceptReturnRequest: (token: string, inquiryId: string, requestId: string, comment?: string) =>
    httpClient.post<{ id: string; status: ReturnRequestStatus }>(`${BASE}/quotations/${id(inquiryId)}/return-requests/${id(requestId)}/accept`, comment ? { comment } : {}, { token }),
  declineReturnRequest: (token: string, inquiryId: string, requestId: string, reason: string) =>
    httpClient.post<{ id: string; status: ReturnRequestStatus }>(`${BASE}/quotations/${id(inquiryId)}/return-requests/${id(requestId)}/decline`, { reason }, { token }),
  clarifications: (token: string, inquiryId: string) =>
    httpClient.get<QuotationClarifications>(`${BASE}/quotations/${id(inquiryId)}/clarifications`, { token }),
  openClarification: (token: string, inquiryId: string, input: { topic: string; message: string; draftId?: string }) =>
    httpClient.post<ClarificationThreadView>(`${BASE}/quotations/${id(inquiryId)}/clarifications`, input, { token }),
  replyClarification: (token: string, inquiryId: string, threadId: string, content: string) =>
    httpClient.post<ClarificationThreadView>(`${BASE}/quotations/${id(inquiryId)}/clarifications/${id(threadId)}/messages`, { content }, { token }),
  draftClarification: (token: string, inquiryId: string, question: string) =>
    httpClient.post<ClarificationThreadView>(`${BASE}/quotations/${id(inquiryId)}/clarification-drafts`, { question }, { token }),
  counters: (token: string, audience?: 'SALES' | 'TECHNICAL_OFFICE') =>
    httpClient.get<FlowCountCards>(`${BASE}/counters${audience ? `?audience=${audience}` : ''}`, { token }),
  downloadLineFile: (token: string, inquiryId: string, lineId: string, file: TechnicalOfferFile) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/files/${id(file.id)}`, file.fileName),
  removeTechnicalOffer: (token: string, inquiryId: string, lineId: string, attachmentId: string) =>
    httpClient.del<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-offer/${id(attachmentId)}`, { token }),
  downloadTechnicalOffer: (token: string, inquiryId: string, lineId: string, file: TechnicalOfferFile) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-offer/${id(file.id)}`, file.fileName),
  downloadApprovedTds: (token: string, inquiryId: string, lineId: string, tds: ApprovedTdsSummary) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/approved-tds`, tds.fileName),
  downloadCableTds: (token: string, materialNumber: string) => download(token, `/api/cables/${id(materialNumber)}/tds.pdf`, `TDS-${materialNumber}.pdf`),
  uploadTechnicalSheet: async (token: string, inquiryId: string, lineId: string, file: File) =>
    httpClient.post<TechnicalQuotation>(
      `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-sheet`,
      { fileName: file.name, mimeType: file.type, contentBase64: await fileToBase64(file) },
      { token }
    ),
  removeTechnicalSheet: (token: string, inquiryId: string, lineId: string, attachmentId: string) =>
    httpClient.del<TechnicalQuotation>(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-sheet/${id(attachmentId)}`, { token }),
  downloadTechnicalSheet: (token: string, inquiryId: string, lineId: string, file: TechnicalOfferFile) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(lineId)}/technical-sheet/${id(file.id)}`, file.fileName),
  /** Every cable's TDS (the uploaded one, else the approved one) and technical sheet, as one zip. */
  downloadAllSheets: async (token: string, inquiryId: string, lines: TechnicalLine[], zipName: string) => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const add = async (lineNumber: number | string, kind: string, path: string, fileName: string) => {
      const { blob } = await httpClient.getBlob(`${BASE}/quotations/${id(inquiryId)}/technical/lines/${path}`, { token });
      zip.file(`Line ${lineNumber} - ${kind} - ${fileName.replace(/[\\/]/g, '-')}`, await blob.arrayBuffer());
    };
    for (const line of lines) {
      if (line.technicalOffer) await add(line.lineNumber, 'TDS', `${id(line.id)}/technical-offer/${id(line.technicalOffer.id)}`, line.technicalOffer.fileName);
      else if (line.approvedTds) await add(line.lineNumber, 'TDS', `${id(line.id)}/approved-tds`, line.approvedTds.fileName);
      if (line.technicalSheet) await add(line.lineNumber, 'Tech sheet', `${id(line.id)}/technical-sheet/${id(line.technicalSheet.id)}`, line.technicalSheet.fileName);
    }
    saveBlob(await zip.generateAsync({ type: 'blob' }), zipName);
  },

  urgentState: (token: string, inquiryId: string) => httpClient.get<UrgentState>(`${BASE}/quotations/${id(inquiryId)}/urgent`, { token }),
  requestUrgent: (token: string, inquiryId: string, reason: string) => httpClient.post<UrgentState>(`${BASE}/quotations/${id(inquiryId)}/urgent`, { reason }, { token }),
  decideUrgent: (token: string, inquiryId: string, requestId: string, input: { approve: boolean; reason?: string }) =>
    httpClient.post<UrgentState>(`${BASE}/quotations/${id(inquiryId)}/urgent/${id(requestId)}/decision`, input, { token }),
  urgentRequests: (token: string) => httpClient.get<{ requests: UrgentRequestRow[]; total: number }>(`${BASE}/urgent-requests`, { token }),
  regionCoverage: (token: string) => httpClient.get<RegionCoverageView>(`${BASE}/region-coverage`, { token }),
  combinedOffer: (token: string, inquiryId: string) =>
    httpClient.get<{ combined: CombinedOfferInfo | null }>(`${BASE}/quotations/${id(inquiryId)}/technical-offer/combined`, { token }).then((r) => r.combined),
  previewCombinedOffer: async (token: string, inquiryId: string, file: File) =>
    httpClient.post<CombinedOfferPlan>(
      `${BASE}/quotations/${id(inquiryId)}/technical-offer/combined/preview`,
      { fileName: file.name, mimeType: file.type, contentBase64: await fileToBase64(file) },
      { token }
    ),
  uploadCombinedOffer: async (token: string, inquiryId: string, file: File, lines: Array<{ lineId: string; from: number; to: number }>) =>
    httpClient.post<TechnicalQuotation>(
      `${BASE}/quotations/${id(inquiryId)}/technical-offer/combined`,
      { fileName: file.name, mimeType: file.type, contentBase64: await fileToBase64(file), lines },
      { token }
    ),
  downloadCombinedOffer: (token: string, inquiryId: string, combined: CombinedOfferInfo) =>
    download(token, `${BASE}/quotations/${id(inquiryId)}/technical/lines/${id(combined.lineId)}/technical-offer/${id(combined.attachmentId)}`, combined.fileName),
  uploadQuotationFile: async (token: string, inquiryId: string, file: File, visibility: 'INTERNAL' | 'SALES_AND_CUSTOMER') =>
    httpClient.post<{ file: QuotationFile }>(
      `${BASE}/quotations/${id(inquiryId)}/files`,
      { fileName: file.name, mimeType: file.type, contentBase64: await fileToBase64(file), visibility },
      { token }
    ),
  removeQuotationFile: (token: string, inquiryId: string, fileId: string) => httpClient.del<{ deleted: boolean }>(`${BASE}/quotations/${id(inquiryId)}/files/${id(fileId)}`, { token }),
  files: (token: string, inquiryId: string) => httpClient.get<{ files: QuotationFile[] }>(`${BASE}/quotations/${id(inquiryId)}/files`, { token }).then((r) => r.files),
  downloadFile: (token: string, inquiryId: string, file: QuotationFile) => download(token, `${BASE}/quotations/${id(inquiryId)}/files/${id(file.id)}`, file.fileName),
};

/** Where each department opens a quotation. Matches the links in the server's notifications. */
export const quotationFlowLinks = {
  technicalOffice: (inquiryId: string) => `/internal/technical-office/quotations/${id(inquiryId)}`,
  sales: (inquiryId: string) => `/internal/quotations?inquiry=${id(inquiryId)}`,
  costing: (inquiryId: string) => `/internal/costing?tab=quotation_box&inquiry=${id(inquiryId)}`,
  procurement: (inquiryId: string) => `/internal/procurement?inquiry=${id(inquiryId)}`,
  planning: (inquiryId: string) => `/internal/planning?inquiry=${id(inquiryId)}`,
};
