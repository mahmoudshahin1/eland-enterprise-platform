import type { CommercialInquiryDto, CommercialInquiryLineDto } from '../../services/commercialInquiryApiService';
import { displayInquiryNumber, isInquirySentOrSubmitted, portalLifecycleFromInquiry } from '../../domain/inquiryPortalLifecycle';
import { resolveBannerDocumentIdentity, type BannerIdentity } from '../../domain/bannerDocumentIdentity';
import { inquiryKpiBucketOf } from '../../domain/customerListKpi';
import { isInquiryOrdered } from '../../domain/inquiryOrderState';
import type { InquiryWorkspaceTab } from '../inquiry-quotation/inquiryWorkspaceTabs';

export type CustomerInquiryPresentationTabId =
  | 'lines'
  | 'cutting_drums'
  | 'container_study'
  | 'documents'
  | 'costing'
  | 'activity'
  | 'quotation'
  | 'contract'
  | 'history'
  | 'overview';

export type CustomerInquiryPresentationTab = {
  id: CustomerInquiryPresentationTabId;
  label: string;
  count?: number;
  overflow?: boolean;
};

type WorkspaceTabEntry = { id: InquiryWorkspaceTab; label: string; count?: number };

/** Screenshot tab order; Overview / Quotation stay available in overflow. */
export function customerInquiryPresentationTabs(
  workspaceTabs: WorkspaceTabEntry[]
): CustomerInquiryPresentationTab[] {
  const byId = new Map(workspaceTabs.map((tab) => [tab.id, tab]));
  const tabs: CustomerInquiryPresentationTab[] = [];
  const lines = byId.get('lines');
  if (lines) tabs.push({ id: 'lines', label: 'Cable Lines', count: lines.count });
  if (byId.has('drum_plan') || byId.has('cutting')) {
    tabs.push({ id: 'cutting_drums', label: 'Cutting & Drums' });
  }
  const container = byId.get('container_study');
  if (container) tabs.push({ id: 'container_study', label: 'Container Study' });
  const documents = byId.get('documents');
  if (documents) tabs.push({ id: 'documents', label: 'Documents', count: documents.count });
  const costing = byId.get('costing');
  if (costing) tabs.push({ id: 'costing', label: 'Costing' });
  const activity = byId.get('activity');
  if (activity) tabs.push({ id: 'activity', label: 'Activity' });
  const quotation = byId.get('quotation');
  if (quotation) {
    tabs.push({
      id: 'quotation',
      label: 'Quotation',
      count: quotation.count,
      overflow: !(quotation.count && quotation.count > 0),
    });
  }
  // Item 7: the customer sees every version of the inquiry.
  const history = byId.get('history');
  if (history) tabs.push({ id: 'history', label: 'Versions', count: history.count });
  if (byId.has('contract')) tabs.push({ id: 'contract', label: 'Submit & contract' });
  if (byId.has('overview')) {
    tabs.push({ id: 'overview', label: 'Overview', overflow: true });
  }
  return tabs;
}

export function workspaceTabForPresentation(
  id: CustomerInquiryPresentationTabId
): InquiryWorkspaceTab {
  if (id === 'cutting_drums') return 'drum_plan';
  return id;
}

export function presentationTabFromWorkspace(
  tab: InquiryWorkspaceTab
): CustomerInquiryPresentationTabId {
  if (tab === 'drum_plan' || tab === 'cutting') return 'cutting_drums';
  if (tab === 'quotation') return 'quotation';
  if (tab === 'contract') return 'contract';
  if (tab === 'overview') return 'overview';
  if (tab === 'costing') return 'costing';
  if (tab === 'documents') return 'documents';
  if (tab === 'container_study') return 'container_study';
  if (tab === 'activity' || tab === 'audit') return 'activity';
  if (tab === 'history') return 'history';
  return 'lines';
}

export function isCustomerCuttingDrumsTab(tab: InquiryWorkspaceTab): boolean {
  return tab === 'drum_plan' || tab === 'cutting';
}

/** V2 Engine bridge kinds mounted by inquiry detail. Never both drums + cutting for customer. */
export type InquiryV2TabBridgeKind = 'costing' | 'cutting' | 'drums' | 'cutting_drums';

/**
 * At most one V2 Engine bridge per presentation tab.
 * Customer Cutting & Drums is a single combined workspace — never drums and cutting together.
 * Internal Drums vs Cutting stay separate tabs.
 */
export function resolveInquiryV2TabBridges(input: {
  isCustomer: boolean;
  tab: InquiryWorkspaceTab;
  combineCuttingDrums?: boolean;
}): InquiryV2TabBridgeKind[] {
  if ((input.isCustomer || input.combineCuttingDrums === true) && isCustomerCuttingDrumsTab(input.tab)) {
    return ['cutting_drums'];
  }
  if (input.tab === 'drum_plan') return ['drums'];
  if (input.tab === 'cutting') return ['cutting'];
  return [];
}

export function inquiryCuttingDrumsWorkspace(input: {
  isCustomer: boolean;
  tab: InquiryWorkspaceTab;
  /** Staff on a Sales quotation: Drums and Cutting are one tab, shown like the customer's combined one. */
  combineCuttingDrums?: boolean;
}): {
  showPackingTable: boolean;
  showCuttingWorkbench: boolean;
  v2BridgeTabs: InquiryV2TabBridgeKind[];
} {
  const combined = (input.isCustomer || input.combineCuttingDrums === true) && isCustomerCuttingDrumsTab(input.tab);
  return {
    showPackingTable: input.tab === 'drum_plan' || combined,
    showCuttingWorkbench: input.tab === 'cutting' || combined,
    v2BridgeTabs: resolveInquiryV2TabBridges(input),
  };
}

/** Packing host gets the single V2 bridge whenever packing is visible. */
export function shouldMountInquiryV2BridgeInPacking(workspace: {
  showPackingTable: boolean;
  v2BridgeTabs: InquiryV2TabBridgeKind[];
}): boolean {
  return workspace.showPackingTable && workspace.v2BridgeTabs.length > 0;
}

/** Cutting host gets the V2 bridge only when packing is not shown (internal Cutting tab). */
export function shouldMountInquiryV2BridgeInCutting(workspace: {
  showPackingTable: boolean;
  showCuttingWorkbench: boolean;
  v2BridgeTabs: InquiryV2TabBridgeKind[];
}): boolean {
  return !workspace.showPackingTable && workspace.showCuttingWorkbench && workspace.v2BridgeTabs.length > 0;
}

export function v2EngineSectionsForBridgeTab(tab: InquiryV2TabBridgeKind): {
  showCosting: boolean;
  showCutting: boolean;
  showDrums: boolean;
} {
  return {
    showCosting: tab === 'costing',
    showCutting: tab === 'cutting' || tab === 'cutting_drums',
    showDrums: tab === 'drums' || tab === 'cutting_drums',
  };
}

export function lineHasV2SnapshotLineage(
  line:
    | {
        v2CurrentSnapshotId?: string | null;
        snapshots?: unknown[] | null;
      }
    | null
    | undefined
): boolean {
  if (!line) return false;
  if (line.v2CurrentSnapshotId) return true;
  return Array.isArray(line.snapshots) && line.snapshots.length > 0;
}

/** V2 Engine chrome requires persisted snapshot lineage — not workflowChannel alone. */
export function shouldRenderV2EngineChrome(input: {
  workflowChannel?: string | null;
  line?: {
    v2CurrentSnapshotId?: string | null;
    snapshots?: unknown[] | null;
  } | null;
}): boolean {
  void input.workflowChannel;
  return lineHasV2SnapshotLineage(input.line);
}

export function snapshotConflictLabel(line: {
  snapshots?: Array<{
    bomGovernanceBlocked?: boolean;
    unresolvedBomConflictCount?: number;
  }> | null;
}): string | null {
  const snap = line.snapshots?.[0];
  if (!snap) return null;
  if (snap.bomGovernanceBlocked || snap.unresolvedBomConflictCount > 0) {
    return `BOM governance blocked — ${snap.unresolvedBomConflictCount} unresolved conflict(s) (incl. BOM 81 when applicable).`;
  }
  return null;
}

/** Title, number, breadcrumb and reference line of the banner for the inquiry version that is open. */
export function customerBannerIdentity(
  inquiry: Pick<CommercialInquiryDto, 'inquiryNumber' | 'status' | 'versionNo' | 'quotations'> & { commercialMetadata?: unknown; isCurrent?: boolean }
): BannerIdentity {
  const metadata = (inquiry.commercialMetadata || {}) as Record<string, unknown>;
  return resolveBannerDocumentIdentity({
    inquiryNumber: displayInquiryNumber(inquiry) || '—',
    versionNo: inquiry.versionNo || 1,
    lifecycle: inquiryKpiBucketOf({ status: inquiry.status, isCurrent: inquiry.isCurrent !== false, commercialMetadata: inquiry.commercialMetadata }),
    quotations: (inquiry.quotations || []).map((q) => ({ quotationNumber: q.quotationNumber || '', versionNo: q.versionNo, status: q.status || '' })),
    salesOrderNumber: typeof metadata.salesOrderNumber === 'string' ? metadata.salesOrderNumber : null,
  });
}

function payloadText(payload: Record<string, unknown> | null | undefined, key: string): string {
  if (!payload) return '';
  const value = payload[key];
  if (value == null || value === '') return '';
  return String(value).trim();
}

export function customerCableTypeLabel(line: CommercialInquiryLineDto): string {
  const payload = line.configurationPayload as Record<string, unknown> | undefined;
  const fromPayload =
    payloadText(payload, 'cableType') ||
    payloadText(payload, 'family') ||
    payloadText(payload, 'application') ||
    payloadText(payload, 'type');
  if (fromPayload) return fromPayload;
  const desc = line.cableDescription || '';
  if (/instrument/i.test(desc)) return 'Instrumentation';
  if (/control/i.test(desc)) return 'Control Cable';
  if (/power/i.test(desc)) return 'Power Cable';
  if (/\bLV\b/i.test(desc)) return 'LV Cable';
  if (/\bMV\b/i.test(desc)) return 'MV Cable';
  return '—';
}

export function customerCoresSizeLabel(line: CommercialInquiryLineDto): string {
  const payload = line.configurationPayload as Record<string, unknown> | undefined;
  const cores = payloadText(payload, 'cores') || payloadText(payload, 'numberOfCores');
  const size =
    payloadText(payload, 'conductorSize') ||
    payloadText(payload, 'size') ||
    payloadText(payload, 'crossSection');
  if (cores && size) {
    const coresLabel = /c/i.test(cores) ? cores : `${cores}C`;
    return /mm/i.test(size) ? `${coresLabel} x ${size}` : `${coresLabel} x ${size} mm²`;
  }
  const desc = line.cableDescription || '';
  const match =
    desc.match(/(\d+\s*[Cc])\s*[x×]\s*(\d+(?:\.\d+)?)\s*(mm[²2])?/i) ||
    desc.match(/(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm/i);
  if (match) {
    const coresPart = /c/i.test(match[1]) ? match[1].replace(/\s+/g, '') : `${match[1]}C`;
    const unit = match[3] ? (match[3].toLowerCase().includes('mm') ? ' mm²' : '') : ' mm²';
    return `${coresPart} x ${match[2]}${unit}`;
  }
  return '—';
}

export function customerLineQuantityMeters(line: CommercialInquiryLineDto): number {
  const length = Number(line.requestedLengthMeters);
  if (Number.isFinite(length) && length > 0) return length;
  const cutting = Number(line.cuttingLengthMeters);
  const drums = Number(line.requestedQuantity);
  if (Number.isFinite(cutting) && cutting > 0 && Number.isFinite(drums) && drums > 0) {
    return cutting * drums;
  }
  return Number.isFinite(length) ? length : 0;
}

export function customerLineUnitLabel(line: CommercialInquiryLineDto): string {
  const uom = String(line.quantityUom || '').trim();
  if (!uom) return 'm';
  if (uom.toUpperCase() === 'M' || uom.toUpperCase() === 'METER' || uom.toUpperCase() === 'METRE') return 'm';
  return uom;
}

export const CUSTOMER_PRICE_BASIS_OPTIONS = ['LME'] as const;

export interface InquiryCompletenessResult {
  percentage: number;
  filledCount: number;
  totalCount: number;
  label: string;
}

export function calculateInquiryCompleteness(
  inquiry: Pick<CommercialInquiryDto, 'lines' | 'projectName' | 'commercialMetadata'> | null | undefined,
  headerForm?: {
    customerName?: string;
    projectName?: string;
    requiredQuotationDate?: string;
    destinationCountry?: string;
    destinationPort?: string;
    copperPriceRate?: number | string | null;
    aluminiumPriceRate?: number | string | null;
  } | null
): InquiryCompletenessResult {
  const totalCount = 6;
  let filledCount = 0;

  // 1. Customer information
  if (headerForm?.customerName?.trim() || inquiry?.commercialMetadata) filledCount++;

  // 2. Project Name
  if (headerForm?.projectName?.trim() || inquiry?.projectName?.trim()) filledCount++;

  // 3. Required Quotation Date
  if (headerForm?.requiredQuotationDate?.trim()) filledCount++;

  // 4. Delivery Destination (Country or Port)
  if (headerForm?.destinationCountry?.trim() || headerForm?.destinationPort?.trim()) filledCount++;

  // 5. Pricing / Currency configuration
  if (headerForm?.copperPriceRate != null || headerForm?.aluminiumPriceRate != null) filledCount++;

  // 6. Cable Lines
  if (Array.isArray(inquiry?.lines) && inquiry.lines.length > 0) filledCount++;

  const percentage = Math.round((filledCount / totalCount) * 100);
  return {
    percentage,
    filledCount,
    totalCount,
    label: `${filledCount} of ${totalCount} required`,
  };
}

/**
 * rc7: the hero gauge follows the four phases (Draft → Submitted → Approved → Order): 25% per finished phase,
 * 100% once the order exists. A phase counts as finished when the inquiry has moved past it.
 */
export function calculateInquiryPhaseProgress(steps: readonly { state: 'complete' | 'current' | 'upcoming' }[], ordered: boolean): InquiryCompletenessResult {
  const totalCount = steps.length || 4;
  const filledCount = ordered ? totalCount : steps.filter((s) => s.state === 'complete').length;
  const percentage = Math.round((filledCount / totalCount) * 100);
  return { percentage, filledCount, totalCount, label: `${filledCount} of ${totalCount} phases` };
}

export type LifecycleStepState = 'complete' | 'current' | 'upcoming';

export interface InquiryLifecycleStepItem {
  id: string;
  label: string;
  state: LifecycleStepState;
}

/** Quotation statuses that mean Sales approved and issued the offer to the customer. */
const OFFER_ISSUED_STATUSES = new Set(['SUBMITTED', 'ISSUED', 'ACCEPTED', 'WON', 'ORDERED', 'CONVERTED']);

export function resolveInquiryLifecycleSteps(
  inquiry: (Pick<CommercialInquiryDto, 'status' | 'commercialMetadata'> & { quotations?: CommercialInquiryDto['quotations'] }) | null | undefined
): InquiryLifecycleStepItem[] {
  const lifecycle = inquiry ? portalLifecycleFromInquiry(inquiry) : 'OPEN';
  const rawStatus = (inquiry?.status || '').toUpperCase();
  const isOrder =
    rawStatus === 'ORDER_CREATED' ||
    rawStatus === 'CONVERTED' ||
    rawStatus === 'WON' ||
    isInquiryOrdered(inquiry?.commercialMetadata);

  // 0 = Draft (editing and calculating), 1 = Submitted (the customer pressed "Approve & Send to Sales",
  // or the inquiry was submitted), 2 = Approved (the final offer was issued or accepted), 3 = Order.
  // Calculate alone keeps the version a Draft: the customer still edits and recalculates it.
  let activeIndex = 0;
  if (isOrder) {
    activeIndex = 3;
  } else if (
    lifecycle === 'ACCEPTED' ||
    rawStatus === 'APPROVED' ||
    rawStatus === 'ACCEPTED' ||
    rawStatus === 'CLOSED' ||
    // rc7: Sales approved and issued the offer (approval done at Sales).
    (inquiry?.quotations || []).some((q) => OFFER_ISSUED_STATUSES.has(String(q.status || '').toUpperCase()))
  ) {
    activeIndex = 2;
  } else if (inquiry && isInquirySentOrSubmitted(inquiry)) {
    activeIndex = 1;
  } else {
    activeIndex = 0;
  }

  const stepLabels = ['Draft', 'Submitted', 'Approved', 'Order'];
  return stepLabels.map((label, idx) => ({
    id: label.toLowerCase(),
    label,
    state: idx < activeIndex ? 'complete' : idx === activeIndex ? 'current' : 'upcoming',
  }));
}


/** The VIP journey shown above the customer inquiry workspace (design: 6 steps, Cables → Contract). */
/** Item 9.2: each step names its stage tint (src/domain/inquiryStage.ts); the optional container study has none. */
export const VIP_JOURNEY_STEPS = [
  { title: 'Cables', subtitle: 'Choose or build', tab: 'lines', stage: 'cables' },
  { title: 'Cutting & drums', subtitle: 'Lengths per drum', tab: 'cutting_drums', stage: 'drums' },
  { title: 'Container', subtitle: 'Optional loading study', tab: 'container_study', stage: null },
  { title: 'Calculate', subtitle: 'Prices from today’s metals', tab: 'costing', stage: 'calculate' },
  { title: 'Offer', subtitle: 'Review and approve', tab: 'quotation', stage: 'offer' },
  { title: 'Submit & contract', subtitle: 'Live order', tab: 'contract', stage: 'submit' },
] as const;

/**
 * Current VIP step (1-based; 7 = all done). Lines and a calculated total decide the early steps;
 * the inquiry lifecycle decides Offer and Contract.
 */
export function resolveVipJourneyStep(input: {
  lineCount: number;
  calculated: boolean;
  lifecycle: string;
  submittedToSales: boolean;
  ordered: boolean;
}): number {
  if (input.ordered) return 7;
  if (input.submittedToSales || input.lifecycle === 'ACCEPTED') return 6;
  if (input.lineCount === 0) return 1;
  if (!input.calculated) return 2;
  return 5;
}

export type CustomerInquiryPrimaryAction = 'offer_decision' | 'copy_to_new_version' | 'send_to_sales' | 'approve' | 'calculate';

/**
 * Item 10.2: the one primary action of the customer inquiry screen. A locked version's next step is
 * Copy to new version; after calculation it is Approve & Send to Sales (or Approve Quotation);
 * otherwise it is Calculate. Every other action sits on the ActionBar beside it as a secondary.
 * While an issued offer waits for the customer's decision, Accept Offer on the offer bar is the one
 * primary action, so the inquiry bar shows none ('offer_decision').
 */
export function customerInquiryPrimaryAction(input: {
  offerDecisionPending?: boolean;
  canCreateRevision?: boolean;
  canSendToSales?: boolean;
  canApprove?: boolean;
  costingLoading?: boolean;
}): CustomerInquiryPrimaryAction {
  if (input.offerDecisionPending) return 'offer_decision';
  if (input.canCreateRevision) return 'copy_to_new_version';
  if (input.canSendToSales && !input.costingLoading) return 'send_to_sales';
  if (input.canApprove) return 'approve';
  return 'calculate';
}
