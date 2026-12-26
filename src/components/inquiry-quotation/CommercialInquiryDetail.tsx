import { offerStatusLabel } from '../../domain/inquiryPortalLifecycle';
import { quotationFreightTotal } from '../../domain/costing/quotationFreight';
import { isSalesRepresentativeOnly } from '../../domain/lineCostingAccess';
import { buildInquiryVersionView } from './inquiryVersionPresentation';
import { InquiryVersionBanner } from './InquiryVersionBanner';
import { InquiryHeaderNav } from './InquiryHeaderNav';
import { InquiryVersionsPanel } from './InquiryVersionsPanel';
import { InquiryTabVersionStrip } from './InquiryTabVersionStrip';
import { QuotationVersionLabel, VersionLabel } from '../ui/VersionLabel';
import { MessageNotice } from '../ui/NoticeDialog';
import { Tabs } from '../ui/Tabs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calculator,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  GitBranch,
  History,
  Layers,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Ruler,
  Save,
  Scale,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import {
  buildHeaderFormFromInquiry,
  buildUpdatePayloadFromForm,
  canShowInquiryCalculate,
  canShowInquirySubmit,
  collectInquirySubmitMissingItems,
  InquiryHeaderFormState,
  InquirySubmitMissingItem,
  inquiryFinancialTotalReady,
  internationalMetalPriceNotice,
} from '../../services/inquiryHeaderFormService';
import { requiredMetalsForLines } from '../../domain/inquiryRequiredMetals';
import { validateCuttingLength } from '../../domain/drumPlanService';
import { canEditLineTechnicalAttachments } from '../../domain/inquiryLineAttachments';
import { SystemNotification } from '../../types';
import { useDrumMasterList } from '../common/DrumMasterSelect';
import { InquiryHeaderForm } from './InquiryHeaderForm';
import { InquiryFieldVisibilityPanel } from './InquiryFieldVisibilityPanel';
import { InquirySummaryBar } from './InquirySummaryBar';
import { WorkflowStatusIndicator } from './WorkflowStatusIndicator';
import { WorkflowStatusWorkspaceTab } from './WorkflowStatusWorkspaceTab';
import { InquiryColumnVisibilityModal } from './InquiryColumnVisibilityModal';
import { InquiryCuttingDrumSelectionModal } from './InquiryCuttingDrumSelectionModal';
import { LineToleranceCell } from './LineToleranceCell';
import { InquiryLineEditorModal } from './InquiryLineEditorModal';
import { InquiryV2TabBridge } from './InquiryV2TabBridge';
import { InquiryContainerStudyPanel } from './InquiryContainerStudyPanel';
import { CustomerContainerStudyStatus } from '../customer/CustomerContainerStudyStatus';
import {
  normalizeInquiryTab,
  resolveInquiryWorkspaceTabs,
  type InquiryWorkspaceTab,
} from './inquiryWorkspaceTabs';
import { isV2InquiryMetadata } from '../../domain/v2InquiryWorkflow';
import { canCalculateInquiry, canSubmitInquiry } from '../../domain/inquiryProcessCommands';
import {
  portalCanApprove,
  portalCanceledSubtitle,
  portalInquiryEditable,
  portalInquiryHeaderEditable,
  portalInquiryHeaderLocked,
  portalLifecycleFromInquiry,
} from '../../domain/inquiryPortalLifecycle';
import { formatVersionChangeLines, type VersionChangeItem } from '../../domain/inquiryVersionDiff';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import { fetchV2Quotation, v2QuotationPdfUrl, type V2QuotationDto } from '../../services/v2QuotationApiService';
import { CustomerQuotationView } from '../customer/CustomerQuotationView';
import {
  CustomerOfferDecision,
  CustomerOfferDecisionBar,
  customerOfferDecisionActions,
  customerOfferDecisionPendingFor,
} from '../customer/CustomerOfferDecisionBar';
import { DrumScheduleButton } from './DrumScheduleButton';
import { InquiryAutomaticProcessingPanel } from './InquiryAutomaticProcessingPanel';
import { StaffV2QuotationPanel } from './StaffV2QuotationPanel';
import { CommercialOfferDocumentsPanel } from './CommercialOfferDocumentsPanel';
import { TdsMultiDocumentPanel } from '../tds/TdsMultiDocumentPanel';
import { SalesOrderDocumentsPanel } from '../common/SalesOrderDocumentsPanel';
import { MissingDataPriceWarning } from '../common/MissingDataPriceWarning';
import { CreateSalesOrderButton } from './CreateSalesOrderButton';
import { useCreateSalesOrder } from './useCreateSalesOrder';
import { resolveBannerDocumentIdentity, pickVersionQuotation, type BannerQuotationRef } from '../../domain/bannerDocumentIdentity';
import { inquiryKpiBucketOf } from '../../domain/customerListKpi';
import { computeCableOrderLengthRange, parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { drumCountLabel, parseAutoOptimizeTotalLength } from '../../domain/inquiryAutoDrumSchedule';
import type { TechnicalOfficeRequestDto } from '../../api/cableConfiguratorApi';
import { sendToTechnicalOffice } from '../../api/cableConfiguratorApi';
import { fetchCustomerCableLineStatuses, transitionCustomCableRequestApi, type CustomerCableLineStatusDto } from '../../services/customCableRequestApiService';
import { QuotationRevisionDiffPanel } from '../custom-cable/QuotationRevisionDiffPanel';
import { formatInquiryDrumScheduleExpression } from '../../domain/inquiryDrumLineSummary';
import { AddInquiryLineInput } from '../../domain/commercialDomain';
import {
  addCommercialInquiryLine,
  calculateInquiryCost,
  calculateInquiryLineCost,
  approveCommercialInquiry,
  cancelCommercialInquiry,
  CommercialInquiryDto,
  sendCommercialInquiryToSales,
  CommercialInquiryLineDto,
  copyCommercialInquiry,
  createCommercialInquiryVersion,
  createPortalInquiryRevision,
  discardPortalInquiryRevision,
  deleteCommercialInquiryLine,
  duplicateCommercialInquiryLine,
  fetchCommercialInquiry,
  fetchCommercialInquiryBundle,
  fetchCommercialInquiryVersions,
  fetchInquiryActivity,
  fetchInquiryFieldDefinitions,
  fetchInquiryLineCosting,
  formatInquiryLineValue,
  formatInquiryStatus,
  generateQuotationFromInquiry,
  inquiryDisplayRef,
  inquirySummary,
  resolveInquiryLineCurrency,
  InquiryActivityEvent,
  InquiryLineCalculateOutcome,
  LineCostingResult,
  reorderCommercialInquiryLines,
  resolveInquiryLineTotalLengthMeters,
  executeInquirySubmitWithRecovery,
  submitCommercialInquiry,
  updateCommercialInquiry,
  updateCommercialInquiryLine,
  uploadInquiryAttachment,
  deleteInquiryAttachment,
  downloadInquiryAttachment,
  exportInquiryExcel,
} from '../../services/commercialInquiryApiService';
import {
  calculateVipInquiry,
  type VipCalculateGateDto,
  type VipCalculateResultDto,
} from '../../services/v2InquiryConfigurationApiService';
import { CableSearchSelectModal } from '../common/CableSearchSelectModal';
import { autoConfirmPersistedCommercialDrumSchedule } from '../../services/confirmInquiryDrumPlanFromSchedule';
import { InquiryLineAttachmentsCell } from './InquiryLineAttachmentsCell';
import { countInquiryWorkspaceDocuments } from '../../domain/inquiryDocuments';
import { VipContainerStudyPlanner } from './VipContainerStudyPlanner';
import { VipContractStep } from './VipContractStep';
import {
  customerOfferNumberLabel,
  customerOfferReference,
  internalOfferNumberLabel,
  issuedOfferNumber,
  offerFileStem,
  realQuotationNumber,
} from '../../domain/quotationDraftNumber';
import { InquiryLifecyclePanel } from './InquiryLifecyclePanel';
import { VipCommercialOfferDocumentViewer } from './VipCommercialOfferDocumentViewer';
import { ContainerType } from '../customer/vipCableCatalogData';
import {
  FulfillmentType,
} from '../../services/commercialFulfillmentApiService';
import {
  INQUIRY_HEADER_FIELDS,
  INQUIRY_LINE_COLUMNS,
  applyPlatformFieldOverrides,
  loadHeaderFieldPreference,
  columnEligibleForActor,
  isColumnSelected,
  loadLineColumnPreference,
  saveHeaderFieldPreference,
  saveLineColumnPreference,
  visibleFieldsForUser,
} from '../../services/inquiryFieldManifest';
import { formatCommercialPriceAmount } from '../../domain/commercialLinePricingDisplay';
import {
  inquiryCommercialFiguresPending,
  resolveInquiryCommercialTotals,
  inquiryFreightLabel,
  salesQuotationTotals,
  resolveSubmittedProductsTotal,
} from '../../domain/inquiryGrandTotal';
import { Badge, StatusBadge } from '../ui/Badge';
import { WoodenDrumIcon } from '../common/WoodenDrumIcon';
import { OrderJourneyBar } from '../ui/OrderJourneyBar';
import { isInquiryOrdered } from '../../domain/inquiryOrderState';
import { CANCEL_REASON_MIN_LENGTH, cancelReasonProblem, customerCancelRequestNotice, isCancelRequestPending } from '../../domain/inquiryCancelRequest';
import {
  CustomerInquiryDetailHero,
  CustomerInquiryFooterKpis,
  CustomerInquiryPrimaryActions,
} from '../customer/CustomerInquiryDetailChrome';
import {
  customerInquiryPresentationTabs,
  inquiryCuttingDrumsWorkspace,
  presentationTabFromWorkspace,
  shouldMountInquiryV2BridgeInCutting,
  shouldMountInquiryV2BridgeInPacking,
  workspaceTabForPresentation,
  resolveVipJourneyStep,
  VIP_JOURNEY_STEPS,
} from '../customer/customerInquiryDetailPresentation';
import { isSalesQuotationRecord, recordNoun } from '../../domain/salesQuotationNumber';
import { versionWhereNowLabel } from '../../domain/quotationFlow';
import { GenerateQuotationHeaderButton, showHeaderGenerateQuotation } from './GenerateQuotationHeaderButton';
import { salesSectionShownTabs, salesSectionTab, type SalesPageEmbed } from './salesPageEmbed';
import { SalesDetailsActions } from './SalesDetailsActions';
import { SALES_NO_LINES_YET, salesLineChangeRefusal } from '../../domain/salesLineAccess';
import { customerMaySendRequest, customerRequestMissing, isCustomerRequestFile, isOrdinaryQuotation } from '../../domain/customerRequest';

interface CommercialInquiryDetailProps {
  inquiryId: string;
  onBack: () => void;
  onInquiryChanged?: (inquiry: CommercialInquiryDto) => void;
  onAddNotification?: (notif: SystemNotification) => void;
  portalMode?: 'internal' | 'customer';
  /** rc7 deep link (?tab=workflow_status): open on this tab. */
  initialTab?: InquiryWorkspaceTab;
  /** Staff, Sales quotation only: the page around it has its own way back, so the header drops its back link. */
  hideBackLink?: boolean;
  /** Staff, Sales quotation only: the page around it shows the Workflow button (Where-now bar). */
  hideWorkflowButton?: boolean;
  /** Changing it reloads the record (the page around it changed it, for example a send from the Where-now bar). */
  reloadSignal?: number;
  /**
   * Staff, Sales quotation, on the one Sales quotation page: the page draws the header, the section tabs and the
   * next step; the detail shows only the section's part (no header bar, tab bar or second Copy button).
   */
  salesPage?: SalesPageEmbed;
}

type DetailTab = InquiryWorkspaceTab;

function techStatusBadgeClass(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'EXISTING_CABLE' || s.includes('VALID')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (s === 'CONFIGURATION_REQUIRED' || s.includes('TECHNIC')) {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (s.includes('INVALID')) {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function costingStatusBadgeClass(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'READY' || s === 'READY_FOR_COSTING' || s.includes('AVAILABLE') || s === 'CALCULATED') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (s.includes('WARNING')) {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (s === 'NOT_READY' || s.includes('PENDING') || s.includes('NOT AVAILABLE')) {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function formatTechStatus(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'EXISTING_CABLE') return 'Mapped';
  if (s === 'CONFIGURATION_REQUIRED') return 'Config Required';
  if (s.includes('VALID')) return 'Valid';
  if (s.includes('INVALID')) return 'Invalid';
  return status || '—';
}

function formatCostingStatus(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'READY' || s === 'READY_FOR_COSTING') return 'Ready';
  if (s === 'CALCULATED_WITH_WARNINGS' || s === 'CALCULATED WITH WARNINGS') return 'Calculated with warnings';
  if (s === 'NOT_READY') return 'Not Ready';
  if (s === 'NOT AVAILABLE') return 'Not available';
  return status || '—';
}

function positiveNumber(value: number | string | null | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseLineSpecs(line: CommercialInquiryLineDto): {
  voltage: string;
  conductor: string;
  conductorSize: string;
} {
  // Order: Cable Master (server) → configurator payload → parsed from the description.
  const payload = line.configurationPayload ?? {};
  const pick = (...values: unknown[]) => {
    for (const value of values) {
      const text = value === null || value === undefined ? '' : String(value).trim();
      if (text) return text;
    }
    return '';
  };
  const desc = line.cableDescription || '';
  const voltMatch = desc.match(/\d+(?:\.\d+)?\/\d+(?:\.\d+)?(?:\s*\(\d+(?:\.\d+)?\))?\s*k?v/i);
  const sizeMatch = desc.match(/(\d+(?:\.\d+)?)\s*mm[²2]/i) || desc.match(/\d+\s*x\s*(\d+(?:\.\d+)?)/i);
  let parsedConductor = '';
  if (/alumin|\bal\b/i.test(desc)) parsedConductor = 'Aluminium';
  else if (/copper|\bcu\b/i.test(desc)) parsedConductor = 'Copper';
  const size = pick(line.conductorSize, payload.conductorSize, sizeMatch ? sizeMatch[1] : '');
  return {
    voltage: pick(line.voltage, payload.voltage, voltMatch ? voltMatch[0] : '') || '—',
    conductor: pick(line.conductor, payload.conductor, parsedConductor) || '—',
    conductorSize: size ? (/mm/i.test(size) ? size : `${size} mm²`) : '—',
  };
}

export type InquiryDetailLoadPhase = 'full-loading' | 'full-error' | 'ready';

export function resolveInquiryDetailLoadPhase(input: {
  hasInquiry: boolean;
  initialLoading: boolean;
  loadError: string | null;
}): InquiryDetailLoadPhase {
  if (input.initialLoading || (!input.hasInquiry && !input.loadError)) return 'full-loading';
  if (!input.hasInquiry) return 'full-error';
  return 'ready';
}

export function shouldApplyInquiryLoad(requestSeq: number, latestSeq: number): boolean {
  return requestSeq === latestSeq;
}

export function resolveOpenLine<T extends { id: string }>(lines: T[] | undefined, lineId: string | null): T | null {
  if (!lineId || !lines) return null;
  return lines.find((line) => line.id === lineId) ?? null;
}

export function InquiryDetailLoadingPlaceholder() {
  return (
    <div data-testid="inquiry-full-loading" className="py-16 text-center text-slate-400">
      <RefreshCw className="h-6 w-6 animate-spin text-blue-600 mx-auto mb-2" />
      <p className="text-sm font-medium">Loading commercial inquiry…</p>
    </div>
  );
}

export function InquiryDetailRefreshStatus({ refreshing, refreshError }: { refreshing: boolean; refreshError: string | null }) {
  return (
    <>
      {refreshing ? (
        <p data-testid="inquiry-refreshing" className="text-xs font-semibold text-blue-700">
          Refreshing inquiry…
        </p>
      ) : null}
      {refreshError ? (
        <div role="alert" className="p-3 rounded-none border border-red-200 bg-red-50 text-red-800 text-xs">
          <span>{refreshError}</span>
        </div>
      ) : null}
    </>
  );
}

export async function executeDeleteSelectedLines(opts: {
  jwtToken: string | null | undefined;
  inquiryId: string | null | undefined;
  lineIds: string[];
  deleteLineApi: (token: string, inquiryId: string, lineId: string) => Promise<unknown>;
  reload: () => Promise<void>;
  clearSelection: () => void;
  notify: (msg: string) => void;
}): Promise<number> {
  if (!opts.jwtToken || !opts.inquiryId || opts.lineIds.length === 0) return 0;
  for (const id of opts.lineIds) {
    await opts.deleteLineApi(opts.jwtToken, opts.inquiryId, id);
  }
  await opts.reload();
  opts.clearSelection();
  opts.notify(opts.lineIds.length === 1 ? 'Line deleted.' : `${opts.lineIds.length} lines deleted.`);
  return opts.lineIds.length;
}

export function CableLinesToolbarLeft(props: {
  isEditable: boolean;
  isCustomer: boolean;
  canExport: boolean;
  hasSingleSelection: boolean;
  onAddLine: () => void;
  onExportExcel: () => void;
  onEditSelected: () => void;
  onDuplicateSelected: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className={`font-bold text-brand-800 ${props.isCustomer ? 'text-sm font-display flex items-center gap-1.5' : 'text-xs uppercase tracking-wider'}`}>
        {props.isCustomer && <ClipboardList className="h-4 w-4 text-brand-500" />}
        Cables & Requirements
      </h3>
      {props.isEditable && (
        <button
          type="button"
          data-tour="inquiry-add-cable"
          onClick={props.onAddLine}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-bold shadow-sm transition-colors ml-1 ${
            props.isCustomer ? 'bg-brand-500 hover:bg-brand-600 text-white' : 'rounded-none bg-blue-600 hover:bg-blue-700 text-white'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{props.isCustomer ? 'Add Cable Line' : 'Add Line'}</span>
        </button>
      )}
      {props.canExport ? (
        <button
          type="button"
          onClick={props.onExportExcel}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-slate-200 bg-white text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors"
        >
          <FileSpreadsheet className="h-3.5 w-3.5 text-slate-500" />
          <span>Export Excel</span>
        </button>
      ) : null}
      {props.hasSingleSelection && props.isEditable && (
        <>
          <button
            type="button"
            onClick={props.onEditSelected}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-slate-200 bg-white text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors"
          >
            <Pencil className="h-3.5 w-3.5 text-slate-500" />
            <span>Edit Line</span>
          </button>
          <button
            type="button"
            onClick={props.onDuplicateSelected}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-slate-200 bg-white text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors"
          >
            <Copy className="h-3.5 w-3.5 text-slate-500" />
            <span>Duplicate</span>
          </button>
          <button
            type="button"
            onClick={props.onMoveUp}
            className="p-1.5 rounded-none border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors"
            title="Move Up"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={props.onMoveDown}
            className="p-1.5 rounded-none border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors"
            title="Move Down"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </div>
  );
}

export function CableLinesSelectionBar(props: {
  selectedCount: number;
  hasSingleSelection: boolean;
  deleting: boolean;
  onEditSelected: () => void;
  onOpenCuttingDrums: () => void;
  onDuplicateSelected: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRequestTo: () => void;
  onDeleteSelected: () => void;
}) {
  return (
    <div className="flex items-center gap-2 p-2.5 bg-blue-50/70 border border-blue-200 rounded-none text-xs">
      <span className="font-bold text-blue-800 px-2">
        {props.selectedCount} selected
      </span>
      {props.hasSingleSelection && (
        <>
          <button
            type="button"
            onClick={props.onEditSelected}
            className="px-2.5 py-1.5 rounded-none bg-white border border-blue-200 font-bold text-blue-700 hover:bg-blue-50"
          >
            Edit Line
          </button>
          <button
            type="button"
            onClick={props.onOpenCuttingDrums}
            className="px-2.5 py-1.5 rounded-none bg-blue-600 font-bold text-white hover:bg-blue-700 flex items-center gap-1.5 shadow-2xs"
          >
            <Ruler className="h-3.5 w-3.5" />
            <span>Cutting & Drums</span>
          </button>
          <button
            type="button"
            onClick={props.onDuplicateSelected}
            className="px-2.5 py-1.5 rounded-none bg-white border border-blue-200 font-bold text-blue-700 hover:bg-blue-50"
          >
            Duplicate
          </button>
          <button
            type="button"
            onClick={props.onMoveUp}
            className="p-1.5 rounded-none bg-white border border-blue-200 text-blue-700 hover:bg-blue-50"
            title="Move Up"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={props.onMoveDown}
            className="p-1.5 rounded-none bg-white border border-blue-200 text-blue-700 hover:bg-blue-50"
            title="Move Down"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        </>
      )}
      <button
        type="button"
        onClick={props.onRequestTo}
        className="px-2.5 py-1.5 rounded-none bg-white border border-blue-200 font-bold text-blue-700 hover:bg-blue-50"
      >
        Request TO
      </button>
      <button
        type="button"
        disabled={props.deleting}
        onClick={props.onDeleteSelected}
        className="px-2.5 py-1.5 rounded-none bg-white border border-red-200 font-bold text-red-600 hover:bg-red-50 ml-auto disabled:opacity-60"
      >
        Delete Selected
      </button>
    </div>
  );
}

export function BulkDeleteLinesConfirmModal(props: {
  count: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 p-4">
      <div className="w-full max-w-md rounded-none border border-slate-200 bg-white p-5" role="dialog" aria-modal="true">
        <h2 className="text-sm font-bold text-slate-900">
          Delete {props.count} cable lines?
        </h2>
        <p className="mt-2 text-xs text-slate-600">
          Delete {props.count} cable lines? This cannot be undone.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={props.busy}
            onClick={props.onCancel}
            className="px-3 py-2 rounded-none text-xs font-bold border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={props.busy}
            onClick={props.onConfirm}
            className="px-3 py-2 rounded-none text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60"
          >
            {props.busy ? 'Deleting…' : `Delete ${props.count} lines`}
          </button>
        </div>
      </div>
    </div>
  );
}

export const CommercialInquiryDetail: React.FC<CommercialInquiryDetailProps> = ({
  inquiryId: routeInquiryId,
  onBack,
  onInquiryChanged,
  onAddNotification,
  portalMode = 'internal',
  initialTab,
  hideBackLink = false,
  hideWorkflowButton = false,
  reloadSignal = 0,
  salesPage,
}) => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  // Items 4 and 7: another version of the same inquiry opens in place; the route's id is the start.
  const [inquiryId, setInquiryId] = useState(routeInquiryId);
  useEffect(() => setInquiryId(routeInquiryId), [routeInquiryId]);
  const navigate = useNavigate();
  const location = useLocation();
  const requestedTab = (location.state as { tab?: DetailTab } | null)?.tab;
  const isCustomer = portalMode === 'customer';
  const drumMaster = useDrumMasterList(true);
  const canQuote = hasPermission('salesQuotations') && !isCustomer;
  /** Sales manages V2 Price/Approve/Issue; costing must not mount QuotationSectionV2 (GET 401). */
  const canManageV2Quotation = canQuote;
  const canApprovePricingStaff = !isCustomer && hasPermission('costingPricing');
  const canViewCosting =
    !isCustomer &&
    (hasPermission('costingPricing') ||
      hasPermission('salesQuotations') ||
      hasPermission('technicalOffice'));
  const canViewExtendedInternal = !isCustomer && hasPermission('salesQuotations');
  const canEditLineAttachments = canEditLineTechnicalAttachments({
    userType: currentUser?.userType,
    permissions: currentUser?.permissions,
  });

  const [inquiry, setInquiry] = useState<CommercialInquiryDto | null>(null);
  const [versions, setVersions] = useState<CommercialInquiryDto[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshGeneration, setRefreshGeneration] = useState(0);
  const loadSeq = useRef(0);
  const inquiryRef = useRef<CommercialInquiryDto | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailTab>(
    salesPage
      ? // The section's tab is set once the user's tab list is known (below); nothing opens before it.
        'overview'
      : initialTab || (requestedTab === 'quotation' || requestedTab === 'workflow_status' ? requestedTab : 'lines')
  );
  // On the Sales quotation page the page's section decides what shows; elsewhere the tab bar does.
  const salesSection = salesPage?.section;
  // On the page a section shows the detail's tabs this user's tab list allows (allowedTabIds, set below).
  const shows = (id: DetailTab) => (salesSection ? salesSectionShownTabs(salesSection, allowedTabIds).includes(id) : tab === id);
  // Another version opens through the page's address on the Sales quotation page, in place elsewhere.
  const openVersion = (id: string) => (salesPage ? salesPage.onOpenVersion(id) : setInquiryId(id));
  const [headerForm, setHeaderForm] = useState<InquiryHeaderFormState | null>(null);
  const [savingHeader, setSavingHeader] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const showFieldPanel = false;
  const [showLineColumns, setShowLineColumns] = useState(false);
  const [showColumnModal, setShowColumnModal] = useState(false);
  const [scheduleLineId, setScheduleLineId] = useState<string | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [confirmDeleteLinesOpen, setConfirmDeleteLinesOpen] = useState(false);
  const [deletingLines, setDeletingLines] = useState(false);
  const [revisionDialogOpen, setRevisionDialogOpen] = useState(false);
  const [revisionReason, setRevisionReason] = useState('');
  const [revisionBusy, setRevisionBusy] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [lineSearch, setLineSearch] = useState('');
  const prefUserId = currentUser?.id;
  const [headerPref, setHeaderPref] = useState(() => loadHeaderFieldPreference(prefUserId));
  const [linePref, setLinePref] = useState(() => loadLineColumnPreference(prefUserId));
  const [platformHeaderFields, setPlatformHeaderFields] = useState(INQUIRY_HEADER_FIELDS);
  const [platformLineFields, setPlatformLineFields] = useState(INQUIRY_LINE_COLUMNS);

  useEffect(() => {
    setHeaderPref(loadHeaderFieldPreference(prefUserId));
    setLinePref(loadLineColumnPreference(prefUserId));
  }, [prefUserId]);

  const [showCableModal, setShowCableModal] = useState(false);
  const [cableSearchTargetLineId, setCableSearchTargetLineId] = useState<string | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [lineEditForm, setLineEditForm] = useState({
    requestedQuantity: '1',
    requestedLengthMeters: '1000',
    cuttingLengthMeters: '',
    drumType: '',
    cableDescription: '',
  });
  const [costingLineId, setCostingLineId] = useState<string | null>(null);
  const [costingBreakdown, setCostingBreakdown] = useState<LineCostingResult | null>(null);
  const [costingLoading, setCostingLoading] = useState(false);
  /** Inline Total Length (m) edits per line, kept as text until committed. */
  const [lengthDrafts, setLengthDrafts] = useState<Record<string, string>>({});
  /** Customer-safe workflow status of custom cable lines, keyed by inquiry line id. */
  const [customLineStatuses, setCustomLineStatuses] = useState<Record<string, CustomerCableLineStatusDto>>({});
  const [approvingCableLineId, setApprovingCableLineId] = useState<string | null>(null);
  const [lineDrumFeedback, setLineDrumFeedback] = useState<Record<string, { kind: 'error' | 'warning'; message: string }>>({});
  const calculateLock = useRef(false);
  const [costingError, setCostingError] = useState<string | null>(null);
  const [activityEvents, setActivityEvents] = useState<InquiryActivityEvent[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showMissingModal, setShowMissingModal] = useState(false);
  const [submitMissingItems, setSubmitMissingItems] = useState<InquirySubmitMissingItem[]>([]);
  const [inquiryCalcResults, setInquiryCalcResults] = useState<InquiryLineCalculateOutcome[] | null>(null);
  const [vipCalcResult, setVipCalcResult] = useState<VipCalculateResultDto | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [compareVersionA, setCompareVersionA] = useState<string>('');
  const [compareVersionB, setCompareVersionB] = useState<string>('');
  const [cuttingError, setCuttingError] = useState<string | null>(null);
  const [v2Quotation, setV2Quotation] = useState<V2QuotationDto | null>(null);
  const [fulfillmentType, setFulfillmentType] = useState<FulfillmentType>('DIRECT_ORDER');
  /** True once a contract type is stored or picked in the bottom selector; drives the picker's preselection. */
  const [fulfillmentTypeChosen, setFulfillmentTypeChosen] = useState(false);
  const [deliveryFocusSignal, setDeliveryFocusSignal] = useState(0);
  const [shipmentMasters, setShipmentMasters] = useState<{
    destinationPorts: Array<{ code: string; name: string }>;
    incoterms: Array<{ code: string; name: string }>;
    combinations?: Array<{
      countryCode: string;
      countryLabel: string;
      incotermCode: string;
      destinationPortCode: string;
      destinationPortName: string;
      isDefault?: boolean;
    }>;
  }>({ destinationPorts: [], incoterms: [], combinations: [] });
  const [allMasterPorts, setAllMasterPorts] = useState<Array<{ code: string; name: string; countryCode: string }>>([]);
  const [containerStudyRefreshKey, setContainerStudyRefreshKey] = useState(0);
  const [headerExpandSignal, setHeaderExpandSignal] = useState(0);  const [autoSaveStatus, setAutoSaveStatus] = useState<'saved' | 'saving' | 'error' | null>('saved');
  const [lastAutoSavedTime, setLastAutoSavedTime] = useState<string | null>(null);
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastSavedFormJsonRef = useRef<string>('');
  const [preferredContainerType, setPreferredContainerType] = useState<ContainerType>('40HQ');
  const [preferredContainerCount, setPreferredContainerCount] = useState(1);
  /** True once the inquiry stores a container choice; until then Container Study selects the optimal one. */
  const [containerSelectionSaved, setContainerSelectionSaved] = useState(false);
  // Load the stored container choice when an inquiry opens (it was always reset to 40HQ before).
  useEffect(() => {
    const meta = (inquiry?.commercialMetadata || {}) as Record<string, unknown>;
    const storedType = typeof meta.preferredContainerType === 'string' ? meta.preferredContainerType : '';
    const storedCount = Number(meta.preferredContainerCount);
    if (['20STD', '40STD', '40HQ', '40OT'].includes(storedType)) {
      setPreferredContainerType(storedType as ContainerType);
      setContainerSelectionSaved(true);
    } else {
      setPreferredContainerType('40HQ');
      setContainerSelectionSaved(false);
    }
    setPreferredContainerCount(Number.isInteger(storedCount) && storedCount > 0 ? storedCount : 1);
    // Only when a different inquiry is opened; later saves update the state directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inquiry?.id]);
  // Item 8: Edit changes the current version in place, and only while it is Draft.
  const versionView = useMemo(
    () => buildInquiryVersionView({ inquiry, versions, isCustomer, actor: currentUser }),
    [inquiry, versions, isCustomer, currentUser]
  );
  const isEditable = Boolean(versionView?.canEditInPlace);
  // Owner decision (26 Dec): on an ordinary quotation the Technical Office works on the cables, Sales only reads them. The server refuses the same.
  const salesReadsLines = !isCustomer && Boolean(inquiry && salesLineChangeRefusal(currentUser, inquiry));
  const canEditLines = isEditable && !salesReadsLines;
  const editingLine = resolveOpenLine(inquiry?.lines, editingLineId);
  const scheduleLine = resolveOpenLine(inquiry?.lines, scheduleLineId);

  useEffect(() => {
    if (!inquiry) return;
    if (editingLineId && !editingLine) setEditingLineId(null);
    if (scheduleLineId && !scheduleLine) setScheduleLineId(null);
  }, [inquiry, editingLineId, editingLine, scheduleLineId, scheduleLine]);

  // rc8: messages open a centred notice card (successes close by themselves) instead of a corner toast.
  const notify = (msg: string) => {
    setToast(msg);
  };

  const onInquiryChangedRef = useRef(onInquiryChanged);
  useEffect(() => {
    onInquiryChangedRef.current = onInquiryChanged;
  }, [onInquiryChanged]);

  const load = useCallback(async () => {
    if (!jwtToken) {
      setLoadError('Sign in required.');
      setInitialLoading(false);
      setRefreshing(false);
      return;
    }
    const seq = ++loadSeq.current;
    const current = inquiryRef.current;
    const initial = current == null || current.id !== inquiryId;
    if (initial) {
      inquiryRef.current = null;
      setInquiry(null);
      setInitialLoading(true);
      setLoadError(null);
      setRefreshError(null);
    } else {
      setRefreshing(true);
      setRefreshError(null);
    }
    try {
      const [bundle, portsRes] = await Promise.all([
        fetchCommercialInquiryBundle(jwtToken, inquiryId),
        (async () => {
          type PortsPayload = { ports: Array<{ code: string; name: string; countryCode: string }> };
          const headers = { Authorization: `Bearer ${jwtToken}` };
          try {
            // Customers read their own port list (no 401 probe on the internal master).
            if (!isCustomer) {
              const internal = await fetch('/api/v2/destination-ports?active=true', { headers });
              if (internal.ok) return (await internal.json()) as PortsPayload;
            }
            const customer = await fetch('/api/customer/destination-ports', { headers });
            if (customer.ok) return (await customer.json()) as PortsPayload;
          } catch {
            /* fall through to empty list */
          }
          return { ports: [] } as PortsPayload;
        })(),
      ]);
      if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
      setAllMasterPorts(portsRes.ports || []);
      inquiryRef.current = bundle.inquiry;
      setInquiry(bundle.inquiry);
      setHeaderForm(buildHeaderFormFromInquiry(bundle.inquiry));
      if ((bundle.inquiry.lines || []).some((line) => line.technicalOfficeRequestId)) {
        try {
          const statuses = await fetchCustomerCableLineStatuses(jwtToken, inquiryId);
          if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
          setCustomLineStatuses(Object.fromEntries(statuses.map((s) => [s.lineId, s])));
        } catch {
          if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
          setCustomLineStatuses({});
        }
      } else {
        setCustomLineStatuses({});
      }
      setShipmentMasters(bundle.shipmentMasters);
      try {
        const defs = await fetchInquiryFieldDefinitions(jwtToken);
        if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
        setPlatformHeaderFields(applyPlatformFieldOverrides(INQUIRY_HEADER_FIELDS, defs.fields || []));
        setPlatformLineFields(applyPlatformFieldOverrides(INQUIRY_LINE_COLUMNS, defs.fields || []));
      } catch {
        if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
        setPlatformHeaderFields(INQUIRY_HEADER_FIELDS);
        setPlatformLineFields(INQUIRY_LINE_COLUMNS);
      }

      try {
        const versionRows = await fetchCommercialInquiryVersions(jwtToken, inquiryId);
        if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
        setVersions(versionRows);
      } catch {
        if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
        setVersions([bundle.inquiry]);
      }
      setLoadError(null);
      setRefreshError(null);
      setRefreshGeneration((n) => n + 1);
    } catch (err) {
      if (!shouldApplyInquiryLoad(seq, loadSeq.current)) return;
      const message = err instanceof Error ? err.message : 'Failed to load inquiry';
      const shown = inquiryRef.current;
      if (shown && shown.id === inquiryId) setRefreshError(message);
      else setLoadError(message);
    } finally {
      if (shouldApplyInquiryLoad(seq, loadSeq.current)) {
        setInitialLoading(false);
        setRefreshing(false);
      }
    }
  }, [jwtToken, inquiryId]);

  // Customer: an action's answer carries no request stage, so "Where your request is" reads it again.
  const loadCustomerStage = useCallback(
    async (id: string) => (jwtToken ? (await fetchCommercialInquiry(jwtToken, id)).customerStage : undefined),
    [jwtToken]
  );

  const notifyInquiryChanged = (next: CommercialInquiryDto) => {
    onInquiryChangedRef.current?.(next);
    window.dispatchEvent(new CustomEvent('portal-inquiry-changed'));
  };

  const salesOrder = useCreateSalesOrder({
    inquiry,
    jwtToken,
    isCustomer,
    onCreated: async (order) => {
      notify(`Sales Order ${order.salesOrderNumber} created.`);
      await load();
    },
  });

  // Block 2 (UX review): a quotation Sales made, on a staff screen. It follows the Technical Office path, so the
  // header reads its where-now line and the legacy inquiry Submit / status chip are not shown.
  // The Sales quotation page also opens an ordinary customer's own request, which follows the same path.
  const salesQuotationStaff = !isCustomer && Boolean(inquiry && (salesPage || isSalesQuotationRecord(inquiry.commercialMetadata)));
  // Only while the version is a draft or sent (not yet approved or issued): an older, cancelled, issued, approved
  // or ordered version keeps its own status chip.
  const salesQuotationBucket = inquiry
    ? inquiryKpiBucketOf({ status: inquiry.status, isCurrent: inquiry.isCurrent !== false, commercialMetadata: inquiry.commercialMetadata })
    : null;
  const salesWhereNow =
    salesQuotationStaff && inquiry && !v2Quotation?.issuedAt && (salesQuotationBucket === 'DRAFT' || salesQuotationBucket === 'SUBMITTED')
      ? versionWhereNowLabel(inquiry.commercialMetadata, inquiry.id)
      : null;

  const bannerQuotations: BannerQuotationRef[] = (inquiry?.quotations || []).map((q) => ({
    quotationNumber: q.quotationNumber || '',
    versionNo: q.versionNo,
    status: q.status || '',
  }));
  const bannerIdentity = inquiry
    ? resolveBannerDocumentIdentity({
        inquiryNumber: salesQuotationStaff ? inquiry.inquiryNumber : inquiryDisplayRef(inquiry),
        salesQuotation: salesQuotationStaff ? { customerReference: inquiry.customerReference } : null,
        versionNo: inquiry.versionNo || 1,
        lifecycle: inquiryKpiBucketOf({ status: inquiry.status, isCurrent: inquiry.isCurrent !== false, commercialMetadata: inquiry.commercialMetadata }),
        quotations: bannerQuotations,
        salesOrderNumber: salesOrder.existingNumber,
      })
    : null;

  useEffect(() => {
    inquiryRef.current = null;
    setInquiry(null);
    setInitialLoading(true);
    setScheduleLineId(null);
    setEditingLineId(null);
    setLoadError(null);
    setRefreshError(null);
    void load();
  }, [load]);

  // The page around it asked for a reload (staff Sales quotation page; never set on the customer portal).
  const reloadSignalSeen = useRef(reloadSignal);
  useEffect(() => {
    if (reloadSignal === reloadSignalSeen.current) return;
    reloadSignalSeen.current = reloadSignal;
    void load();
  }, [reloadSignal, load]);

  // Live refresh (item 8, internal staff only; the customer portal is unchanged): changes by others to this
  // quotation reload it, never while the header or a line is being edited or a dialog is open.
  useLiveRefresh([liveTopics.quotation(inquiryId)], () => void load(), {
    enabled: !isCustomer && Boolean(jwtToken),
    paused:
      isEditing ||
      savingHeader ||
      editingLineId !== null ||
      scheduleLineId !== null ||
      showCableModal ||
      showColumnModal ||
      confirmCancelOpen ||
      confirmDiscardOpen ||
      confirmDeleteLinesOpen ||
      deletingLines ||
      revisionDialogOpen ||
      revisionBusy ||
      showMissingModal ||
      showSubmitModal,
  });

  useEffect(() => {
    if (inquiry?.status === 'DRAFT' || inquiry?.status === 'UNDER_REVIEW') {
      setIsEditing(true);
    } else {
      setIsEditing(false);
    }
  }, [inquiry?.id, inquiry?.status]);

  useEffect(() => {
    const stored = inquiry?.commercialMetadata?.requestedFulfillmentType;
    setFulfillmentType(stored === 'SALES_AGREEMENT' ? 'SALES_AGREEMENT' : 'DIRECT_ORDER');
    setFulfillmentTypeChosen(stored === 'SALES_AGREEMENT' || stored === 'DIRECT_ORDER');
  }, [inquiry?.id]);

  useEffect(() => {
    if (!showMoreMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!moreMenuRef.current?.contains(event.target as Node)) setShowMoreMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showMoreMenu]);

  // VIP Auto-save effect: automatically persists header form changes without requiring manual 'Save Draft'
  useEffect(() => {
    if (!headerForm || !jwtToken || !inquiry || !isEditable) return;
    const currentJson = JSON.stringify(headerForm);
    if (!lastSavedFormJsonRef.current) {
      lastSavedFormJsonRef.current = currentJson;
      return;
    }
    if (lastSavedFormJsonRef.current === currentJson) return;

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    setAutoSaveStatus('saving');
    autoSaveTimerRef.current = setTimeout(async () => {
      try {
        const payload = buildUpdatePayloadFromForm(headerForm);
        payload.commercialMetadata = {
          ...(inquiry.commercialMetadata || {}),
          ...(payload.commercialMetadata || {}),
          // Only a real choice is stored; an unsaved default must not block the optimal auto-selection.
          ...(containerSelectionSaved ? { preferredContainerType } : {}),
        };
        const updated = await updateCommercialInquiry(jwtToken, inquiry.id, payload);
        lastSavedFormJsonRef.current = currentJson;
        setInquiry(updated);
        notifyInquiryChanged(updated);
        setAutoSaveStatus('saved');
        setLastAutoSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } catch {
        setAutoSaveStatus('error');
      }
    }, 800);

    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [headerForm, jwtToken, inquiry?.id, isEditable, preferredContainerType]);

  useEffect(() => {
    if ((shows('activity') || shows('audit')) && jwtToken && inquiry) {
      setActivityLoading(true);
      fetchInquiryActivity(jwtToken, inquiry.id)
        .then(setActivityEvents)
        .catch(() => setActivityEvents([]))
        .finally(() => setActivityLoading(false));
    }
  }, [tab, salesSection, jwtToken, inquiry?.id]);

  useEffect(() => {
    const lines = inquiry?.lines || [];
    if (lines.length && !costingLineId) {
      setCostingLineId(lines[0].id);
    }
  }, [inquiry?.lines, costingLineId]);

  const handleCustomerApprove = useCallback(
    async (lineId: string) => {
      const statusEntry = customLineStatuses[lineId];
      if (!statusEntry || !jwtToken) return;
      setApprovingCableLineId(lineId);
      try {
        await transitionCustomCableRequestApi(jwtToken, statusEntry.requestId, 'customer_approve');
        const statuses = await fetchCustomerCableLineStatuses(jwtToken, inquiryId);
        setCustomLineStatuses(Object.fromEntries(statuses.map((s) => [s.lineId, s])));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Approval failed.';
        window.alert(msg);
      } finally {
        setApprovingCableLineId(null);
      }
    },
    [customLineStatuses, jwtToken, inquiryId]
  );

  const visibleHeaderFields = useMemo(
    () => visibleFieldsForUser(platformHeaderFields, headerPref, isCustomer),
    [platformHeaderFields, headerPref, isCustomer]
  );
  const visibleLineColumns = useMemo(() => {
    const columns = visibleFieldsForUser(platformLineFields, linePref, isCustomer);
    if (!isCustomer) return columns;
    return columns.filter((column) => column.id !== 'cuttingLengthMeters');
  }, [platformLineFields, linePref, isCustomer]);

  const summary = useMemo(() => (inquiry ? inquirySummary(inquiry) : null), [inquiry]);
  const isV2Inquiry = useMemo(
    () => Boolean(inquiry && isV2InquiryMetadata(inquiry.commercialMetadata)),
    [inquiry?.commercialMetadata]
  );
  const cuttingDrumsWorkspace = useMemo(
    () => inquiryCuttingDrumsWorkspace({ isCustomer, tab, combineCuttingDrums: salesQuotationStaff }),
    [isCustomer, tab, salesQuotationStaff]
  );
  // A Sales representative (not a manager, administrator or Costing user) on a Sales quotation: no Costing
  // workbench or Audit Trail tab.
  // The same rule the server applies to the line costing endpoints (src/domain/lineCostingAccess.ts).
  const salesRepresentativeOnly = useMemo(
    () => isSalesRepresentativeOnly({ roles: currentUser?.roles, role: currentUser?.role, hasCostingPricing: hasPermission('costingPricing') }),
    [currentUser?.roles, currentUser?.role, hasPermission]
  );
  const v2CuttingDrumsBridgeTab = isV2Inquiry
    ? cuttingDrumsWorkspace.v2BridgeTabs[0] ?? null
    : null;

  /** Any VIP Fast Track inquiry, with or without V2 metadata. */
  const isVipInquiry = Boolean(inquiry && canCalculateInquiry(inquiry));
  // Item 6: a Sales quotation reads "Quotation" on this page; a customer's (Eland / VIP) inquiry keeps "Inquiry".
  const noun = recordNoun(inquiry?.commercialMetadata);
  const isVipV2Inquiry = Boolean(
    inquiry && canCalculateInquiry(inquiry) && isV2InquiryMetadata(inquiry.commercialMetadata)
  );
  const isStandardWorkflow = Boolean(
    !isVipV2Inquiry && inquiry?.commercialMetadata?.inquiryProcessCode !== 'VIP_FAST_TRACK'
  );

  const tabsList = useMemo(
    () =>
      resolveInquiryWorkspaceTabs({
        isCustomer,
        canViewCosting,
        canViewExtendedInternal,
        isStandardWorkflow,
        withContract: isCustomer && isVipV2Inquiry,
        withWorkflowStatus: true,
        salesQuotation: salesQuotationStaff ? { salesRepresentative: salesRepresentativeOnly } : null,
        counts: {
          lineCount: inquiry?.lines?.length || 0,
          documentCount: inquiry ? countInquiryWorkspaceDocuments(inquiry) : 0,
          quotationCount: inquiry?.quotations?.length || 0,
          technicalOfferCount:
            inquiry?.lines?.filter((l) => (l.attachments || []).some((a) => a.kind === 'TECHNICAL_OFFER')).length || 0,
          notesCount: inquiry?.notes || inquiry?.commercialMetadata?.salesComments ? 1 : 0,
          historyCount: versions.length,
          activityCount: activityEvents.length || undefined,
        },
      }),
    [isCustomer, isVipV2Inquiry, canViewCosting, canViewExtendedInternal, isStandardWorkflow, inquiry, versions.length, activityEvents.length, salesQuotationStaff, salesRepresentativeOnly]
  );

  const allowedTabIds = useMemo(() => tabsList.map((t) => t.id), [tabsList]);
  /** 3F question 8: an ordinary customer reads no freight figure on the container study page, in the header and the totals around it either. */
  const freightHiddenHere = inquiry?.freightHidden === true && shows('container_study');

  useEffect(() => {
    setTab((current) => normalizeInquiryTab(current, allowedTabIds));
  }, [allowedTabIds.join('|')]);

  // On the Sales quotation page the section's tab is the first one this user's tab list allows (never Costing for a
  // Sales representative), set again when the section or the tab list changes.
  useEffect(() => {
    if (salesSection) setTab(salesSectionTab(salesSection, allowedTabIds));
  }, [salesSection, allowedTabIds.join('|')]);

  // The line costing is loaded only on the Costing tab, and only for a user whose tab list allows it.
  const costingTabAllowed = allowedTabIds.includes('costing');
  useEffect(() => {
    if (isCustomer || !costingTabAllowed || tab !== 'costing' || !jwtToken || !inquiry || !costingLineId) return;
    fetchInquiryLineCosting(jwtToken, inquiry.id, costingLineId)
      .then((data) => setCostingBreakdown((data.breakdown as LineCostingResult) || null))
      .catch(() => setCostingBreakdown(null));
  }, [isCustomer, costingTabAllowed, tab, jwtToken, inquiry?.id, costingLineId]);

  // rc7: older inquiries may hold released cables without their TDS attached as technical offer ("Missing Offer").
  // Internal users backfill once per inquiry; the server never replaces a manual upload.
  const tdsBackfillRef = useRef<string | null>(null);
  useEffect(() => {
    if (!jwtToken || isCustomer || !inquiry?.id || tdsBackfillRef.current === inquiry.id) return;
    const missing = (inquiry.lines || []).some(
      (l) => Boolean(l.materialNumber) && !(l.attachments || []).some((a) => a.kind === 'TECHNICAL_OFFER')
    );
    if (!missing) return;
    tdsBackfillRef.current = inquiry.id;
    void fetch(`/api/custom-cable-requests/inquiry/${encodeURIComponent(inquiry.id)}/attach-tds`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' },
      body: '{}',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { attachedTds?: string[] } | null) => {
        if (data?.attachedTds?.length) void load();
      })
      .catch(() => undefined);
  }, [jwtToken, isCustomer, inquiry?.id, inquiry?.lines]);

  // A submitted VIP inquiry opens on Submit & contract (live order journey), once per inquiry.
  const contractLandingRef = useRef<string | null>(null);
  useEffect(() => {
    if (!inquiry?.id || contractLandingRef.current === inquiry.id) return;
    if (!allowedTabIds.includes('contract')) return;
    const submitted = inquiry.status === 'SUBMITTED' || inquiry.commercialMetadata?.submittedToSales === true;
    contractLandingRef.current = inquiry.id;
    if (submitted && requestedTab !== 'quotation') setTab('contract');
  }, [inquiry?.id, inquiry?.status, allowedTabIds.join('|')]);

  useEffect(() => {
    if (!jwtToken || !inquiry?.id || !isV2Inquiry) {
      setV2Quotation(null);
      return;
    }
    void fetchV2Quotation(jwtToken, inquiry.id)
      .then((result) => setV2Quotation(result.quotation))
      .catch(() => setV2Quotation(null));
  }, [jwtToken, inquiry?.id, isV2Inquiry, refreshGeneration]);

  const submitSummaryLines = useMemo(() => {
    if (!inquiry?.lines) return [];
    return inquiry.lines.map((line) => ({
      lineNumber: line.lineNumber,
      description: line.cableDescription,
      cost: line.materialCost != null ? Number(line.materialCost) : null,
      currency: inquiry.currency,
      calculated: Boolean(line.costingCalculated || line.costingCalculationId || line.materialCost != null),
      hasMaterial: Boolean(line.materialNumber),
    }));
  }, [inquiry]);

  const mappedLinesNeedingCalc = submitSummaryLines.filter((l) => l.hasMaterial && !l.calculated);

  const requiredMetals = useMemo(
    () =>
      requiredMetalsForLines(
        (inquiry?.lines || []).map((line) => ({
          conductor: line.conductor,
          cableDescription: line.cableDescription,
        }))
      ),
    [inquiry?.lines]
  );
  const marketPriceNotice = useMemo(
    () => (headerForm ? internationalMetalPriceNotice(headerForm, requiredMetals) : null),
    [headerForm, requiredMetals]
  );

  const submitMissingItemsFromForm = useMemo(() => {
    const meta = inquiry?.commercialMetadata || {};
    return collectInquirySubmitMissingItems({
      copperPriceRate: headerForm?.copperPriceRate || meta.copperPriceRate,
      aluminiumPriceRate: headerForm?.aluminiumPriceRate || meta.aluminiumPriceRate,
      deliveryDestination: headerForm?.deliveryDestination || meta.deliveryDestination,
      incoterms: headerForm?.incoterms || inquiry?.incoterms,
      lineCount: inquiry?.lines?.length || 0,
      mappedLinesNeedingCalc,
      linesMissingTechnicalOffer: [], // Decision 5: SIGNED — catalog & VIP cables bypass Technical Office blockage
      requiredMetals,
    });
  }, [headerForm, inquiry, mappedLinesNeedingCalc, requiredMetals]);

  const logisticsStatusLabel = useMemo(() => {
    const status =
      costingBreakdown?.incotermChargeStatus ||
      costingBreakdown?.extensionLayers?.logistics?.status ||
      null;
    return status || 'not calculated';
  }, [costingBreakdown]);


  // Item 7: Compare from the header puts the shown version beside the chosen one on the Versions tab.
  const compareWithShownVersion = (versionId: string) => {
    if (!inquiry) return;
    setCompareVersionA(inquiry.id);
    setCompareVersionB(versionId);
    setTab('history');
    document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const headerNav = inquiry ? (
    <InquiryHeaderNav
      versions={versions.length ? versions : [inquiry]}
      shownId={inquiry.id}
      allowedTabs={allowedTabIds}
      activeTab={tab}
      showOwner={!isCustomer}
      showTabLinks={!salesQuotationStaff}
      onOpenVersion={setInquiryId}
      onCompareVersion={compareWithShownVersion}
      onOpenTab={setTab}
    />
  ) : null;

  // 16 Dec decision: on staff pages an older version is read-only (the server refuses every change to it too).
  // The customer (VIP) portal keeps its own behaviour.
  const staffOlderVersion = !isCustomer && Boolean(versionView?.isSuperseded);
  // A Sales quotation goes to the Technical Office / Costing from the Where-now bar, not the legacy Submit.
  const canSubmit =
    !staffOlderVersion &&
    !salesQuotationStaff &&
    canShowInquirySubmit(inquiry?.status) &&
    (inquiry ? canSubmitInquiry(inquiry) : false);
  const canCalculate =
    !staffOlderVersion &&
    canShowInquiryCalculate(inquiry?.status, inquiry?.lines?.length || 0) &&
    (inquiry ? canCalculateInquiry(inquiry) : false);
  // isVipV2Inquiry is defined above for tabsList
  // Item 8: Copy to new version is the only way a version is created (staff and customer alike).
  const canCreateRevision = Boolean(versionView?.canCopyToNewVersion && !versionView.copyBlockedReason);

  // The Sales quotation page: its header's Copy to new version opens this detail's copy dialog, and the page hears
  // which version is loaded with the copy rules (one Copy button, today's rules and dialog).
  const copyRequest = salesPage?.copyRequest ?? 0;
  const copyRequestSeen = useRef(copyRequest);
  useEffect(() => {
    if (copyRequest === copyRequestSeen.current) return;
    copyRequestSeen.current = copyRequest;
    setRevisionDialogOpen(true);
  }, [copyRequest]);
  const onSalesRecordRef = useRef(salesPage?.onRecord);
  onSalesRecordRef.current = salesPage?.onRecord;
  const salesRecordOfferManaged = !isCustomer && isV2Inquiry && canManageV2Quotation;
  useEffect(() => {
    if (!inquiry || !versionView) return;
    onSalesRecordRef.current?.({
      inquiry,
      copyOffered: versionView.canCopyToNewVersion,
      copyBlockedReason: versionView.copyBlockedReason,
      offerManaged: salesRecordOfferManaged,
    });
  }, [inquiry, versionView, salesRecordOfferManaged]);
  const portalLifecycle = inquiry ? portalLifecycleFromInquiry(inquiry) : 'OPEN';
  const isDraftRevision = Boolean(
    inquiry &&
      (inquiry.versionNo || 1) > 1 &&
      inquiry.supersedesInquiryId &&
      (portalLifecycle === 'OPEN' || portalLifecycle === 'NOT_SUBMITTED') &&
      // A version already approved and sent to Sales is no longer a draft to throw away.
      (inquiry.commercialMetadata as Record<string, unknown> | null | undefined)?.submittedToSales !== true
  );
  const revisionMeta =
    inquiry?.commercialMetadata && typeof inquiry.commercialMetadata === 'object'
      ? (inquiry.commercialMetadata as Record<string, unknown>)
      : {};
  // A cancel request already waiting for Sales cannot be sent twice.
  const cancelRequestPending = Boolean(inquiry && isCancelRequestPending(inquiry.commercialMetadata));
  const canCancel = !staffOlderVersion && inquiry && inquiry.status !== 'CANCELLED' && inquiry.status !== 'CLOSED' && !cancelRequestPending;
  // Once the sales order exists a cancel is only a request that Sales confirms or declines.
  const cancelNeedsSales = Boolean(inquiry && isInquiryOrdered(inquiry.commercialMetadata));
  const cancelRequestNotice = inquiry && inquiry.status !== 'CANCELLED' ? customerCancelRequestNotice(inquiry.commercialMetadata) : null;
  const headerIsDirty = useMemo(() => {
    if (!inquiry || !headerForm) return false;
    return JSON.stringify(headerForm) !== JSON.stringify(buildHeaderFormFromInquiry(inquiry));
  }, [headerForm, inquiry]);

  const filteredLines = useMemo(() => {
    const lines = [...(inquiry?.lines || [])].sort((a, b) => a.lineNumber - b.lineNumber);
    const q = lineSearch.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((line) => {
      const specs = parseLineSpecs(line);
      return (
        line.cableDescription.toLowerCase().includes(q) ||
        (line.materialNumber || '').toLowerCase().includes(q) ||
        specs.voltage.toLowerCase().includes(q) ||
        specs.conductor.toLowerCase().includes(q) ||
        specs.conductorSize.toLowerCase().includes(q)
      );
    });
  }, [inquiry?.lines, lineSearch]);

  const selectedLineId = selectedLineIds.size === 1 ? [...selectedLineIds][0] : null;

  const getTargetLineForDrumSchedule = useCallback((): CommercialInquiryLineDto | null => {
    if (!inquiry?.lines || inquiry.lines.length === 0) return null;
    if (selectedLineId) {
      const found = inquiry.lines.find((l) => l.id === selectedLineId);
      if (found) return found;
    }
    return inquiry.lines[0];
  }, [inquiry?.lines, selectedLineId]);

  const openCuttingAndDrumsModal = useCallback(
    (targetLine?: CommercialInquiryLineDto | null) => {
      const line = targetLine || getTargetLineForDrumSchedule();
      if (line) {
        setScheduleLineId(line.id);
      }
    },
    [getTargetLineForDrumSchedule]
  );

  const saveHeader = async () => {
    if (!jwtToken || !inquiry || !headerForm) return false;
    setSavingHeader(true);
    try {
      const payload = buildUpdatePayloadFromForm(headerForm);
      payload.commercialMetadata = {
        ...(inquiry.commercialMetadata || {}),
        ...(payload.commercialMetadata || {}),
      };
      // An edit never creates a version: the server saves in place or refuses.
      const updated = await updateCommercialInquiry(jwtToken, inquiry.id, payload);
      setInquiry(updated);
      setHeaderForm(buildHeaderFormFromInquiry(updated));
      notify(`${noun} header saved.`);
      notifyInquiryChanged(updated);
      if (deliveryFocusSignal > 0) {
        setTab('container_study');
        setContainerStudyRefreshKey((n) => n + 1);
      }
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed');
      return false;
    } finally {
      setSavingHeader(false);
    }
  };

  const handleDiscardHeader = () => {
    if (!inquiry) return;
    setHeaderForm(buildHeaderFormFromInquiry(inquiry));
    notify('Changes discarded.');
  };

  const handleSubmit = async () => {
    if (!jwtToken || !inquiry) return;
    if (submitMissingItemsFromForm.length > 0) {
      setSubmitMissingItems(submitMissingItemsFromForm);
      setShowMissingModal(true);
      return;
    }
    if (isEditable) {
      const saved = await saveHeader();
      if (!saved) return;
    }
    setShowSubmitModal(true);
  };

  const confirmSubmit = async () => {
    if (!jwtToken || !inquiry) return;
    if (submitMissingItemsFromForm.length > 0) {
      setShowSubmitModal(false);
      setSubmitMissingItems(submitMissingItemsFromForm);
      setShowMissingModal(true);
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await executeInquirySubmitWithRecovery({
        submit: () => submitCommercialInquiry(jwtToken, inquiry.id),
        refreshInquiry: async () => {
          setShowSubmitModal(false);
          await load();
        },
        onWrongWorkflow: () => {
          notify('Workflow updated to VIP Fast Track — refreshed inquiry actions.');
        },
      });
      if (!outcome.submitted) return;
      const updated = outcome.inquiry;
      setInquiry(updated);
      setShowSubmitModal(false);
      notify(`${noun} submitted.`);
      notifyInquiryChanged(updated);
      onAddNotification?.({
        id: `notif-${Date.now()}`,
        title: `${noun} submitted`,
        message: `${inquiryDisplayRef(updated)} has been submitted and is awaiting review.`,
        timestamp: new Date().toLocaleString(),
        read: false,
        type: 'system',
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Submit failed');
    } finally {
      setSubmitting(false);
    }
  };


  // Staff copy dialog: Esc closes it (the customer dialog keeps its own behaviour).
  useEffect(() => {
    if (!revisionDialogOpen || isCustomer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !revisionBusy) setRevisionDialogOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [revisionDialogOpen, isCustomer, revisionBusy]);

  const handleCreateRevision = async () => {
    if (!jwtToken || !inquiry) return;
    const reason = revisionReason.trim();
    if (!reason && versionView?.copyNeedsReason) {
      notify('A revision reason is required.');
      return;
    }
    setRevisionBusy(true);
    try {
      // Copy to new version: the customer route keeps its reason rule; staff go through the same server path.
      const created = isCustomer
        ? await createPortalInquiryRevision(jwtToken, inquiry.id, reason)
        : await createCommercialInquiryVersion(jwtToken, inquiry.id, reason || undefined);
      setRevisionDialogOpen(false);
      setRevisionReason('');
      // The version number is the one the server gave the new version.
      const copied = salesQuotationStaff
        ? `V${created.versionNo} created. It is with you as a draft.`
        : `Copied V${versionView?.versionNo ?? inquiry.versionNo ?? 1} to new version V${created.versionNo}.`;
      if (salesPage) {
        // The Sales quotation page opens the new version as a new page, and shows the notice there.
        salesPage.onOpenVersion(created.id, copied);
        window.dispatchEvent(new CustomEvent('portal-inquiry-changed'));
        return;
      }
      notify(copied);
      notifyInquiryChanged(created);
      if (isCustomer) navigate(customerInquiryDetailPath(created.id));
      else {
        setInquiry(created);
        onInquiryChangedRef.current?.(created);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Revision failed');
    } finally {
      setRevisionBusy(false);
    }
  };

  const handleDiscardRevision = async () => {
    if (!jwtToken || !inquiry) return;
    setRevisionBusy(true);
    try {
      const restored = await discardPortalInquiryRevision(jwtToken, inquiry.id);
      notify(`Discarded revision. ${restored.inquiryNumber} is current again.`);
      notifyInquiryChanged(restored);
      if (isCustomer) navigate(customerInquiryDetailPath(restored.id));
      else setInquiry(restored);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Discard failed');
    } finally {
      setRevisionBusy(false);
    }
  };

  const handleCopyInquiry = async () => {
    if (!jwtToken || !inquiry) return;
    try {
      const copied = await copyCommercialInquiry(jwtToken, inquiry.id);
      notify(`Copied as ${copied.inquiryNumber}.`);
      notifyInquiryChanged(copied);
      if (isCustomer) navigate(customerInquiryDetailPath(copied.id));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Copy failed');
    }
  };

  const handleApproveInquiry = async (selected: FulfillmentType = fulfillmentType) => {
    if (!jwtToken || !inquiry) return;
    try {
      const updated = await approveCommercialInquiry(jwtToken, inquiry.id, selected);
      setInquiry(updated);
      setHeaderForm(buildHeaderFormFromInquiry(updated));
      setFulfillmentType(selected);
      notifyInquiryChanged(updated);
      if (isCustomer && isVipV2Inquiry) {
        await handleSubmitToSales(selected);
      } else {
        notify('Inquiry approved.');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Approve failed');
      throw err;
    }
  };

  const handleCancel = async (reason: string) => {
    if (!jwtToken || !inquiry) return;
    try {
      const result = await cancelCommercialInquiry(jwtToken, inquiry.id, reason);
      setInquiry(result.inquiry);
      setIsEditing(false);
      setCancelReason('');
      notify(result.cancelRequested ? 'Cancel requested. Sales will confirm or decline it.' : `${noun} cancelled.`);
      notifyInquiryChanged(result.inquiry);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Cancel failed');
    }
  };

  /** Step 6 (rc7): VIP customers approve and submit from the Submit & contract tab; others approve directly. */
  const openContractStep = () => {
    if (isCustomer && isVipV2Inquiry) {
      setTab('contract');
      window.setTimeout(() => {
        document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
      return;
    }
    void handleApproveInquiry(fulfillmentType).catch(() => undefined);
  };

  /** Submit & contract: store the PO / reference, then approve (VIP: approve also sends to Sales). */
  const submitContract = async (type: FulfillmentType, reference: string) => {
    if (!jwtToken || !inquiry) return;
    if (reference && reference !== (inquiry.customerReference || '')) {
      await updateCommercialInquiry(jwtToken, inquiry.id, { customerReference: reference });
    }
    setFulfillmentTypeChosen(true);
    if (canApproveInquiry) {
      await handleApproveInquiry(type);
    } else {
      await handleSubmitToSales(type);
    }
  };

  const openQuotationTab = () => {
    setTab('quotation');
    window.setTimeout(() => {
      document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleGenerateQuotation = async () => {
    if (!jwtToken || !inquiry) return;
    try {
      await generateQuotationFromInquiry(jwtToken, inquiry.id);
      notify('Quotation generated.');
      setTab('quotation');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Generate quotation failed');
    }
  };

  /**
   * Customer sends the calculated inquiry to Sales. The server submits it (all submit rules apply),
   * records the hand-off and notifies Sales by in-app bell and email — nothing is written from the browser.
   */
  const handleSubmitToSales = async (fulfillmentType: FulfillmentType) => {
    if (!jwtToken || !inquiry) return;
    try {
      const { inquiry: updated, alreadySent } = await sendCommercialInquiryToSales(jwtToken, inquiry.id, fulfillmentType);
      setInquiry(updated);
      notifyInquiryChanged(updated);
      const fulfillmentLabel = fulfillmentType === 'DIRECT_ORDER' ? 'Direct Sales Order' : 'Sales Agreement';
      notify(alreadySent ? 'This inquiry is already with Sales.' : isVipV2Inquiry ? `Submitted to Sales as ${fulfillmentLabel}` : 'Your request was sent to Sales.');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to submit request to Sales');
      throw err;
    }
  };

  const handleExportData = async () => {
    if (!jwtToken || !inquiry) return;
    try {
      await exportInquiryExcel(jwtToken, inquiry.id);
      notify(`${noun} exported.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const addLine = async () => {
    if (!jwtToken || !inquiry) return;
    setCableSearchTargetLineId(null);
    setShowCableModal(true);
  };

  const handleBulkTechnicalOfficeRequest = async () => {
    if (!jwtToken || !inquiry || selectedLineIds.size === 0) return;
    const lines = filteredLines.filter((l) => selectedLineIds.has(l.id));
    const requesterName = currentUser?.fullName || '';
    const requesterEmail = currentUser?.email || '';
    const company = inquiry.customerName || '';
    let sent = 0;
    for (const line of lines) {
      try {
        await sendToTechnicalOffice(
          inquiry.id,
          {
            selections: (line.configurationPayload as any) || { description: line.cableDescription, materialNumber: line.materialNumber },
            requesterName,
            requesterEmail,
            company,
            notes: `Line ${line.lineNumber}: ${line.cableDescription}`,
            quantity: typeof line.requestedQuantity === 'number' ? line.requestedQuantity : Number(line.requestedQuantity),
            requestAnyway: true,
          },
          jwtToken
        );
        sent++;
      } catch (err) {
        notify(`Line ${line.lineNumber}: ${err instanceof Error ? err.message : 'Request failed'}`);
      }
    }
    if (sent > 0) {
      notify(`${sent} line${sent > 1 ? 's' : ''} sent to Technical Office.`);
      await load();
    }
  };

  /** The configured cable was sent to the Technical Office: the server added it as a line of this inquiry. */
  const handleTechnicalOfficeRequestSent = async (request: TechnicalOfficeRequestDto) => {
    notify(`${request.requestNumber} sent to the Technical Office (line ${request.lineNumber}).`);
    await load();
  };

  const openCableSearchForLine = (lineId: string | null) => {
    setCableSearchTargetLineId(lineId);
    setShowCableModal(true);
  };

  const clearLineCable = async (lineId: string) => {
    if (!jwtToken || !inquiry) return;
    try {
      await updateCommercialInquiryLine(jwtToken, inquiry.id, lineId, {
        materialNumber: null,
        cableDescription: 'Cable line',
      });
      await load();
      setEditingLineId(null);
      notify('Selected cable cleared from this inquiry line. Cable Master was not deleted.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Clear cable failed');
    }
  };

  const addLineFromCable = async (payload: {
    cableCode?: string;
    description?: string;
    quantity?: number;
    uom?: string;
    cuttingLengthMeters?: number;
    drumType?: string;
    cableTolerancePercent?: number;
    drumSchedule?: import('../../domain/inquiryDrumSchedule').InquiryDrumSchedule;
    requestedLengthMeters?: number;
  }) => {
    if (!jwtToken || !inquiry) return;
    const input: AddInquiryLineInput = {
      materialNumber: payload.cableCode,
      cableDescription: payload.description || 'Cable line',
      requestedQuantity: payload.quantity || 1,
      requestedLengthMeters: payload.requestedLengthMeters,
      quantityUom: payload.uom || 'M',
      cuttingLengthMeters: payload.cuttingLengthMeters,
      drumType: payload.drumType,
      cableTolerancePercent: payload.cableTolerancePercent,
      drumSchedule: payload.drumSchedule,
    };
    try {
      if (cableSearchTargetLineId) {
        await updateCommercialInquiryLine(jwtToken, inquiry.id, cableSearchTargetLineId, {
          materialNumber: payload.cableCode || null,
          cableDescription: payload.description || 'Cable line',
          requestedQuantity: payload.quantity,
          requestedLengthMeters: payload.requestedLengthMeters,
          quantityUom: payload.uom,
          cuttingLengthMeters: payload.cuttingLengthMeters,
          drumType: payload.drumType,
          cableTolerancePercent: payload.cableTolerancePercent,
          drumSchedule: payload.drumSchedule,
        });
        if (payload.drumSchedule) {
          try {
            await autoConfirmPersistedCommercialDrumSchedule({
              token: jwtToken,
              inquiryId: inquiry.id,
              lineId: cableSearchTargetLineId,
              schedule: payload.drumSchedule,
            });
          } catch {
            /* persist succeeded; confirm stays NOT CONFIRMED until the plan is valid */
          }
        }
        await load();
        setShowCableModal(false);
        setCableSearchTargetLineId(null);
        notify('Cable replaced on this inquiry line.');
        return;
      }
      const previousIds = new Set((inquiry.lines || []).map((line) => line.id));
      const updated = await addCommercialInquiryLine(jwtToken, inquiry.id, input);
      const created = (updated.lines || []).find((line) => !previousIds.has(line.id));
      if (created && payload.drumSchedule) {
        try {
          await autoConfirmPersistedCommercialDrumSchedule({
            token: jwtToken,
            inquiryId: inquiry.id,
            lineId: created.id,
            schedule: payload.drumSchedule,
          });
        } catch {
          /* persist succeeded; confirm stays NOT CONFIRMED until the plan is valid */
        }
        await load();
      } else {
        setInquiry(updated);
      }
      setShowCableModal(false);
      setCableSearchTargetLineId(null);
      notify('Line added.');
    } catch (err) {
      notify(err instanceof Error ? err.message : cableSearchTargetLineId ? 'Replace cable failed' : 'Add line failed');
    }
  };

  /** rc8: several cables ticked in the Select cable window become new lines of this inquiry, in order. */
  const addLinesFromCables = async (items: Array<{ cableCode: string; itemDescription: string; uom?: string }>) => {
    if (!jwtToken || !inquiry) return;
    let added = 0;
    const failed: string[] = [];
    for (const item of items) {
      try {
        await addCommercialInquiryLine(jwtToken, inquiry.id, {
          materialNumber: item.cableCode,
          cableDescription: item.itemDescription || 'Cable line',
          requestedQuantity: 1,
          quantityUom: item.uom || 'M',
        });
        added += 1;
      } catch (err) {
        failed.push(`${item.cableCode}: ${err instanceof Error ? err.message : 'not added'}`);
      }
    }
    await load();
    setShowCableModal(false);
    setCableSearchTargetLineId(null);
    if (failed.length) notify(`Added ${added} of ${items.length} lines. Could not add ${failed.join('; ')}`);
    else notify(`${added} line${added === 1 ? '' : 's'} added. Enter the total length (and drums, if known) on each new line.`);
  };

  const openLineEditor = (line: CommercialInquiryLineDto) => {
    setEditingLineId(line.id);
    setCuttingError(null);
    setLineEditForm({
      requestedQuantity: String(line.requestedQuantity ?? 1),
      requestedLengthMeters: String(line.requestedLengthMeters ?? 1000),
      cuttingLengthMeters: line.cuttingLengthMeters != null ? String(line.cuttingLengthMeters) : '',
      drumType: line.drumType || '',
      cableDescription: line.cableDescription,
    });
  };

  const saveLineEdit = async () => {
    if (!jwtToken || !inquiry || !editingLine) return;
    const requestedQuantity = positiveNumber(lineEditForm.requestedQuantity) ?? 1;
    const cuttingM = positiveNumber(lineEditForm.cuttingLengthMeters);
    const lengthM = resolveInquiryLineTotalLengthMeters({
      requestedQuantity,
      requestedLengthMeters: lineEditForm.requestedLengthMeters || editingLine.requestedLengthMeters,
      cuttingLengthMeters: cuttingM,
    });
    if (lengthM <= 0) {
      setCuttingError('Total length must be greater than zero.');
      return;
    }
    const cuttingCheck = validateCuttingLength(lengthM, cuttingM);
    if (!cuttingCheck.valid) {
      setCuttingError(cuttingCheck.message || 'Invalid cutting length');
      return;
    }
    setCuttingError(null);
    try {
      // An edit never creates a version: the line is saved in place on this version.
      await updateCommercialInquiryLine(jwtToken, inquiry.id, editingLine.id, {
        cableDescription: lineEditForm.cableDescription,
        requestedQuantity,
        requestedLengthMeters: lengthM,
        cuttingLengthMeters: cuttingM,
        drumType: lineEditForm.drumType,
      });
      await load();
      setEditingLineId(null);
      notify('Line updated.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Line update failed');
    }
  };

  const runCalculateInquiry = async () => {
    if (!jwtToken || !inquiry || calculateLock.current) return;
    calculateLock.current = true;
    setCostingLoading(true);
    setCostingError(null);
    try {
      if (isEditable && headerIsDirty) {
        const saved = await saveHeader();
        if (!saved) return;
      }
      if (canCalculateInquiry(inquiry)) {
        const result = await calculateVipInquiry(jwtToken, inquiry.id, { recalculate: true });
        setVipCalcResult(result);
        const nextId = result.inquiryId || inquiry.id;
        const refreshed = await fetchCommercialInquiry(jwtToken, nextId);
        setInquiry(refreshed);
        setHeaderForm(buildHeaderFormFromInquiry(refreshed));
        notifyInquiryChanged(refreshed);
        // Calculate creates or reprices the quotation; reload it so documents show the real number and status.
        setRefreshGeneration((n) => n + 1);
        if (nextId !== inquiry.id && isCustomer) navigate(customerInquiryDetailPath(nextId));
        if (result.status === 'COMPLETED' && result.financialOffer && result.quotation) {
          notify(
            isCustomer
              ? 'Calculation complete — review your financial offer and approve when ready.'
              : result.quotation.created
                ? 'Draft quotation created. Its number is reserved when the customer sends it to Sales. Approval and issue remain governed.'
                : 'Automatic processing complete — quotation draft updated.'
          );
        } else {
          setCostingError(result.blockingReasons.join(' '));
          const metalPriceOnly =
            result.blockingReasons.length > 0 &&
            result.blockingReasons.every((reason) =>
              /copper price|aluminium price|aluminum price|published cash ask/i.test(reason)
            );
          notify(
            result.status === 'QUOTATION_BLOCKED'
              ? 'Financial offer was not created — quotation is not ready.'
              : metalPriceOnly
                ? 'Pricing is incomplete until the metal price is available.'
                : 'Automatic processing blocked — see processing status below.'
          );
        }
        return;
      }

      const { inquiry: updated, lines } = await calculateInquiryCost(jwtToken, inquiry.id);
      setInquiryCalcResults(lines);
      if (updated) {
        setInquiry(updated);
        notifyInquiryChanged(updated);
      }
      const selected = lines.find((row) => row.lineId === costingLineId);
      if (selected?.result) {
        setCostingBreakdown(selected.result);
      }
      const ready = lines.filter((row) => row.status === 'READY').length;
      const failed = lines.length - ready;
      notify(
        failed > 0
          ? `Calculated ${ready} of ${lines.length} line(s). See costing tab for per-line codes.`
          : `Calculated ${lines.length} line(s).`
      );
    } catch (err) {
      setCostingError(err instanceof Error ? err.message : 'Calculate failed');
      notify(err instanceof Error ? err.message : 'Calculate failed');
    } finally {
      calculateLock.current = false;
      setCostingLoading(false);
    }
  };

  const runCalculateCost = async (lineId: string) => {
    if (!jwtToken || !inquiry) return;
    setCostingLoading(true);
    setCostingError(null);
    try {
      const { result, inquiry: updated } = await calculateInquiryLineCost(jwtToken, inquiry.id, lineId);
      setCostingBreakdown(result);
      if (updated) {
        setInquiry(updated);
        notifyInquiryChanged(updated);
      }
      notify(result.status === 'READY' ? 'Cost calculated.' : 'Costing not ready.');
    } catch (err) {
      setCostingError(err instanceof Error ? err.message : 'Calculate failed');
      notify(err instanceof Error ? err.message : 'Calculate failed');
    } finally {
      setCostingLoading(false);
    }
  };

  const duplicateLine = async (lineId?: string) => {
    const id = lineId || selectedLineId;
    if (!jwtToken || !inquiry || !id) return;
    try {
      const updated = await duplicateCommercialInquiryLine(jwtToken, inquiry.id, id);
      setInquiry(updated);
      notify('Line duplicated.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Duplicate failed');
    }
  };

  const deleteSelectedLines = async (explicitIds?: string[]) => {
    const ids = explicitIds ?? Array.from(selectedLineIds);
    if (!jwtToken || !inquiry || ids.length === 0) return;
    setDeletingLines(true);
    try {
      await executeDeleteSelectedLines({
        jwtToken,
        inquiryId: inquiry.id,
        lineIds: ids,
        deleteLineApi: deleteCommercialInquiryLine,
        reload: load,
        clearSelection: () => setSelectedLineIds(new Set()),
        notify,
      });
    } catch (err) {
      await load();
      notify(err instanceof Error ? err.message : 'Delete line failed');
    } finally {
      setDeletingLines(false);
      setConfirmDeleteLinesOpen(false);
    }
  };

  const requestBulkDeleteLines = () => {
    if (selectedLineIds.size === 0) return;
    if (selectedLineIds.size > 1) {
      setConfirmDeleteLinesOpen(true);
      return;
    }
    void deleteSelectedLines();
  };

  const deleteLine = async (lineId?: string) => {
    const ids = lineId ? [lineId] : Array.from(selectedLineIds);
    if (!jwtToken || !inquiry || ids.length === 0) return;
    await deleteSelectedLines(ids);
  };

  const moveLine = async (direction: 'up' | 'down') => {
    if (!jwtToken || !inquiry || !selectedLineId) return;
    const lines = [...(inquiry.lines || [])].sort((a, b) => a.lineNumber - b.lineNumber);
    const index = lines.findIndex((l) => l.id === selectedLineId);
    if (index < 0) return;
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= lines.length) return;
    const swapped = [...lines];
    [swapped[index], swapped[target]] = [swapped[target], swapped[index]];
    try {
      const updated = await reorderCommercialInquiryLines(
        jwtToken,
        inquiry.id,
        swapped.map((l) => l.id)
      );
      setInquiry(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reorder failed');
    }
  };

  const toggleLineSelection = (lineId: string) => {
    setSelectedLineIds((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  };

  const toggleAllLines = () => {
    if (selectedLineIds.size === filteredLines.length) {
      setSelectedLineIds(new Set());
    } else {
      setSelectedLineIds(new Set(filteredLines.map((l) => l.id)));
    }
  };

  const clearLineLengthDraft = (lineId: string) =>
    setLengthDrafts((prev) => {
      if (!(lineId in prev)) return prev;
      const next = { ...prev };
      delete next[lineId];
      return next;
    });

  const setLineFeedback = (lineId: string, feedback: { kind: 'error' | 'warning'; message: string } | null) =>
    setLineDrumFeedback((prev) => {
      const next = { ...prev };
      if (feedback) next[lineId] = feedback;
      else delete next[lineId];
      return next;
    });

  /**
   * Saves an inline Total Length edit.
   * UX-1b: clear only AUTO plans so VIP Calculate can regenerate; never clear MANUAL plans.
   */
  const commitLineLength = async (line: CommercialInquiryLineDto) => {
    if (!jwtToken || !inquiry) return;
    const raw = lengthDrafts[line.id];
    if (raw === undefined) return;
    const value = parseAutoOptimizeTotalLength(raw);
    if (value == null) return; // keep the draft visible; the drum button stays disabled
    if (value === resolveInquiryLineTotalLengthMeters(line)) {
      clearLineLengthDraft(line.id);
      return;
    }
    try {
      const { parseInquiryDrumSchedule, inquiryDrumSchedulePlanSource } = await import(
        '../../domain/inquiryDrumSchedule'
      );
      const planSource = inquiryDrumSchedulePlanSource(parseInquiryDrumSchedule(line.drumSchedule));
      const clearAutoPlan = planSource === 'AUTO';
      await updateCommercialInquiryLine(jwtToken, inquiry.id, line.id, {
        requestedLengthMeters: value,
        ...(clearAutoPlan ? { drumSchedule: null } : {}),
      });
      setLineFeedback(line.id, null);
      clearLineLengthDraft(line.id);
      await load();
    } catch (err) {
      setLineFeedback(line.id, { kind: 'error', message: err instanceof Error ? err.message : 'Could not save the length.' });
    }
  };

  /** UX-1c: length only — VIP Calculate (UX-1b) creates AUTO drums; Cutting & Drums stays for MANUAL. */
  const lineTotalLengthCell = (line: CommercialInquiryLineDto) => {
    const savedLength = resolveInquiryLineTotalLengthMeters(line);
    if (!canEditLines) return savedLength.toLocaleString();
    const draft = lengthDrafts[line.id] ?? String(savedLength);
    const parsed = parseAutoOptimizeTotalLength(draft);
    const schedule = parseInquiryDrumSchedule(line.drumSchedule);
    const confirmedDrums =
      schedule?.lifecycleStatus === 'CONFIRMED' ? schedule.rows.reduce((acc, row) => acc + Number(row.noOfDrums), 0) : 0;
    const feedback = lineDrumFeedback[line.id];
    return (
      <div className="min-w-[8.5rem]">
        <input
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          aria-label={`Total length in metres for line ${line.lineNumber}`}
          data-tour="inquiry-line-length"
          value={draft}
          onChange={(e) => setLengthDrafts((prev) => ({ ...prev, [line.id]: e.target.value }))}
          onBlur={() => void commitLineLength(line)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          className={`w-24 rounded-none border px-2 py-1 text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${
            parsed == null ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'
          }`}
        />
        {confirmedDrums > 0 && !feedback && (
          <p className="mt-1 text-[10px] font-bold text-emerald-700">CONFIRMED · {drumCountLabel(confirmedDrums)}</p>
        )}
        {feedback && (
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-1 max-w-[14rem] text-[10px] font-semibold leading-snug ${
              feedback.kind === 'error' ? 'text-red-700' : 'text-amber-700'
            }`}
          >
            {feedback.message}
          </p>
        )}
      </div>
    );
  };

  const lineCell = (line: CommercialInquiryLineDto, fieldId: string) => {
    const specs = parseLineSpecs(line);
    switch (fieldId) {
      case 'lineNumber':
        return line.lineNumber;
      case 'materialNumber':
        return (
          <span data-tour="inquiry-lines-item-code" className="font-mono font-bold text-slate-800">
            {line.materialNumber || '—'}
          </span>
        );
      case 'cableDescription':
        return <span className="font-medium text-slate-900">{line.cableDescription}</span>;
      case 'voltage':
        return specs.voltage;
      case 'conductor':
        return specs.conductor;
      case 'conductorSize':
        return specs.conductorSize;
      case 'requestedQuantity':
        return Number(line.requestedQuantity);
      case 'requestedLengthMeters':
        return lineTotalLengthCell(line);
      case 'cuttingLengthMeters':
        return line.cuttingLengthMeters != null && Number.isFinite(Number(line.cuttingLengthMeters))
          ? Number(line.cuttingLengthMeters).toLocaleString()
          : '—';
      case 'cableTolerancePercent':
        return (
          <LineToleranceCell
            line={line}
            editable={canEditLines && Boolean(jwtToken && inquiry)}
            onCommit={async (plusPercent, minusPercent) => {
              if (!jwtToken || !inquiry) return;
              await updateCommercialInquiryLine(jwtToken, inquiry.id, line.id, {
                cableTolerancePercent: plusPercent,
                // The − tolerance has no column of its own; it rides on the line's configuration payload.
                configurationPayload: {
                  ...(line.configurationPayload || {}),
                  cableToleranceNegativePercent: minusPercent,
                } as unknown as NonNullable<Parameters<typeof updateCommercialInquiryLine>[3]['configurationPayload']>,
              });
              await load();
            }}
          />
        );
      case 'drumType':
        if (isCustomer) {
          const expr = formatInquiryDrumScheduleExpression(line);
          if (!expr || expr === '—') return '—';
          return (
            <span className="inline-flex items-center px-2 py-0.5 rounded-none text-[11.5px] font-medium bg-slate-100 text-slate-700 border border-slate-200/60">
              {expr}
            </span>
          );
        }
        return formatInquiryDrumScheduleExpression(line);
      case 'cableAuthorityStatus': {
        const cableStatus = customLineStatuses[line.id];
        if (cableStatus) {
          if (isCustomer && cableStatus.state === 'CUSTOMER_NOTIFIED') {
            // Customer-safe meaning: Available after Technical Office creates the cable; the API supplies the localized label.
            return (
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 text-[10px] font-bold border border-amber-200 bg-amber-50 text-amber-800">
                  {cableStatus.label}
                </span>
                <button
                  type="button"
                  disabled={approvingCableLineId === line.id}
                  onClick={() => void handleCustomerApprove(line.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-none text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors"
                >
                  {approvingCableLineId === line.id ? 'Approving…' : 'Approve Quotation'}
                </button>
              </div>
            );
          }
          return (
            <span className="px-2 py-0.5 text-[10px] font-bold border border-blue-200 bg-blue-50 text-blue-800">
              {cableStatus.label}
            </span>
          );
        }
        return (
          <span className={`px-2 py-0.5 text-[10px] font-bold border ${techStatusBadgeClass(line.cableAuthorityStatus || '')}`}>
            {formatTechStatus(line.cableAuthorityStatus || '')}
          </span>
        );
      }
      case 'costingReadinessStatus':
        return (
          <span className={`px-2 py-0.5 text-[10px] font-bold border ${costingStatusBadgeClass(line.costingReadinessStatus || '')}`}>
            {formatCostingStatus(line.costingReadinessStatus || '')}
          </span>
        );
      case 'value':
      case 'materialCost':
        return formatInquiryLineValue(line);
      case 'currency':
        return resolveInquiryLineCurrency(line, inquiry?.currency);
      case 'unitPrice':
      case 'totalValue': {
        const amount = fieldId === 'unitPrice' ? line.commercialUnitPrice : line.commercialLineTotal;
        return (
          <span>
            {formatCommercialPriceAmount(line.commercialPricingState, amount)}
            {line.commercialPricingState === 'RECALCULATION_REQUIRED' ? (
              <span className="block text-[10px] font-semibold text-amber-700">Recalculation Required</span>
            ) : null}
          </span>
        );
      }
      default:
        return '—';
    }
  };

  const loadPhase = resolveInquiryDetailLoadPhase({
    hasInquiry: Boolean(inquiry && inquiry.id === inquiryId),
    initialLoading,
    loadError,
  });

  if (loadPhase === 'full-loading') {
    return (
      <InquiryDetailLoadingPlaceholder />
    );
  }

  if (loadPhase === 'full-error') {
    return (
      <div className="p-6 space-y-4">
        <button onClick={onBack} className="text-xs font-bold text-blue-600 flex items-center gap-1.5 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Back to inquiries
        </button>
        <div className="p-4 rounded-none border border-red-200 bg-red-50 text-red-800 text-sm flex items-center gap-2">
          <AlertCircle className="h-5 w-5 shrink-0 text-red-600" />
          <span>{loadError || 'Inquiry not found'}</span>
        </div>
      </div>
    );
  }

  if (!inquiry) return null;

  const tabsListResolved = tabsList;
  const effectiveInquiryForOffer =
    !headerForm || v2Quotation?.issuedAt
      ? inquiry
      : {
          ...inquiry,
          customerName: headerForm.customerName || inquiry.customerName,
          contactPerson: headerForm.contactPerson || undefined,
          customerReference: headerForm.customerReference || undefined,
          salesAgent: headerForm.salesAgent || undefined,
          quotationOwner: headerForm.quotationOwner || undefined,
          incoterms: headerForm.incoterms || undefined,
          paymentTerms: headerForm.paymentTerms || undefined,
          deliveryTerms: headerForm.deliveryTerms || undefined,
          currency: headerForm.currency || inquiry.currency,
          commercialMetadata: {
            ...(inquiry.commercialMetadata || {}),
            deliveryDestination: headerForm.deliveryDestination || null,
            copperPriceRate:
              headerForm.copperPriceRate.trim() !== '' && Number.isFinite(Number(headerForm.copperPriceRate))
                ? Number(headerForm.copperPriceRate)
                : null,
            aluminiumPriceRate:
              headerForm.aluminiumPriceRate.trim() !== '' && Number.isFinite(Number(headerForm.aluminiumPriceRate))
                ? Number(headerForm.aluminiumPriceRate)
                : null,
          },
        };

  const commercialDestination =
    headerForm?.deliveryDestination ||
    (typeof inquiry.commercialMetadata?.deliveryDestination === 'string'
      ? inquiry.commercialMetadata.deliveryDestination
      : null);
  const commercialFiguresPending = inquiryCommercialFiguresPending({
    commercialValueState: inquiry.commercialValueState,
    commercialProductsTotal: inquiry.commercialProductsTotal,
    lines: inquiry.lines,
  });
  const submittedProductsTotal = commercialFiguresPending
    ? null
    : resolveSubmittedProductsTotal({
        commercialProductsTotal: inquiry.commercialProductsTotal,
        lines: inquiry.lines,
      });
  const estimatedTotals = resolveInquiryCommercialTotals({
    productsTotal: submittedProductsTotal,
    containerType: preferredContainerType,
    destination: commercialDestination,
    // Same container count as the Container Study plan, so both totals agree.
    containerCount: preferredContainerCount,
    // Freight already inside the cable prices (costed with the container study) is not estimated again.
    freightCoverage: inquiry.commercialFreightCoverage ?? null,
  });
  // A quotation Sales made charges what its offer says, also on the customer's page: never the estimate.
  const commercialTotals = salesPage || isOrdinaryQuotation(inquiry) ? salesQuotationTotals(estimatedTotals, inquiry.commercialMetadata, inquiry.currency) : estimatedTotals;
  const releasedSalesOrderId =
    typeof inquiry.commercialMetadata?.releasedSalesOrderId === 'string'
      ? inquiry.commercialMetadata.releasedSalesOrderId
      : null;
  const releasedAgreementId =
    typeof inquiry.commercialMetadata?.releasedAgreementId === 'string'
      ? inquiry.commercialMetadata.releasedAgreementId
      : null;
  // Item 10: while an issued offer waits for the customer's decision, the offer bar's Accept is the
  // screen's one primary action, so the inquiry bar and the quotation tab show none of their own.
  const customerOfferDecisionPending = customerOfferDecisionPendingFor({
    isCustomer,
    quotation: v2Quotation,
    inquiryStatus: inquiry.status,
    isCurrentVersion: inquiry.isCurrent !== false,
    grandTotal:
      !commercialFiguresPending && commercialTotals.grandTotal != null
        ? Number(commercialTotals.grandTotal)
        : v2Quotation?.sellingPrice != null
          ? Number(v2Quotation.sellingPrice)
          : null,
  });
  const formatCommercialMoney = (amount: number) =>
    `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${inquiry.currency || 'USD'}`;
  const hasCalculatedQuotation = Boolean(v2Quotation?.id || inquiry.quotations?.some((row) => row.id));
  const canApproveInquiry = portalCanApprove({
    status: inquiry.status,
    commercialMetadata: inquiry.commercialMetadata,
    hasQuotation: hasCalculatedQuotation,
    total: commercialTotals.grandTotal == null ? null : Number(commercialTotals.grandTotal),
    quotationIssued: Boolean(v2Quotation?.issuedAt),
  });
  // An ordinary customer sends the request itself: a file, or cable lines, with nothing to calculate first (customerRequest.ts).
  const sendsOwnRequest = isCustomer && customerMaySendRequest(inquiry);
  const ownRequestBlockedReason = headerIsDirty
    ? 'Save your changes first.'
    : customerRequestMissing({ lineCount: (inquiry.lines || []).length, requestFileCount: (inquiry.attachments || []).filter(isCustomerRequestFile).length });
  const canSendToSales =
    isCustomer &&
    isVipV2Inquiry &&
    portalLifecycle === 'NOT_SUBMITTED' &&
    hasCalculatedQuotation &&
    !commercialFiguresPending &&
    commercialTotals.grandTotal != null &&
    Number(commercialTotals.grandTotal) > 0 &&
    inquiry.commercialMetadata?.submittedToSales !== true;

  return (
    <div className="space-y-4">
      <MessageNotice message={toast} onClose={() => setToast(null)} testId="inquiry-notice" />
      <InquiryDetailRefreshStatus refreshing={refreshing} refreshError={refreshError} />
      {confirmDeleteLinesOpen && (
        <BulkDeleteLinesConfirmModal
          count={selectedLineIds.size}
          busy={deletingLines}
          onCancel={() => setConfirmDeleteLinesOpen(false)}
          onConfirm={() => void deleteSelectedLines()}
        />
      )}
      {confirmCancelOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 p-4">
          <div
            className="w-full max-w-md rounded-none border border-slate-200 bg-white p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inquiry-cancel-title"
            data-testid="inquiry-cancel-dialog"
          >
            <h2 id="inquiry-cancel-title" className="text-sm font-bold text-slate-900">
              {cancelNeedsSales ? 'Ask Sales to cancel this inquiry?' : 'Cancel this inquiry?'}
            </h2>
            <p className="mt-2 text-xs text-slate-600">
              {cancelNeedsSales
                ? 'The sales order for this inquiry already exists, so it is not cancelled yet. Sales receives your request with your reason and confirms or declines it. You will see their answer on this inquiry.'
                : 'The inquiry will be marked Canceled at once and cannot be reopened. If it was already sent to Sales, the Sales request is closed and Sales sees your reason.'}
            </p>
            <label htmlFor="inquiry-cancel-reason" className="mt-3 block text-xs font-semibold text-slate-800">
              Reason for cancelling (required)
            </label>
            <textarea
              id="inquiry-cancel-reason"
              data-testid="inquiry-cancel-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              maxLength={1000}
              className="mt-1 w-full rounded-none border border-slate-300 px-2 py-1.5 text-xs text-slate-900"
              placeholder="For example: the project was postponed by the end client."
            />
            <p className="mt-1 text-[11px] text-slate-500">At least {CANCEL_REASON_MIN_LENGTH} characters.</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="px-3 py-2 rounded-none text-xs font-bold border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                Keep inquiry
              </button>
              <button
                type="button"
                data-testid="inquiry-cancel-confirm"
                disabled={cancelReasonProblem(cancelReason) !== null}
                onClick={() => {
                  setConfirmCancelOpen(false);
                  void handleCancel(cancelReason);
                }}
                className="px-3 py-2 rounded-none text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cancelNeedsSales ? 'Send cancel request' : 'Cancel inquiry'}
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmDiscardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 p-4">
          <div className="w-full max-w-md rounded-none border border-slate-200 bg-white p-5" role="dialog" aria-modal="true">
            <h2 className="text-sm font-bold text-slate-900">
              Discard unsaved changes?
            </h2>
            <p className="mt-2 text-xs text-slate-600">
              The header will return to the last saved values.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscardOpen(false)}
                className="px-3 py-2 rounded-none text-xs font-bold border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  handleDiscardHeader();
                }}
                className="px-3 py-2 rounded-none text-xs font-bold text-white bg-brand-900 hover:bg-brand-900"
              >
                Discard changes
              </button>
            </div>
          </div>
        </div>
      )}

      {!isCustomer && v2Quotation && (
        <div className="eq-panel flex flex-wrap items-center gap-2 px-4 py-2.5" data-testid="internal-offer-documents">
          <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-[#003d7c]">
            Offer {internalOfferNumberLabel(v2Quotation)} · {offerStatusLabel(v2Quotation)}
          </span>
          <QuotationVersionLabel quotation={v2Quotation} inquiry={inquiry} />
          <DrumScheduleButton inquiryId={inquiry.id} fileStem={offerFileStem(v2Quotation, inquiry.inquiryNumber)} />
        </div>
      )}
      {isCustomer && inquiry && portalLifecycle === 'ACCEPTED' && (
        <div className="rounded-none border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          {typeof revisionMeta.supersededByVersion === 'number' || typeof revisionMeta.supersededByVersion === 'string'
            ? `Superseded by V${revisionMeta.supersededByVersion}.`
            : canCreateRevision
              ? 'Approved. Press Edit to change the cables or drums: that makes a new version, until the sales order is created.'
              : 'This inquiry is approved and locked.'}
        </div>
      )}
      {isCustomer && cancelRequestNotice && (
        <div
          role="status"
          data-testid="inquiry-cancel-request-notice"
          className={`rounded-none border px-4 py-3 text-sm ${
            cancelRequestNotice.tone === 'pending' ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-slate-300 bg-slate-50 text-slate-800'
          }`}
        >
          <p className="font-bold">{cancelRequestNotice.title}</p>
          <p className="mt-0.5">{cancelRequestNotice.body}</p>
        </div>
      )}
      {isCustomer && isDraftRevision && (
        <div className="rounded-none border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-950">
          {`Revision of V${Math.max(1, (inquiry?.versionNo || 2) - 1)}${revisionMeta.revisionReason ? ` · Reason: ${String(revisionMeta.revisionReason)}` : ''}`}
          {inquiry && portalInquiryHeaderLocked(inquiry) ? (
            <span className="mt-1 block text-[13px] text-slate-600" data-testid="inquiry-header-locked-note">
              The header terms stay as approved. Change the cable lines and drums, then Calculate and Approve &amp; Send to Sales again.
            </span>
          ) : null}
        </div>
      )}
      {revisionDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 p-4">
          <div
            className="w-full max-w-md rounded-none bg-white p-5"
            {...(isCustomer ? {} : { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'copy-version-title', 'data-testid': 'copy-version-dialog' })}
          >
            <h2 className="text-base font-bold text-slate-900" {...(isCustomer ? {} : { id: 'copy-version-title' })}>{isCustomer ? 'Edit makes a new version' : 'Copy to new version'}</h2>
            {isCustomer && (
              <div className="mt-2 border-l-2 border-[#0050a2] bg-[#f5f8fc] px-3 py-2 text-[13px] text-slate-700" data-testid="edit-new-version-explainer">
                <p>
                  {inquiry ? <VersionLabel version={inquiry} /> : null} was approved and sent to Sales, so your changes go into a new
                  version.
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  <li>Sales will see the current request as cancelled by you, with the reason you write below.</li>
                  <li>In the new version you can change the cable lines and drum cutting. The header terms stay as approved.</li>
                  <li>When you are done, press Calculate, then Approve &amp; Send to Sales again.</li>
                </ul>
              </div>
            )}
            <p className="mt-2 text-sm text-slate-600">
              {/* Item 10.3: the version reads from the shared VersionLabel. */}
              {inquiry ? <VersionLabel version={inquiry} /> : null} stays unchanged as history. The copy becomes the newest, current
              version.
              {versionView?.copyNeedsReason ? ' Describe why this new version is needed.' : ' A reason is optional.'}
            </p>
            {salesQuotationStaff && (
              <p className="mt-2 text-sm text-slate-600" data-testid="copy-version-where">
                The new version opens here as a draft with you. Send it to the Technical Office again when it is ready.
              </p>
            )}
            <textarea
              className="mt-3 w-full rounded-none border border-slate-200 p-3 text-sm"
              rows={3}
              value={revisionReason}
              onChange={(event) => setRevisionReason(event.target.value)}
              placeholder="Reason"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="rounded-none px-3 py-2 text-xs font-bold text-slate-600" onClick={() => setRevisionDialogOpen(false)}>
                Close
              </button>
              <button
                type="button"
                className="rounded-none bg-brand-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                disabled={revisionBusy || (Boolean(versionView?.copyNeedsReason) && !revisionReason.trim())}
                onClick={() => void handleCreateRevision()}
              >
                {isCustomer ? 'Make new version' : 'Copy to new version'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isCustomer && (
        <div className="space-y-3">
          <CustomerInquiryDetailHero
            inquiry={inquiry}
            headerForm={headerForm}
            loadCustomerStage={loadCustomerStage}
            totalContractValue={
              (portalLifecycle === 'NOT_SUBMITTED' || portalLifecycle === 'ACCEPTED') &&
              !commercialFiguresPending &&
              !freightHiddenHere &&
              commercialTotals.grandTotal != null
                ? {
                    amount: formatCommercialMoney(commercialTotals.grandTotal),
                    caption: `Products and freight${inquiry.incoterms ? ` (${String(inquiry.incoterms).trim().split(/\s+/)[0]})` : ''}, this version`,
                  }
                : undefined
            }
            actions={
              <div className="flex flex-col gap-2">
              {/* Always mounted, so a decision's success notice outlives the reload that ends the offer's wait. */}
              <CustomerOfferDecision inquiryId={inquiry.id} quotation={v2Quotation} onDecided={() => load()}>
                {(offer) => (
                  <CustomerInquiryPrimaryActions
                    offerDecisionPending={customerOfferDecisionPending}
                    offerActions={
                      customerOfferDecisionPending && v2Quotation
                        ? customerOfferDecisionActions(offer, {
                            inquiryId: inquiry.id,
                            quotationNumber: offerFileStem(v2Quotation, inquiry.inquiryNumber),
                          })
                        : []
                    }
                    offerError={offer.error}
                    canEdit={isEditable}
                    editHidden={Boolean(versionView?.isSuperseded) || versionView?.state === 'CANCELED'}
                    editBlockedReason={versionView?.copyBlockedReason || versionView?.lockedLine}
                    canSave={Boolean(isEditable && headerIsDirty)}
                    canCalculate={Boolean(inquiry && portalInquiryEditable(inquiry) && canCalculate)}
                    canApprove={canApproveInquiry}
                    canSendToSales={canSendToSales || sendsOwnRequest}
                    sendToSalesLabel={sendsOwnRequest ? 'Send to Sales' : undefined}
                    sendToSalesBlockedReason={sendsOwnRequest ? ownRequestBlockedReason : null}
                    canCancel={Boolean(canCancel)}
                    canCopy={Boolean(inquiry)}
                    canCreateRevision={canCreateRevision}
                    canDiscardRevision={isDraftRevision}
                    calculateLabel={portalLifecycle === 'NOT_SUBMITTED' ? 'Recalculate' : 'Calculate'}
                    savingHeader={savingHeader}
                    costingLoading={costingLoading}
                    hasLines={(inquiry.lines || []).length > 0}
                    onCreateRevision={() => setRevisionDialogOpen(true)}
                    onDiscardRevision={() => void handleDiscardRevision()}
                    onEdit={() => {
                      setHeaderExpandSignal((n) => n + 1);
                      document.getElementById('inquiry-header')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    onSave={() => void saveHeader()}
                    onCalculate={() => void runCalculateInquiry()}
                    onApprove={() => openContractStep()}
                    onSendToSales={() => (sendsOwnRequest ? void handleSubmitToSales('DIRECT_ORDER').catch(() => undefined) : openContractStep())}
                    onCancel={() => setConfirmCancelOpen(true)}
                    onCopy={() => void handleCopyInquiry()}
                  />
                )}
              </CustomerOfferDecision>
              {headerNav}
              </div>
            }
          />
        </div>
      )}

      {customerOfferDecisionPending && v2Quotation && (
        <CustomerOfferDecisionBar
          quotation={v2Quotation}
          grandTotalLabel={
            freightHiddenHere
              ? null
              : !commercialFiguresPending && commercialTotals.grandTotal != null
              ? formatCommercialMoney(commercialTotals.grandTotal)
              : v2Quotation.sellingPrice != null
                ? `${Number(v2Quotation.sellingPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${inquiry.currency || 'USD'}`
                : null
          }
        />
      )}

      {/* Top Workspace Header Bar (the Sales quotation page draws its own header) */}
      {!isCustomer && !salesPage && (
      <div className="eq-panel eq-panel-pad eq-panel-in space-y-3">
        {!(salesQuotationStaff && hideBackLink) && (
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{salesQuotationStaff ? 'Back to quotations' : 'Back to inquiries'}</span>
          </button>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-1">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-black text-brand-800 tracking-tight font-display">
                {bannerIdentity?.title}
              </h1>
              <VersionLabel version={inquiry} />
              {!commercialFiguresPending &&
                commercialTotals.grandTotal != null &&
                inquiryFinancialTotalReady(headerForm?.copperPriceRate, headerForm?.aluminiumPriceRate, requiredMetals) && (
                <div className="rounded-none border border-emerald-200 bg-emerald-50 px-3 py-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">Grand Total</p>
                  <p className="text-sm font-black tabular-nums text-emerald-900">
                    {formatCommercialMoney(commercialTotals.grandTotal)}
                  </p>
                </div>
              )}
              {salesOrder.canCreate && (
                <CreateSalesOrderButton
                  label={salesOrder.label}
                  busy={salesOrder.busy}
                  error={salesOrder.error}
                  disabledReason={salesOrder.blockedReason}
                  onClick={() => void salesOrder.create()}
                />
              )}
              {salesOrder.existingNumber && (
                <span className="rounded-none border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-emerald-800">
                  Sales Order {salesOrder.existingNumber}
                </span>
              )}
            </div>
            {bannerIdentity?.secondaryRef && (
              <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-600">{bannerIdentity.secondaryRef}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-500">
              {!salesQuotationStaff && (
                <>
                  <span className="font-mono">{inquiry.inquiryNumber}</span>
                  <span>•</span>
                </>
              )}
              {salesWhereNow ? (
                <span data-testid="sales-quotation-where-now">
                  <Badge tone="brand">{salesWhereNow}</Badge>
                </span>
              ) : (
                <span title={portalCanceledSubtitle(inquiry.commercialMetadata) ? `Canceled · ${portalCanceledSubtitle(inquiry.commercialMetadata)}` : undefined}>
                  <StatusBadge
                    status={inquiry.status}
                    label={formatInquiryStatus(inquiry.status, inquiry.commercialMetadata)}
                  />
                </span>
              )}
              {portalCanceledSubtitle(inquiry.commercialMetadata) && (
                <span className="text-[11px] text-slate-500">
                  Canceled · {portalCanceledSubtitle(inquiry.commercialMetadata)}
                </span>
              )}
              <span>•</span>
              <span className="font-semibold text-slate-700">{inquiry.customerName}</span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {isEditable && (
              <>
                <button
                  type="button"
                  onClick={() => void saveHeader()}
                  disabled={savingHeader}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none text-xs font-bold border border-blue-600 text-blue-700 bg-blue-50/50 hover:bg-blue-50 disabled:opacity-50 transition-colors"
                >
                  <Save className="h-3.5 w-3.5 text-blue-600" />
                  <span>{savingHeader ? 'Saving…' : 'Save'}</span>
                </button>
                {headerIsDirty && (
                  <button
                    type="button"
                    onClick={handleDiscardHeader}
                    disabled={savingHeader}
                    className="inline-flex items-center px-3.5 py-2 rounded-none text-xs font-bold border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 transition-colors"
                  >
                    Discard
                  </button>
                )}
              </>
            )}

            {isStandardWorkflow && !(salesQuotationStaff && hideWorkflowButton) && (
              <button
                type="button"
                onClick={() => {
                  setTab('workflow_status');
                  document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-bold border border-brand-200 text-brand-700 bg-brand-50/80 hover:bg-brand-100 transition-colors shadow-xs"
                title="Open Workflow Status Tab"
              >
                <GitBranch className="h-3.5 w-3.5 text-brand-600" />
                <span>Workflow</span>
              </button>
            )}

            {isEditable && canCalculate && (
              <button
                type="button"
                data-tour="inquiry-calculate"
                onClick={() => void runCalculateInquiry()}
                disabled={costingLoading || (inquiry.lines || []).length === 0}
                title={
                  (inquiry.lines || []).length === 0
                    ? 'Add cable lines before submitting'
                    : isVipV2Inquiry
                      ? isCustomer
                        ? 'Submit for automatic engineering, pricing, and quotation'
                        : 'Automatic engineering validation, costing, pricing, financial offer, and quotation draft'
                      : 'Calculate all cable lines'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none text-xs font-bold bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {costingLoading ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Calculator className="h-3.5 w-3.5" />
                )}
                <span>
                  {costingLoading
                    ? 'Processing…'
                    : isCustomer && isVipV2Inquiry
                      ? 'Submit for quotation'
                      : isVipV2Inquiry
                        ? 'Calculate'
                        : 'Calculate'}
                </span>
              </button>
            )}

            {(costingLoading && isVipV2Inquiry) || vipCalcResult ? (
              <div className="w-full mt-2">
                <InquiryAutomaticProcessingPanel
                  result={vipCalcResult}
                  loading={costingLoading && isVipV2Inquiry}
                  customerSafe={isCustomer}
                  marketNote={marketPriceNotice}
                  onViewQuotation={openQuotationTab}
                />
              </div>
            ) : null}

            {isCustomer && !costingLoading && vipCalcResult?.pricingWarning && (
              <div role="status" className="w-full mt-2 rounded-none border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Warning: {vipCalcResult.pricingWarning.message}
                  {vipCalcResult.pricingWarning.lineNumbers.length > 0
                    ? ` (line ${vipCalcResult.pricingWarning.lineNumbers.join(', ')})`
                    : ''}
                </div>
              </div>
            )}

            {!isCustomer && !costingLoading && vipCalcResult?.unpricedMaterials && vipCalcResult.unpricedMaterials.length > 0 && (
              <div className="w-full mt-2 rounded-none border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-bold mb-2">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Partial price. These raw materials have no configured price and were excluded from the total.
                </div>
                <ul className="space-y-1">
                  {vipCalcResult.unpricedMaterials.map((item) => (
                    <li key={`${item.lineNumber || 0}-${item.rawMaterialCode}`}>
                      <span className="font-semibold">{item.rawMaterialCode}</span>
                      {item.lineNumber ? ` (line ${item.lineNumber})` : ''}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!isCustomer && vipCalcResult && vipCalcResult.status === 'COMPLETED' && vipCalcResult.optionalWarnings.length > 0 && (
              <div className="w-full mt-2 rounded-none border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-bold mb-2">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Calculate complete — optional costs defaulted to zero
                </div>
                <ul className="space-y-1 mb-2">
                  {vipCalcResult.optionalComponents
                    .filter((c) => c.hasWarning)
                    .map((component) => (
                      <li key={component.code}>
                        <span className="font-semibold">{component.label}</span>:{' '}
                        {component.value === 0 ? '0 (not configured)' : component.value}
                        {component.warningMessage ? ` — ${component.warningMessage}` : ''}
                      </li>
                    ))}
                </ul>
                <p className="text-amber-800/90">
                  Zero values indicate costs that are not yet configured, not waived charges.
                </p>
              </div>
            )}

            {!isCustomer && vipCalcResult && vipCalcResult.status !== 'COMPLETED' && (
              <div className="w-full mt-2 rounded-none border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-bold mb-2">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Calculate blocked — readiness gates
                </div>
                <ul className="space-y-1">
                  {vipCalcResult.gates
                    .filter((g: VipCalculateGateDto) => g.status === 'BLOCK' || g.status === 'WARN')
                    .map((gate: VipCalculateGateDto, idx: number) => (
                      <li key={`${gate.gate}-${gate.lineNumber ?? 'h'}-${idx}`}>
                        <span className="font-semibold">{gate.gate}</span>
                        {gate.lineNumber != null ? ` (L${gate.lineNumber})` : ''}: {gate.message}
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {canSubmit && (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                title="Submit inquiry"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-none text-xs font-bold bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white shadow-sm transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Submit</span>
              </button>
            )}

            {!isCustomer && versionView?.canCopyToNewVersion && (
              <button
                type="button"
                onClick={() => setRevisionDialogOpen(true)}
                disabled={!canCreateRevision}
                title={versionView.copyBlockedReason || 'Copy this version to a new version'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none text-xs font-bold border border-brand-200 text-brand-700 bg-brand-50/50 hover:bg-brand-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Copy to new version</span>
              </button>
            )}

            {!isCustomer && headerNav}

            <GenerateQuotationHeaderButton
              canQuote={canQuote}
              isVipInquiry={isVipInquiry}
              isV2Inquiry={isV2Inquiry}
              olderVersion={staffOlderVersion}
              isSalesQuotation={isSalesQuotationRecord(inquiry.commercialMetadata)}
              offers={inquiry.quotations}
              onGenerate={() => void handleGenerateQuotation()}
            />

            {/* More Menu */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setShowMoreMenu((v) => !v)}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-none text-xs font-bold border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <MoreHorizontal className="h-4 w-4" />
                <span>More</span>
              </button>
              {showMoreMenu && (
                <div className="absolute right-0 mt-1.5 w-48 rounded-none border border-slate-200 bg-white shadow-xl z-30 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      void handleExportData();
                      setShowMoreMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left flex items-center gap-2 hover:bg-slate-50 text-slate-700 font-medium border-t border-slate-100 mt-1"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-400" />
                    <span>Export Data</span>
                  </button>
                  {canCancel && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setConfirmCancelOpen(true);
                      }}
                      className="w-full px-4 py-2.5 text-left flex items-center gap-2 hover:bg-red-50 text-red-600 font-medium border-t border-slate-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Cancel {noun}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Owner decision 24 Dec: a price worked out with missing data warns the VIP customer, after Calculate and from then
          on. The offer view (Quotation, Documents) says it itself, so it is not said twice there. */}
      {isCustomer && !(v2Quotation && (shows('quotation') || shows('documents'))) && (
        <MissingDataPriceWarning warnings={v2Quotation ? v2Quotation.priceWarnings : vipCalcResult?.priceWarnings} />
      )}

      {isCustomer && ((costingLoading && isVipV2Inquiry) || vipCalcResult) ? (
        <InquiryAutomaticProcessingPanel
          result={vipCalcResult}
          loading={costingLoading && isVipV2Inquiry}
          customerSafe={isCustomer}
          marketNote={marketPriceNotice}
          onViewQuotation={openQuotationTab}
        />
      ) : null}

      {/* Field Visibility Panel */}
      {showFieldPanel && (
        <InquiryFieldVisibilityPanel
          headerPref={headerPref}
          isCustomer={isCustomer}
          userId={prefUserId}
          onPrefChange={(pref) => setHeaderPref(pref)}
          onSaved={() => notify('Field visibility preferences saved.')}
        />
      )}

      {inquiry && (
        <InquiryVersionBanner
          inquiry={inquiry}
          view={versionView}
          onOpenVersion={openVersion}
          staff={
            isCustomer
              ? undefined
              : {
                  // On the Sales quotation page the header carries Copy to new version.
                  onCopy: versionView?.canCopyToNewVersion && !salesPage ? () => setRevisionDialogOpen(true) : undefined,
                  copyDisabledReason: versionView?.copyBlockedReason,
                }
          }
        />
      )}

      {Boolean(inquiry) && (
      <div className={isCustomer ? 'min-w-0 space-y-3' : 'contents'}>

      {salesSection === 'details' && (
        <SalesDetailsActions
          canSave={isEditable}
          saving={savingHeader}
          dirty={headerIsDirty}
          canCancel={Boolean(canCancel)}
          noun={noun}
          onSave={() => void saveHeader()}
          onDiscard={handleDiscardHeader}
          onExport={() => void handleExportData()}
          onCancel={() => setConfirmCancelOpen(true)}
        />
      )}

      {/* 4-Section Inquiry Header Form (on the Sales quotation page: its Details section) */}
      {headerForm && (!salesSection || salesSection === 'details') && (
        <InquiryHeaderForm
          form={headerForm}
          inquiry={inquiry}
          visibleFields={visibleHeaderFields}
          isEditable={isEditable}
          headerLocked={isCustomer && portalInquiryHeaderLocked(inquiry)}
          quotationIssued={Boolean(v2Quotation?.issuedAt)}
          isCustomer={isCustomer}
          statusText={salesWhereNow}
          expandSignal={deliveryFocusSignal + headerExpandSignal}
          destinationPorts={shipmentMasters.destinationPorts}
          allMasterPorts={allMasterPorts}
          incotermMasters={shipmentMasters.incoterms}
          deliveryCombinations={shipmentMasters.combinations || []}
          showReturnToContainerStudy={deliveryFocusSignal > 0}
          customerProfile={
            isCustomer
              ? {
                  customerCode: currentUser?.customerCode,
                  companyName: currentUser?.companyName || currentUser?.companyLegalName,
                  email: currentUser?.email,
                  phone: currentUser?.mobile || inquiry.customerContact?.phone,
                }
              : undefined
          }
          onReturnToContainerStudy={() => {
            void (async () => {
              if (isEditable) {
                const saved = await saveHeader();
                if (!saved) return;
              } else {
                setTab('container_study');
                setContainerStudyRefreshKey((n) => n + 1);
              }
              window.setTimeout(() => {
                document.getElementById('inquiry-container-study')?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              }, 80);
            })();
          }}
          onChange={(patch) => setHeaderForm((prev) => (prev ? { ...prev, ...patch } : prev))}
        />
      )}

      {!salesSection && (
        <WorkflowStatusIndicator inquiryId={inquiryId} refreshToken={refreshGeneration} className="mt-1" />
      )}


      {/* Workspace Tabs Navigation Bar */}
      {portalLifecycleFromInquiry(inquiry) === 'CANCELED' && (
        <CanceledVersionBanner inquiry={inquiry} />
      )}

      {(isCustomer || isVipV2Inquiry) && (() => {
        const status = String(inquiry.status || '').toUpperCase();
        const meta = (inquiry.commercialMetadata || {}) as Record<string, unknown>;
        const current = resolveVipJourneyStep({
          lineCount: (inquiry.lines || []).length,
          calculated: commercialTotals.grandTotal != null && Number(commercialTotals.grandTotal) > 0,
          lifecycle: portalLifecycleFromInquiry(inquiry),
          submittedToSales: meta.submittedToSales === true || status === 'SUBMITTED',
          ordered: ['ORDER_CREATED', 'CONVERTED', 'WON'].includes(status) || isInquiryOrdered(inquiry.commercialMetadata),
        });
        return (
          <OrderJourneyBar
            title={isCustomer ? 'Your inquiry' : 'Customer journey (same steps the customer sees)'}
            description="Six steps from cables to contract. Click a step to open it."
            steps={VIP_JOURNEY_STEPS.map((s) => ({ title: s.title, subtitle: s.subtitle }))}
            current={current}
            onStepClick={(index) => {
              const step = VIP_JOURNEY_STEPS[index];
              if (!step) return;
              const target = workspaceTabForPresentation(step.tab);
              // Internal users have no Submit & contract tab: the workflow status shows the same step.
              setTab(!isCustomer && target === 'contract' ? 'workflow_status' : !isCustomer && target === 'costing' && !allowedTabIds.includes('costing') ? 'quotation' : target);
              document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          />
        );
      })()}

      <div id="inquiry-workspace" className="eq-panel eq-panel-in overflow-hidden" hidden={Boolean(salesSection) && salesSectionShownTabs(salesSection!, allowedTabIds).length === 0}>
        {/* Item 9.4 / 10.7: the shared Tabs bar (sliding underline), the same for customer and staff. */}
        {!salesPage && (
        <Tabs
          className="px-4 scroll-smooth"
          label={`${noun} sections`}
          activeId={isCustomer ? presentationTabFromWorkspace(tab) : tab}
          onChange={(id) => {
            const nextTab = isCustomer
              ? workspaceTabForPresentation(id as Parameters<typeof workspaceTabForPresentation>[0])
              : (id as typeof tab);
            setTab(nextTab);
          }}
          items={(isCustomer
            ? customerInquiryPresentationTabs(tabsListResolved).filter((t) => !t.overflow)
            : tabsListResolved
          ).map((t) => ({
            id: t.id,
            label:
              t.count !== undefined ? (
                <span className="inline-flex items-center gap-1.5">
                  <span>{t.label}</span>
                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-600 tabular-nums">
                    {t.count}
                  </span>
                </span>
              ) : (
                t.label
              ),
          }))}
          trailing={
            isCustomer ? (
              <button
                type="button"
                onClick={() => setHeaderExpandSignal((n) => n + 1)}
                className="text-[12px] font-semibold text-brand-600 hover:text-brand-700 hover:underline py-3"
              >
                Expand All
              </button>
            ) : undefined
          }
        />

        )}

        {/* Item 4: every tab, document and offer states which version it belongs to (the Sales page's header does). */}
        {!salesPage && <InquiryTabVersionStrip inquiry={inquiry} tab={tab} readOnlyEarlier={Boolean(versionView?.isSuperseded)} />}

        {/* Tab 0: Overview */}
        {shows('overview') && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            <div data-tour="inquiry-header-cards" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="eq-panel eq-panel-pad">
                <p className="text-slate-500 text-[11px] font-semibold uppercase tracking-wider">{noun} Status</p>
                <div className="mt-1.5">
                  <StatusBadge status={inquiry.status} label={formatInquiryStatus(inquiry.status, inquiry.commercialMetadata)} />
                </div>
                {/* Item 10.3: the version reads from the one shared VersionLabel. */}
                <div className="mt-2">
                  <VersionLabel version={inquiry} />
                </div>
              </div>
              <div className="eq-panel eq-panel-pad">
                <p className="text-slate-500 text-[11px] font-semibold uppercase tracking-wider">Commercial Terms</p>
                <p className="font-bold text-sm text-slate-900 mt-1">{inquiry.incoterms || '—'}</p>
                <p className="text-slate-500 text-[11px] truncate mt-0.5">
                  {inquiry.commercialMetadata?.deliveryDestination ? String(inquiry.commercialMetadata.deliveryDestination) : 'Destination not set'}
                </p>
              </div>
              <div data-tour="inquiry-metal-prices" className="eq-panel eq-panel-pad">
                <p className="text-slate-500 text-[11px] font-semibold uppercase tracking-wider">Metal Pricing Baseline</p>
                <p className="font-bold text-sm text-slate-900 mt-1">
                  Cu: ${inquiry.commercialMetadata?.copperPriceRate ? Number(inquiry.commercialMetadata.copperPriceRate).toLocaleString() : '—'} / MT
                </p>
                <p className="text-slate-500 text-[11px]">
                  Al: ${inquiry.commercialMetadata?.aluminiumPriceRate ? Number(inquiry.commercialMetadata.aluminiumPriceRate).toLocaleString() : '—'} / MT
                </p>
              </div>
              <div className="eq-panel eq-panel-pad">
                <p className="text-slate-500 text-[11px] font-semibold uppercase tracking-wider">Requirements Summary</p>
                <p className="font-bold text-sm text-brand-800 mt-1">
                  {inquiry.lines?.length || 0} line(s) · {summary?.totalLength.toLocaleString() || 0} m
                </p>
                <p className="text-slate-500 text-[11px] font-mono">{summary?.totalQty || 0} drums scheduled</p>
              </div>
            </div>

            {/* Quick Navigation Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setTab('lines')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Cables ({inquiry.lines?.length || 0})</p>
                <p className="text-slate-500 text-[10px] mt-0.5">Manage line items</p>
              </button>
              <button
                type="button"
                onClick={() => setTab(allowedTabIds.includes('cutting') ? 'cutting' : 'drum_plan')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Cutting Schedule</p>
                <p className="text-slate-500 text-[10px] mt-0.5">Multi-drum lengths</p>
              </button>
              <button
                type="button"
                onClick={() => setTab('drum_plan')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Drums</p>
                <p className="text-slate-500 text-[10px] mt-0.5">Packing specs</p>
              </button>
              <button
                type="button"
                data-tour="inquiry-container-study"
                onClick={() => setTab('container_study')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Container Study</p>
                <p className="text-slate-500 text-[10px] mt-0.5">Physical drum packing</p>
              </button>
              <button
                type="button"
                onClick={() => setTab('technical_offer')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Technical Offer</p>
                <p className="text-slate-500 text-[10px] mt-0.5">Line datasheets</p>
              </button>
              <button
                type="button"
                onClick={() => setTab('documents')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Documents ({countInquiryWorkspaceDocuments(inquiry)})</p>
                <p className="text-slate-500 text-[10px] mt-0.5">Commercial files</p>
              </button>
              <button
                type="button"
                onClick={() => setTab('quotation')}
                className="p-3 rounded-none border border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 text-left transition-colors"
              >
                <p className="font-bold text-slate-800">Quotations ({inquiry.quotations?.length || 0})</p>
                <p className="text-slate-500 text-[10px] mt-0.5">View revisions</p>
              </button>
            </div>
          </div>
        )}

        {/* Tab: Workflow status & lifecycle (rc7: every inquiry; stage timings below for the standard workflow) */}
        {shows('workflow_status') && <InquiryLifecyclePanel inquiryId={inquiry.id} token={jwtToken} refreshKey={refreshGeneration} />}
        {shows('workflow_status') && isStandardWorkflow && (
          <WorkflowStatusWorkspaceTab
            inquiryId={inquiry.id}
            inquiryNumber={inquiry.inquiryNumber}
            isCustomer={isCustomer}
            jwtToken={jwtToken}
            refreshToken={refreshGeneration}
            onSelectTab={(selectedTab) => setTab(selectedTab as DetailTab)}
          />
        )}

        {/* Tab 1: Cables & Requirements */}
        {shows('lines') && (
          <div className="p-4 sm:p-5 space-y-4">
            {/* Cables Header & Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CableLinesToolbarLeft
                isEditable={canEditLines}
                isCustomer={isCustomer}
                canExport={Boolean(jwtToken && inquiry)}
                hasSingleSelection={Boolean(selectedLineId)}
                onAddLine={() => void addLine()}
                onExportExcel={() => {
                  if (!jwtToken || !inquiry) return;
                  void exportInquiryExcel(jwtToken, inquiry.id).catch((err) =>
                    notify(err instanceof Error ? err.message : 'Export failed')
                  );
                }}
                onEditSelected={() => {
                  const line = filteredLines.find((l) => l.id === selectedLineId);
                  if (line) openLineEditor(line);
                }}
                onDuplicateSelected={() => void duplicateLine()}
                onMoveUp={() => void moveLine('up')}
                onMoveDown={() => void moveLine('down')}
              />

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-60">
                  <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={lineSearch}
                    onChange={(e) => setLineSearch(e.target.value)}
                    placeholder="Search in lines…"
                    className="w-full pl-8 pr-3 py-1.5 rounded-none border border-slate-200 text-xs placeholder-slate-400 focus:outline-none focus:border-blue-500 bg-white"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowLineColumns((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border text-xs font-semibold transition-colors ${
                    showLineColumns
                      ? 'border-blue-500 text-blue-600 bg-blue-50'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                  title="Customize Columns"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Columns</span>
                </button>
              </div>
            </div>

            {/* Inline Column Visibility Checkbox Row */}
            {showLineColumns && (
              <div className="p-3 bg-slate-50/80 border border-slate-200 rounded-none space-y-2 text-xs animate-in fade-in">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700 flex items-center gap-1.5 text-[11px]">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
                    <span>Visible Columns ({visibleLineColumns.length} of {platformLineFields.filter((col) => columnEligibleForActor(col, isCustomer)).length})</span>
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setShowColumnModal(true)}
                      className="text-blue-600 font-semibold hover:underline"
                    >
                      Advanced
                    </button>
                    <span>•</span>
                    <button
                      type="button"
                      onClick={() => {
                        const defaultIds = platformLineFields.filter((f) => f.defaultVisible).map((f) => f.id);
                        const nextPref = { visibleFieldIds: defaultIds };
                        setLinePref(nextPref);
                        saveLineColumnPreference(nextPref, prefUserId);
                        notify('Reset columns to default.');
                      }}
                      className="text-slate-500 hover:text-slate-800"
                    >
                      Reset Default
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 pt-1">
                  {platformLineFields
                    .filter((col) => columnEligibleForActor(col, isCustomer))
                    .map((col) => {
                      const isLocked = col.required || col.id === 'lineNumber';
                      const isChecked = isColumnSelected(col, linePref);
                      return (
                        <label key={col.id} className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isLocked}
                            onChange={() => {
                              if (isLocked) return;
                              const visibleFieldIds = isChecked
                                ? linePref.visibleFieldIds.filter((id) => id !== col.id)
                                : [...linePref.visibleFieldIds, col.id];
                              const nextPref = { visibleFieldIds };
                              setLinePref(nextPref);
                              saveLineColumnPreference(nextPref, prefUserId);
                            }}
                            className="rounded-none border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50 h-3.5 w-3.5"
                          />
                          <span className={`text-[11px] ${isChecked ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>
                            {col.label}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Line Selection Action Toolbar */}
            {selectedLineIds.size > 0 && canEditLines && (
              <CableLinesSelectionBar
                selectedCount={selectedLineIds.size}
                hasSingleSelection={Boolean(selectedLineId)}
                deleting={deletingLines}
                onEditSelected={() => {
                  const line = filteredLines.find((l) => l.id === selectedLineId);
                  if (line) openLineEditor(line);
                }}
                onOpenCuttingDrums={() => {
                  const line = filteredLines.find((l) => l.id === selectedLineId);
                  if (line) setScheduleLineId(line.id);
                }}
                onDuplicateSelected={() => void duplicateLine()}
                onMoveUp={() => void moveLine('up')}
                onMoveDown={() => void moveLine('down')}
                onRequestTo={() => void handleBulkTechnicalOfficeRequest()}
                onDeleteSelected={requestBulkDeleteLines}
              />
            )}

            {/* Cable Lines Table */}
            {/* Item 9.5: the cable lines use the shared calm table (.eq-table), no styling of their own. */}
            <div className="eq-panel overflow-hidden">
              <div className="overflow-x-auto">
                <table className="eq-table min-w-[900px]">
                  <thead>
                    <tr>
                      <th scope="col" className="w-10 text-center">
                        <input
                          type="checkbox"
                          checked={filteredLines.length > 0 && selectedLineIds.size === filteredLines.length}
                          onChange={toggleAllLines}
                          className="rounded-none border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                      </th>
                      {visibleLineColumns
                        .filter((col) => col.id !== 'attachments')
                        .map((col) => (
                          <th key={col.id} scope="col" className={col.dataType === 'number' ? 'eq-num' : undefined}>
                            {col.label}
                          </th>
                        ))}
                      {visibleLineColumns.some((col) => col.id === 'attachments') && (
                        <th scope="col" className="text-center w-36">TDS / Technical Offer</th>
                      )}
                      <th scope="col" className="eq-num w-20">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLines.length === 0 ? (
                      <tr>
                        <td colSpan={visibleLineColumns.length + 3} className="py-14 text-center">
                          <div className="flex flex-col items-center justify-center space-y-3">
                            <div className="w-14 h-14 rounded-none bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shadow-sm">
                              <WoodenDrumIcon className="h-7 w-7" />
                            </div>
                            <div>
                              <p className="font-bold text-slate-800 text-sm">No cables added yet</p>
                              <p className="text-slate-400 text-xs mt-0.5">
                                {salesReadsLines ? SALES_NO_LINES_YET : sendsOwnRequest ? 'Add your first cable, or attach a file with what you need' : 'Add your first cable to get started'}
                              </p>
                            </div>
                            {canEditLines && (
                              <button
                                type="button"
                                onClick={() => void addLine()}
                                className="px-4 py-2 rounded-none bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition-colors"
                              >
                                Add Cable
                              </button>
                            )}
                            {sendsOwnRequest && (
                              <button type="button" className="eq-btn2" data-testid="customer-attach-request" onClick={() => setTab('documents')}>
                                Attach a file
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredLines.map((line) => (
                        <tr
                          key={line.id}
                          className={`${
                            isCustomer ? 'hover:bg-brand-50/40' : 'hover:bg-blue-50/40'
                          } ${
                            selectedLineIds.has(line.id)
                              ? isCustomer
                                ? 'bg-brand-50/50'
                                : 'bg-blue-50/60'
                              : ''
                          }`}
                        >
                          <td className="text-center">
                            <input
                              type="checkbox"
                              checked={selectedLineIds.has(line.id)}
                              onChange={() => toggleLineSelection(line.id)}
                              className="rounded-none border-slate-300 text-blue-600 focus:ring-blue-500"
                            />
                          </td>
                          {visibleLineColumns
                            .filter((col) => col.id !== 'attachments')
                            .map((col) => (
                              <td
                                key={col.id}
                                className={
                                  col.id === 'cableDescription'
                                    ? 'min-w-[200px] max-w-[300px] whitespace-normal break-words'
                                    : `whitespace-nowrap ${col.dataType === 'number' ? 'eq-num' : ''}`
                                }
                              >
                                {lineCell(line, col.id)}
                              </td>
                            ))}
                          {visibleLineColumns.some((col) => col.id === 'attachments') && (
                            <td className="text-center">
                              <InquiryLineAttachmentsCell
                                inquiryId={inquiry.id}
                                line={line}
                                jwtToken={jwtToken}
                                canEdit={canEditLineAttachments && isEditable}
                                onChanged={() => void load()}
                              />
                            </td>
                          )}
                          <td className="eq-num whitespace-nowrap">
                            {canEditLines ? (
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => openLineEditor(line)}
                                  className="p-1.5 rounded-none text-slate-400 hover:text-blue-600 hover:bg-slate-100 transition-colors"
                                  title="Edit Line"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setScheduleLineId(line.id)}
                                  className="p-1.5 rounded-none text-slate-400 hover:text-blue-600 hover:bg-slate-100 transition-colors"
                                  title="Cutting"
                                >
                                  <Ruler className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteLine(line.id)}
                                  className="p-1.5 rounded-none text-slate-400 hover:text-red-600 hover:bg-slate-100 transition-colors"
                                  title="Delete Line"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Documents */}
        {shows('documents') && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            {isVipV2Inquiry || inquiry.commercialMetadata?.inquiryProcessCode === 'VIP_FAST_TRACK' ? (
              <VipCommercialOfferDocumentViewer
                inquiry={effectiveInquiryForOffer}
                quotation={v2Quotation}
                jwtToken={jwtToken}
                preferredContainerType={preferredContainerType}
                freightTotal={commercialTotals.freightTotal}
                freightIncludedInPrices={commercialTotals.freightIncludedInPrices}
              />
            ) : (
              <>
                <CommercialOfferDocumentsPanel
                  inquiryId={inquiry.id}
                  jwtToken={jwtToken}
                  issued={Boolean(v2Quotation?.issuedAt)}
                  isCustomer={isCustomer}
                  quotationNumber={v2Quotation ? (isCustomer ? issuedOfferNumber(v2Quotation) : realQuotationNumber(v2Quotation)) : null}
                  versionNo={v2Quotation?.versionNo}
                  hasOffer={Boolean(v2Quotation)}
                />
                <TdsMultiDocumentPanel lines={inquiry.lines || []} />
              </>
            )}
            <SalesOrderDocumentsPanel
              inquiryId={inquiry.id}
              quotationIds={(inquiry.quotations || []).map((q) => q.id).filter((id): id is string => Boolean(id))}
              isCustomer={isCustomer}
              jwtToken={jwtToken}
            />
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-800">{noun} Documents & Attachments</h3>
                <p className="text-slate-500 text-[11px] mt-0.5">
                  Files stored securely in PostgreSQL. Max 8 MB per file.
                </p>
              </div>

              {isEditable && jwtToken && (
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer shadow-sm transition-colors">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload File</span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file || !inquiry) return;
                      void uploadInquiryAttachment(jwtToken, inquiry.id, file)
                        .then(() => {
                          notify('Attachment saved.');
                          return load();
                        })
                        .catch((err) => notify(err instanceof Error ? err.message : 'Upload failed'));
                    }}
                  />
                </label>
              )}
            </div>

            {(inquiry.attachments || []).length === 0 ? (
              <p className="text-slate-400 py-8 text-center">No attachments uploaded yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(inquiry.attachments || []).map((att) => (
                  <div
                    key={att.id}
                    className="eq-panel eq-panel-pad flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800 truncate">{att.fileName}</p>
                      <p className="text-slate-400 text-[11px]">
                        {att.byteSize} bytes · {att.uploadedBy || '—'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        className="px-2.5 py-1.5 rounded-none border border-slate-200 text-blue-600 font-bold hover:bg-slate-50"
                        onClick={() => jwtToken && inquiry && void downloadInquiryAttachment(jwtToken, inquiry.id, att)}
                      >
                        Download
                      </button>
                      {isEditable && (
                        <button
                          type="button"
                          className="p-1.5 rounded-none border border-red-200 text-red-600 hover:bg-red-50"
                          onClick={() =>
                            jwtToken &&
                            inquiry &&
                            void deleteInquiryAttachment(jwtToken, inquiry.id, att.id)
                              .then(() => {
                                notify('Attachment deleted.');
                                return load();
                              })
                              .catch((err) => notify(err instanceof Error ? err.message : 'Delete failed'))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Technical Offer */}
        {shows('technical_offer') && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            <div>
              <h3 className="font-bold text-slate-800">Technical Offer Documentation</h3>
              <p className="text-slate-500 text-[11px] mt-0.5">
                Cable spec sheets and technical compliance attachments per line.
              </p>
            </div>

            <div className="space-y-3">
              {(inquiry.lines || []).map((line) => {
                const offerAtts = (line.attachments || []).filter((a) => a.kind === 'TECHNICAL_OFFER');
                return (
                  <div key={line.id} className="p-3.5 rounded-none border border-slate-200 bg-slate-50/40 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-bold text-slate-800">
                        Line {line.lineNumber}: {line.cableDescription}
                      </p>
                      <InquiryLineAttachmentsCell
                        inquiryId={inquiry.id}
                        line={line}
                        jwtToken={jwtToken}
                        canEdit={canEditLineAttachments && isEditable}
                        onChanged={() => void load()}
                      />
                    </div>
                    {offerAtts.length > 0 ? (
                      <div className="space-y-1">
                        {offerAtts.map((att) => (
                          <div key={att.id} className="flex items-center gap-2 text-[11px] text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{att.fileName} ({att.source})</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-amber-700 text-[11px]">No technical offer datasheet attached.</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 4: Quotations */}
        {shows('contract') && isCustomer && (
          <VipContractStep
            inquiryId={inquiry.id}
            inquiryNumber={inquiry.inquiryNumber}
            quotationLabel={v2Quotation && issuedOfferNumber(v2Quotation) ? customerOfferReference(v2Quotation) : null}
            currency={inquiry.currency || 'USD'}
            productsTotal={commercialFiguresPending || commercialTotals.productsTotal == null ? null : Number(commercialTotals.productsTotal)}
            freightTotal={commercialFiguresPending || commercialTotals.freightTotal == null ? null : Number(commercialTotals.freightTotal)}
            freightIncludedInPrices={commercialTotals.freightIncludedInPrices}
            grandTotal={commercialFiguresPending || commercialTotals.grandTotal == null ? null : Number(commercialTotals.grandTotal)}
            metalBasisDate={headerForm?.metalPriceDate || null}
            validUntil={v2Quotation?.validUntil || null}
            canSubmit={Boolean(canApproveInquiry || canSendToSales)}
            submitted={inquiry.status === 'SUBMITTED' || inquiry.commercialMetadata?.submittedToSales === true || isInquiryOrdered(inquiry.commercialMetadata)}
            submittedAt={typeof inquiry.commercialMetadata?.submittedToSalesAt === 'string' ? inquiry.commercialMetadata.submittedToSalesAt : null}
            fulfillmentType={
              inquiry.commercialMetadata?.fulfillmentType === 'SALES_AGREEMENT' ? 'SALES_AGREEMENT' : fulfillmentType
            }
            initialReference={inquiry.customerReference || ''}
            token={jwtToken}
            onBackToOffer={openQuotationTab}
            onOpenOffer={openQuotationTab}
            onSubmit={submitContract}
          />
        )}

        {shows('quotation') && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            <QuotationRevisionDiffPanel inquiryId={inquiry.id} refreshKey={inquiry.quotations?.length ?? 0} />
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-800">Generated Quotations</h3>
                <p className="text-slate-500 text-[11px] mt-0.5">
                  Official quotation snapshots linked to this commercial inquiry.
                </p>
              </div>
              {isEditable &&
                showHeaderGenerateQuotation({
                  canQuote,
                  isVipInquiry,
                  isV2Inquiry,
                  olderVersion: staffOlderVersion,
                  isSalesQuotation: isSalesQuotationRecord(inquiry.commercialMetadata),
                  offers: inquiry.quotations,
                }) && (
                <button
                  type="button"
                  onClick={() => void handleGenerateQuotation()}
                  className="px-3.5 py-2 rounded-none bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-sm"
                >
                  Generate Quotation
                </button>
              )}
            </div>

            {/* VIP Official Commercial Offer Document & Technical TDS */}
            {marketPriceNotice ? <p className="text-xs text-slate-600">{marketPriceNotice}</p> : null}
            {(isVipV2Inquiry || inquiry.commercialMetadata?.inquiryProcessCode === 'VIP_FAST_TRACK') && (
              <VipCommercialOfferDocumentViewer
                inquiry={effectiveInquiryForOffer}
                quotation={v2Quotation}
                jwtToken={jwtToken}
                preferredContainerType={preferredContainerType}
                freightTotal={commercialTotals.freightTotal}
                freightIncludedInPrices={commercialTotals.freightIncludedInPrices}
              />
            )}
            <SalesOrderDocumentsPanel
              inquiryId={inquiry.id}
              quotationIds={(inquiry.quotations || []).map((q) => q.id).filter((id): id is string => Boolean(id))}
              isCustomer={isCustomer}
              jwtToken={jwtToken}
            />

            {!isCustomer && isV2Inquiry && (
              <StaffV2QuotationPanel
                inquiryId={inquiry.id}
                jwtToken={jwtToken}
                isCustomer={isCustomer}
                isV2Inquiry={isV2Inquiry}
                commercialMetadata={inquiry.commercialMetadata}
                canManageV2Quotation={canManageV2Quotation}
                canApprovePricing={canApprovePricingStaff}
                quotationId={v2Quotation?.id || inquiry.quotations?.[0]?.id}
                commercialPricingStatus={
                  v2Quotation?.commercialPricingStatus || inquiry.quotations?.[0]?.commercialPricingStatus
                }
                showCustomerMetalOverrideMarker={
                  !v2Quotation?.issuedAt &&
                  (String(inquiry.commercialMetadata?.copperPriceSource || '').toUpperCase() === 'INQUIRY_OVERRIDE' ||
                    String(inquiry.commercialMetadata?.aluminiumPriceSource || '').toUpperCase() ===
                      'INQUIRY_OVERRIDE' ||
                    String(headerForm?.copperPriceSource || '').toUpperCase() === 'INQUIRY_OVERRIDE' ||
                    String(headerForm?.aluminiumPriceSource || '').toUpperCase() === 'INQUIRY_OVERRIDE')
                }
                onPricingApproved={() => {
                  setRefreshGeneration((n) => n + 1);
                  void load();
                }}
                offer={salesPage?.offer}
              />
            )}

            {(inquiry.quotations || []).length === 0 && !v2Quotation ? (
              <p className="text-slate-400 py-8 text-center">No quotations generated yet.</p>
            ) : (
              <div className="space-y-2.5">
                {isCustomer && v2Quotation && !isVipV2Inquiry && inquiry.commercialMetadata?.inquiryProcessCode !== 'VIP_FAST_TRACK' && (
                  <CustomerQuotationView
                    inquiryId={inquiry.id}
                    quotation={v2Quotation}
                    freightTotal={quotationFreightTotal(inquiry.commercialMetadata, inquiry.currency)}
                    showDecision={false}
                    onUpdated={() => void load()}
                  />
                )}
                {(inquiry.quotations || []).map((q, i) => (
                  <div
                    key={q.id || `${q.quotationNumber}-${i}`}
                    className="eq-panel eq-panel-pad space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-bold text-brand-800 font-mono">
                          {isCustomer ? customerOfferNumberLabel(q) : internalOfferNumberLabel(q)} · V{q.versionNo}
                        </p>
                        {!salesQuotationStaff && <p className="text-slate-400 text-[11px] mt-0.5">Status: {q.status}</p>}
                      </div>
                      <StatusBadge status={q.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Notes & Remarks */}
        {shows('notes') && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            <h3 className="font-bold text-slate-800">{noun} Notes & Remarks</h3>
            <div className="space-y-3">
              <div className="p-3.5 rounded-none border border-slate-200 bg-slate-50">
                <p className="font-bold text-slate-700 mb-1">Customer Remarks</p>
                <p className="text-slate-600">{inquiry.notes || 'No customer remarks entered.'}</p>
              </div>
              {!isCustomer && (
                <div className="p-3.5 rounded-none border border-blue-200 bg-blue-50/50">
                  <p className="font-bold text-blue-900 mb-1">Internal Sales Comments</p>
                  <p className="text-blue-800">
                    {typeof inquiry.commercialMetadata?.salesComments === 'string'
                      ? inquiry.commercialMetadata.salesComments
                      : 'No internal sales comments.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 6: History & Versions */}
        {shows('history') && (
          <InquiryVersionsPanel
            versions={versions}
            inquiry={inquiry}
            isCustomer={isCustomer}
            compareVersionA={compareVersionA}
            compareVersionB={compareVersionB}
            setCompareVersionA={setCompareVersionA}
            setCompareVersionB={setCompareVersionB}
            setInquiryId={openVersion}
            compareWithShownVersion={compareWithShownVersion}
          />
        )}

        {/* Tab 7 & 8: Audit Trail & Activity */}
        {(shows('audit') || shows('activity')) && (
          <div className="p-4 sm:p-5 space-y-3 text-xs">
            <h3 className="font-bold text-slate-800">Activity & Audit Trail</h3>
            {activityLoading ? (
              <p className="text-slate-400 py-6 text-center">Loading audit events…</p>
            ) : activityEvents.length === 0 ? (
              <p className="text-slate-400 py-6 text-center">No activity recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {activityEvents.map((event) => (
                  <div
                    key={event.id}
                    className="eq-panel eq-panel-pad flex justify-between gap-3"
                  >
                    <div>
                      <p className="font-bold text-slate-800">
                        {event.action} · {event.entity}
                      </p>
                      <p className="text-slate-600 whitespace-pre-line">{event.message || event.entityId}</p>
                      <p className="text-slate-400 text-[11px] mt-0.5">{event.actorName || 'System'}</p>
                    </div>
                    <div className="text-right text-slate-400 whitespace-nowrap text-[11px]">
                      {new Date(event.at).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Preserved Tab: Costing (Option B / Decision 5 Frozen) */}
        {shows('costing') && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            {isCustomer ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-none bg-emerald-50 border border-emerald-200">
                  <div>
                    <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                      <Calculator className="h-4 w-4 text-emerald-600" />
                      <span>Instant Commercial Costing & Pricing</span>
                    </h3>
                    <p className="text-slate-600 text-[11px] mt-0.5">
                      Direct calculation for raw materials, cable manufacturing, drum packaging, and sea freight.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={costingLoading || (inquiry.lines || []).length === 0}
                      onClick={() => void runCalculateInquiry()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-none text-xs font-bold bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white disabled:opacity-50"
                    >
                      <Zap className={`h-3.5 w-3.5 ${costingLoading ? 'animate-bounce' : ''}`} />
                      <span>{costingLoading ? 'Calculating…' : 'Calculate Costing Now'}</span>
                    </button>
                    {submittedProductsTotal != null && (
                      <button
                        type="button"
                        onClick={() => {
                          setTab('quotation');
                          window.setTimeout(() => {
                            document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }, 60);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-none text-xs font-bold bg-brand-600 hover:bg-brand-700 text-white"
                      >
                        <span>Proceed to Quotation Offer</span>
                      </button>
                    )}
                  </div>
                </div>

                {commercialTotals.productsTotal != null && (
                  <div className="eq-panel eq-panel-pad grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-slate-400 block text-[11px]">Products Subtotal:</span>
                      <span className="font-bold text-base text-brand-800 font-mono">
                        {formatCommercialMoney(commercialTotals.productsTotal)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Sea Freight:</span>
                      <span className="font-bold text-base text-slate-800 font-mono">
                        {inquiryFreightLabel(commercialTotals, formatCommercialMoney) ?? '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Grand Total:</span>
                      <span className="font-bold text-base text-emerald-800 font-mono">
                        {inquiryFinancialTotalReady(headerForm?.copperPriceRate, headerForm?.aluminiumPriceRate, requiredMetals) &&
                        commercialTotals.grandTotal != null
                          ? formatCommercialMoney(commercialTotals.grandTotal)
                          : 'Incomplete'}
                      </span>
                      <span className="text-slate-500 mt-1 block">
                        {commercialDestination || 'Destination not configured'} ({headerForm?.incoterms || inquiry.incoterms || 'Not Set'})
                      </span>
                    </div>
                  </div>
                )}
                {(inquiry.lines || []).length === 0 ? (
                  <p className="text-slate-400 py-6 text-center">Add cable lines to track costing readiness.</p>
                ) : (
                  <div className="space-y-2">
                    {(inquiry.lines || []).map((line) => {
                      const linePrice = line.commercialLineTotal ?? line.commercialUnitPrice;
                      const hasLinePrice = linePrice != null && Number.isFinite(Number(linePrice));
                      const label =
                        line.customerCostingStatus === 'READY' || line.costingCalculated || hasLinePrice || submittedProductsTotal != null
                          ? 'READY'
                          : 'NOT AVAILABLE';
                      return (
                        <div
                          key={line.id}
                          className="eq-panel eq-panel-pad flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <p className="font-bold text-slate-900">
                              Line {line.lineNumber} · {line.materialNumber || 'Unmapped'}
                            </p>
                            <p className="text-slate-500">{line.cableDescription}</p>
                            {hasLinePrice && (
                              <p className="font-mono text-slate-700 mt-0.5">
                                {Number(linePrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {inquiry.currency}
                              </p>
                            )}
                          </div>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold border ${costingStatusBadgeClass(label === 'READY' ? 'READY' : 'NOT_READY')}`}
                          >
                            {label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
                {(inquiry.commercialMetadata?.copperPriceRate != null ||
                  inquiry.commercialMetadata?.aluminiumPriceRate != null) && (
                  <div className="rounded-none border border-slate-200 bg-slate-50/50 p-3 text-[11px] text-slate-600">
                    <p className="font-bold text-slate-700 mb-1">Reference metal rates (commercial inputs)</p>
                    <p>
                      Cu:{' '}
                      {inquiry.commercialMetadata?.copperPriceRate
                        ? `${Number(inquiry.commercialMetadata.copperPriceRate).toLocaleString()} / ${inquiry.commercialMetadata.copperPriceUom || 'MT'}`
                        : '—'}
                    </p>
                    <p>
                      Al:{' '}
                      {inquiry.commercialMetadata?.aluminiumPriceRate
                        ? `${Number(inquiry.commercialMetadata.aluminiumPriceRate).toLocaleString()} / ${inquiry.commercialMetadata.aluminiumPriceUom || 'MT'}`
                        : '—'}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                {isV2Inquiry && inquiry && (
                  <InquiryV2TabBridge
                    inquiryId={inquiry.id}
                    tab="costing"
                    lineId={costingLineId}
                    refreshToken={refreshGeneration}
                    onChanged={() => void load()}
                  />
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-800">Costing Engine Workbench</h3>
                    <p className="text-slate-500 text-[11px] mt-0.5">
                      Direct Raw Material and multi-layer manufacturing calculation.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={costingLineId || ''}
                      onChange={(e) => setCostingLineId(e.target.value)}
                      className="rounded-none border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      {(inquiry.lines || []).map((line) => (
                        <option key={line.id} value={line.id}>
                          #{line.lineNumber} — {line.cableDescription.slice(0, 35)}
                        </option>
                      ))}
                    </select>
                    {isEditable && costingLineId && (
                      <button
                        type="button"
                        disabled={costingLoading}
                        onClick={() => void runCalculateCost(costingLineId)}
                        className="px-3 py-2 rounded-none bg-blue-600 text-white font-bold flex items-center gap-1.5 hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Calculator className="h-3.5 w-3.5" />
                        <span>{costingLoading ? 'Calculating…' : 'Recalculate Line'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {costingBreakdown && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="eq-panel eq-panel-pad">
                        <p className="text-slate-400 text-[11px]">Status</p>
                        <p className="font-bold text-base text-slate-800">{costingBreakdown.status}</p>
                      </div>
                      <div className="eq-panel eq-panel-pad">
                        <p className="text-slate-400 text-[11px]">Material Cost</p>
                        <p className="font-bold text-base text-brand-800">
                          {costingBreakdown.totals?.materialCost || '—'}
                        </p>
                      </div>
                      <div className="eq-panel eq-panel-pad">
                        <p className="text-slate-400 text-[11px]">Scrap Adjustment</p>
                        <p className="font-bold text-base text-slate-800">
                          {costingBreakdown.totals?.scrapAdjustmentCost || '0'}
                        </p>
                      </div>
                      <div className="eq-panel eq-panel-pad">
                        <p className="text-slate-400 text-[11px]">Manufacturing Total</p>
                        <p className="font-bold text-base text-brand-800">
                          {costingBreakdown.totals?.manufacturingTotal || costingBreakdown.totals?.materialCost || '—'}
                        </p>
                      </div>
                    </div>

                    {Array.isArray(costingBreakdown.materialBreakdown) && costingBreakdown.materialBreakdown.length > 0 && (
                      <div className="border border-slate-200 rounded-none overflow-hidden">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                            <tr>
                              <th className="p-2.5">RM Code</th>
                              <th className="p-2.5">Description</th>
                              <th className="p-2.5 text-right">Net / km</th>
                              <th className="p-2.5 text-right">Unit Price</th>
                              <th className="p-2.5 text-right">Line Cost</th>
                              <th className="p-2.5">Scrap</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {costingBreakdown.materialBreakdown.map((row: Record<string, unknown>, i: number) => (
                              <tr key={i}>
                                <td className="p-2.5 font-mono font-bold text-slate-800">{String(row.rawMaterialCode || '')}</td>
                                <td className="p-2.5 text-slate-700">{String(row.rawMaterialDesc || '')}</td>
                                <td className="p-2.5 text-right font-mono">{row.baseConsumptionPerKm != null ? String(row.baseConsumptionPerKm) : '—'}</td>
                                <td className="p-2.5 text-right">{row.unitPrice != null ? String(row.unitPrice) : '—'}</td>
                                <td className="p-2.5 text-right font-bold text-brand-800">{String(row.lineCost || '')}</td>
                                <td className="p-2.5">{row.scrapRate != null ? `${(Number(row.scrapRate) * 100).toFixed(2)}%` : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {(cuttingDrumsWorkspace.showPackingTable || cuttingDrumsWorkspace.showCuttingWorkbench) && (
          <div className="p-4 sm:p-5 space-y-4 text-xs">
            {(shouldMountInquiryV2BridgeInPacking(cuttingDrumsWorkspace) ||
              shouldMountInquiryV2BridgeInCutting(cuttingDrumsWorkspace)) &&
              v2CuttingDrumsBridgeTab &&
              !salesReadsLines &&
              inquiry && (
              <InquiryV2TabBridge
                inquiryId={inquiry.id}
                tab={v2CuttingDrumsBridgeTab}
                lineId={selectedLineId}
                refreshToken={refreshGeneration}
                onChanged={() => void load()}
              />
            )}
            <div className="flex justify-end">
              <div className="px-3.5 py-1.5 rounded-none bg-blue-50 border border-blue-200 text-blue-800 font-bold text-xs">
                Total Length: {summary?.totalLength.toLocaleString() || 0} m · {summary?.totalQty || 0} drums
              </div>
            </div>

            {(inquiry.lines || []).length === 0 ? (
              <p className="text-slate-400 py-10 text-center">{salesReadsLines ? SALES_NO_LINES_YET : 'Add cable lines to configure cutting schedules.'}</p>
            ) : (
              <div className="space-y-3">
                {(inquiry.lines || []).map((line) => {
                  const schedule = parseInquiryDrumSchedule(line.drumSchedule);
                  const totalLineM = resolveInquiryLineTotalLengthMeters(line);
                  const tol = line.cableTolerancePercent != null ? Number(line.cableTolerancePercent) : 1;
                  const range = computeCableOrderLengthRange(totalLineM, tol);

                  return (
                    <div key={line.id} className="eq-panel eq-panel-pad space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-brand-800">
                              Line #{line.lineNumber}
                            </span>
                            {line.materialNumber && (
                              <span className="font-mono text-[11px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-none">
                                {line.materialNumber}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-700 font-medium mt-0.5">{line.cableDescription}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="text-right sm:mr-2">
                            <p className="font-bold text-slate-900 font-mono text-sm">
                              {totalLineM.toLocaleString()} m
                            </p>
                            <p className="text-[10px] text-slate-500">
                              [{range.minM.toLocaleString()} m – {range.maxM.toLocaleString()} m] (±{tol}%)
                            </p>
                          </div>
                          {canEditLines && (
                            <button
                              type="button"
                              onClick={() => setScheduleLineId(line.id)}
                              className="px-3 py-1.5 rounded-none bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-2xs transition-colors flex items-center gap-1.5 shrink-0"
                            >
                              <Ruler className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {schedule && schedule.rows.length > 0 ? (
                        <div className="border border-slate-100 rounded-none overflow-hidden bg-slate-50/50">
                          <table className="w-full text-left text-[11px]">
                            <thead className="bg-slate-100/70 text-slate-600 font-bold border-b border-slate-200">
                              <tr>
                                <th className="p-2">#</th>
                                <th className="p-2">Drum Code</th>
                                <th className="p-2 text-center">Drums</th>
                                <th className="p-2 text-right">Cut Length (m)</th>
                                <th className="p-2 text-right">Total (m)</th>
                                <th className="p-2 text-center">Drum Tol.</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {schedule.rows.map((r, ri) => (
                                <tr key={ri}>
                                  <td className="p-2 font-mono text-slate-400">{ri + 1}</td>
                                  <td className="p-2 font-mono font-bold text-slate-800">{r.drumCode}</td>
                                  <td className="p-2 text-center font-bold">{r.noOfDrums}</td>
                                  <td className="p-2 text-right font-mono">{r.cuttingLengthM.toLocaleString()} m</td>
                                  <td className="p-2 text-right font-mono font-bold text-blue-700">
                                    {(r.noOfDrums * r.cuttingLengthM).toLocaleString()} m
                                  </td>
                                  <td className="p-2 text-center">
                                    {(r.drumTolerancePositivePercent ?? r.drumTolerancePercent) ===
                                    (r.drumToleranceNegativePercent ?? r.drumTolerancePercent)
                                      ? `±${r.drumTolerancePositivePercent ?? r.drumTolerancePercent}%`
                                      : `+${r.drumTolerancePositivePercent ?? r.drumTolerancePercent}% / -${r.drumToleranceNegativePercent ?? r.drumTolerancePercent}%`}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="p-2.5 rounded-none bg-slate-50 text-slate-600 text-xs flex items-center justify-between">
                          <span>Single cut length: <strong className="font-bold">{Number(line.cuttingLengthMeters || line.requestedLengthMeters).toLocaleString()} m</strong> &times; <strong className="font-bold">{line.requestedQuantity} drums</strong></span>
                          <span className="text-[11px] text-slate-400">Drum: {line.drumType || 'Standard'}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {shows('container_study') && (
          <div id="inquiry-container-study" className="p-4 sm:p-5 space-y-4">
            {inquiry ? (
              <>
                <VipContainerStudyPlanner
                  inquiryId={inquiry.id}
                  totalDrums={summary?.totalQty || 0}
                  totalLengthMeters={summary?.totalLength || 0}
                  destination={commercialDestination || 'Not configured'}
                  incoterm={headerForm?.incoterms || inquiry.incoterms || 'DAP'}
                  selectedContainerType={preferredContainerType}
                  hasSavedSelection={containerSelectionSaved}
                  savedContainerCount={preferredContainerCount}
                  productsTotal={submittedProductsTotal}
                  currency={inquiry.currency}
                  freightCoverage={inquiry.commercialFreightCoverage ?? null}
                  hideFreight={freightHiddenHere}
                  onSelectContainerType={(t, count) => {
                    setPreferredContainerType(t);
                    setPreferredContainerCount(count);
                    setContainerSelectionSaved(true);
                    setContainerStudyRefreshKey((n) => n + 1);
                    if (jwtToken) {
                      void updateCommercialInquiry(jwtToken, inquiry.id, {
                        commercialMetadata: {
                          ...(inquiry.commercialMetadata || {}),
                          preferredContainerType: t,
                          preferredContainerCount: count,
                        },
                      })
                        .then((updated) => setInquiry(updated))
                        .catch(() => notify('Container selection could not be saved.'));
                    }
                    notify(`Container plan saved: ${count} × ${t}`);
                  }}
                  isEditable={isEditable}
                  lines={inquiry.lines}
                  inquiry={inquiry}
                />

                {isCustomer ? (
                  <CustomerContainerStudyStatus inquiryId={inquiry.id} refreshToken={refreshGeneration} hideFreight={freightHiddenHere} />
                ) : (
                  <InquiryContainerStudyPanel
                    key={containerStudyRefreshKey}
                    inquiryId={inquiry.id}
                    isV2Inquiry={isV2Inquiry}
                    refreshToken={refreshGeneration}
                    onOpenDeliveryInformation={() => {
                      setDeliveryFocusSignal((n) => n + 1);
                      window.setTimeout(() => {
                        document.getElementById('inquiry-delivery-information')?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                        });
                      }, 120);
                    }}
                  />
                )}
              </>
            ) : (
              <p className="text-slate-400 py-10 text-center">Open an inquiry to run Container Study.</p>
            )}
          </div>
        )}
      </div>

      {isCustomer && summary && (
        <CustomerInquiryFooterKpis
          totalLines={summary.totalLines}
          totalDrums={summary.totalQty}
          totalLength={summary.totalLength}
          estimatedValueLabel={
            commercialFiguresPending
              ? '—'
              : inquiry.commercialValueState === 'RECALCULATION_REQUIRED'
                ? '— Recalculation Required'
                : inquiry.commercialProductsTotal == null
                  ? null
                  : `${Number(inquiry.commercialProductsTotal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${inquiry.currency}`
          }
          freightCostLabel={freightHiddenHere ? null : commercialFiguresPending ? '—' : inquiryFreightLabel(commercialTotals, formatCommercialMoney)}
          grandTotalLabel={
            freightHiddenHere
              ? null
              : commercialFiguresPending
              ? '—'
              : commercialTotals.grandTotal == null
                ? null
                : formatCommercialMoney(commercialTotals.grandTotal)
          }
          totalsPending={commercialFiguresPending}
          incoterm={headerForm?.incoterms || inquiry.incoterms || ''}
          destination={commercialDestination || ''}
          containerType={preferredContainerType || '20STD'}
        />
      )}
      </div>
      )}

      {/* Summary KPI Bar (the Sales quotation page shows the offer total in its own header) */}
      {!isCustomer && !salesPage && summary && (
        <InquirySummaryBar
          summary={summary}
          commercialValue={commercialFiguresPending ? null : (inquiry.commercialProductsTotal ?? null)}
          recalculationRequired={inquiry.commercialValueState === 'RECALCULATION_REQUIRED'}
          totalsPending={commercialFiguresPending}
          freightValue={commercialFiguresPending ? null : commercialTotals.freightTotal}
          freightIncludedInPrices={commercialTotals.freightIncludedInPrices}
          grandTotalValue={commercialFiguresPending ? null : commercialTotals.grandTotal}
          incoterm={headerForm?.incoterms || inquiry.incoterms || ''}
          containerType={preferredContainerType || '20STD'}
        />
      )}

      {/* Cable Search Modal */}
      <CableSearchSelectModal
        isOpen={showCableModal}
        onClose={() => setShowCableModal(false)}
        onSelectMany={
          cableSearchTargetLineId
            ? undefined
            : (items) => addLinesFromCables(items.map((i) => ({ cableCode: i.cableCode || '', itemDescription: i.itemDescription || '', uom: i.uom })))
        }
        onSelectItem={(item) => {
          const drums = Number(item.qty) || 1;
          const totalFromSchedule =
            item.drumDetails?.totalLengthKm != null ? item.drumDetails.totalLengthKm * 1000 : undefined;
          const cuttingLengthMeters = item.drumDetails?.cuttingLengthMeters;
          const totalLength =
            totalFromSchedule && totalFromSchedule > 0
              ? totalFromSchedule
              : cuttingLengthMeters && cuttingLengthMeters > 0
                ? drums * cuttingLengthMeters
                : undefined;
          void addLineFromCable({
            cableCode: item.cableCode,
            description: item.itemDescription,
            quantity: drums,
            uom: item.uom,
            cuttingLengthMeters,
            drumType: item.drumDetails?.drumType,
            cableTolerancePercent: item.drumDetails?.cableTolerancePercent,
            drumSchedule:
              item.drumDetails?.scheduleRows && item.drumDetails.cableTolerancePercent != null
                ? {
                    cableTolerancePercent: item.drumDetails.cableTolerancePercent,
                    rows: item.drumDetails.scheduleRows,
                  }
                : undefined,
            requestedLengthMeters: totalLength,
          });
        }}
        onOpenConfigurator={
          isCustomer && inquiry?.id
            ? () => {
                navigate(`/customer/build-cable?inquiry=${encodeURIComponent(inquiry.id)}`);
              }
            : undefined
        }
        technicalOfficeInquiryId={inquiry?.id}
        technicalOfficeCompany={inquiry?.customerName}
        onTechnicalOfficeRequestSent={(request) => void handleTechnicalOfficeRequestSent(request)}
        title="Select cable for inquiry line"
      />

      {/* Line Edit Modal */}
      {editingLine && inquiry && (
        <InquiryLineEditorModal
          key={editingLine.id}
          line={editingLine}
          inquiry={inquiry}
          form={lineEditForm}
          isEditable={canEditLines}
          isV2Inquiry={isV2Inquiry}
          cuttingError={cuttingError}
          onChange={(patch) => setLineEditForm((prev) => ({ ...prev, ...patch }))}
          onClose={() => setEditingLineId(null)}
          onSave={() => void saveLineEdit()}
          onOpenSchedule={() => {
            const lineId = editingLineId;
            setEditingLineId(null);
            setScheduleLineId(lineId);
          }}
          onOpenCableSearch={() => {
            const lineId = editingLine.id;
            setEditingLineId(null);
            openCableSearchForLine(lineId);
          }}
          onClearCable={() => void clearLineCable(editingLine.id)}
          onV2ConfigurationSaved={() => void load()}
        />
      )}

      {/* Missing Items Submission Blocker Modal */}
      {showMissingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/50 p-4 animate-in fade-in">
          <div className="bg-white rounded-none max-w-md w-full p-5 border border-slate-200 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-600 pb-2 border-b border-slate-100">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="font-bold text-base text-slate-900">Missing Information</h3>
            </div>
            <p className="text-xs text-slate-600">
              Please resolve the following required items before submitting this inquiry:
            </p>
            <ul className="space-y-1.5 text-xs text-slate-700">
              {submitMissingItems.map((item, i) => (
                <li key={i} className="flex items-start gap-2 bg-amber-50 p-2 rounded-none border border-amber-100">
                  <span className="text-amber-600 font-bold">•</span>
                  <span>
                    {item.label}
                    {item.detail ? ` — ${item.detail}` : ''}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowMissingModal(false)}
                className="px-4 py-2 rounded-none bg-brand-900 text-white font-bold text-xs"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/50 p-4 animate-in fade-in">
          <div className="bg-white rounded-none max-w-md w-full p-5 border border-slate-200 space-y-4">
            <div className="flex items-center gap-2.5 text-emerald-600 pb-2 border-b border-slate-100">
              <Send className="h-5 w-5" />
              <h3 className="font-bold text-base text-slate-900">{noun === 'Quotation' ? 'Submit Quotation' : 'Submit Commercial Inquiry'}</h3>
            </div>
            <p className="text-xs text-slate-600">
              Are you sure you want to submit {noun.toLowerCase()} <span className="font-bold text-slate-900 font-mono">{inquiryDisplayRef(inquiry)}</span>?
              Submitting will lock the configuration and send it for technical and commercial evaluation.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                disabled={submitting}
                className="px-4 py-2 rounded-none border border-slate-200 text-slate-600 font-semibold text-xs hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmSubmit()}
                disabled={submitting}
                className="px-4 py-2 rounded-none bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
              >
                {submitting && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                <span>{submitting ? 'Submitting…' : 'Confirm Submit'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Column Visibility Modal */}
      {showColumnModal && (
        <InquiryColumnVisibilityModal
          isOpen={showColumnModal}
          onClose={() => setShowColumnModal(false)}
          linePref={linePref}
          columns={platformLineFields}
          isCustomer={isCustomer}
          userId={prefUserId}
          onPrefChange={(pref) => setLinePref(pref)}
          onSaved={() => notify('Column visibility preferences saved.')}
        />
      )}

      {scheduleLine && inquiry && (
        <InquiryCuttingDrumSelectionModal
          isOpen={Boolean(scheduleLine)}
          onClose={() => {
            setScheduleLineId(null);
            void load();
          }}
          inquiryId={inquiry.id}
          line={scheduleLine}
          drums={drumMaster}
          jwtToken={jwtToken}
          readOnly={salesReadsLines || !portalInquiryHeaderEditable(inquiry) || Boolean(versionView?.isSuperseded)}
          onConfirmed={() => {
            void load();
          }}
        />
      )}
    </div>
  );
};

function CanceledVersionBanner({ inquiry }: { inquiry: CommercialInquiryDto }) {
  const meta = inquiry.commercialMetadata || {};
  const subtitle = portalCanceledSubtitle(meta);
  const when = typeof meta.supersededAt === 'string' ? meta.supersededAt : typeof meta.canceledAt === 'string' ? meta.canceledAt : '';
  const parsed = when ? new Date(when) : null;
  const dateLabel = parsed && !Number.isNaN(parsed.getTime()) ? ` on ${parsed.toLocaleString()}` : '';
  const summary = Array.isArray(meta.supersededChangeSummary) ? (meta.supersededChangeSummary as VersionChangeItem[]) : [];
  const lines = formatVersionChangeLines(summary);
  return (
    <div className="rounded-none border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
      <p className="font-semibold">
        <VersionLabel version={inquiry} className="me-1.5" />
        This version was cancelled
        {subtitle ? ` (${subtitle}${dateLabel})` : ''}.
      </p>
      {lines.length > 0 && (
        <ul className="mt-1 list-disc pl-4 space-y-0.5">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
