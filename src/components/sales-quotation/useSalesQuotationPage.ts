import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { flowActorRoles } from '../../domain/quotationFlow';
import { salesQuotationSteps, type SalesSteps } from '../../domain/salesQuotationPage';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { flowErrorMessage, quotationFlowApi, type QuotationFlowDetail, type QuotationFile } from '../../services/quotationFlowApiService';
import { useV2QuotationOffer } from '../cable-configurator/v2/components/useV2QuotationOffer';
import { approveStepView, approveWaitingText } from '../cable-configurator/v2/components/quotationSectionSteps';
import { useCreateSalesOrder } from '../inquiry-quotation/useCreateSalesOrder';
import type { SalesPageRecord } from '../inquiry-quotation/salesPageEmbed';

/** A quotation Sales made, on the Technical Office path: the only record the Sales page is for. */
export function isSalesPathQuotation(flow: Pick<QuotationFlowDetail, 'onTechnicalOfficePath' | 'recordNoun'> | null): boolean {
  return Boolean(flow && flow.onTechnicalOfficePath && flow.recordNoun === 'Quotation');
}

/** The Approve pricing step for this user (D2), with the line the header shows when it is not the button. */
function offerApproveFor(step: Parameters<typeof approveStepView>[0], approval: Parameters<typeof approveStepView>[1]) {
  const view = approveStepView(step, approval);
  if (view === 'WAITING') return { view, text: approveWaitingText(approval) };
  if (view === 'REPRICE') return { view, text: approval?.refusedReason ?? null };
  return { view, text: null };
}

/**
 * The one data hook of the Sales quotation page: the version's place on the path (flow detail) and its files, the
 * version the embedded detail loaded (with its copy rules), the offer, the Sales order, and from them the one next
 * step. Everything reloads after a step and when others change the quotation (live refresh).
 */
export function useSalesQuotationPage(inquiryId: string) {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken ?? '';
  const isSales = currentUser ? flowActorRoles(currentUser).sales : false;

  const [flow, setFlow] = useState<QuotationFlowDetail | null>(null);
  const [flowState, setFlowState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [flowError, setFlowError] = useState<string | null>(null);
  const flowSeq = useRef(0);
  const [files, setFiles] = useState<QuotationFile[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [record, setRecord] = useState<SalesPageRecord | null>(null);
  /** Bumped after a step taken on the page: the embedded detail reloads too. */
  const [detailReload, setDetailReload] = useState(0);

  const loadFlow = useCallback(async () => {
    if (!token) return;
    const seq = ++flowSeq.current;
    try {
      const d = await quotationFlowApi.detail(token, inquiryId);
      if (seq !== flowSeq.current) return;
      setFlow(d);
      setFlowError(null);
      setFlowState('ready');
    } catch (e) {
      if (seq !== flowSeq.current) return;
      setFlowError(flowErrorMessage(e, 'This quotation could not be opened.'));
      setFlowState((s) => (s === 'ready' ? s : 'error'));
    }
  }, [token, inquiryId]);

  // Another version opened: start clean, then load it.
  useEffect(() => {
    setFlow(null);
    setFlowState('loading');
    setFlowError(null);
    setFiles(null);
    setFilesError(null);
    setRecord((r) => (r && r.inquiry.id === inquiryId ? r : null));
    void loadFlow();
  }, [loadFlow, inquiryId]);

  const salesQuotation = isSalesPathQuotation(flow);
  const loadFiles = useCallback(async () => {
    if (!token || !salesQuotation) return;
    try {
      setFiles(await quotationFlowApi.files(token, inquiryId));
      setFilesError(null);
    } catch (e) {
      setFiles(null);
      setFilesError(flowErrorMessage(e, 'The files could not be loaded.'));
    }
  }, [token, inquiryId, salesQuotation]);
  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const refreshAll = useCallback(async () => {
    await loadFlow();
    setDetailReload((n) => n + 1);
  }, [loadFlow]);

  // The record the detail loaded belongs to this version only.
  const shownRecord = record && record.inquiry.id === inquiryId ? record : null;
  const offerEnabled = Boolean(salesQuotation && flow?.isCurrent && shownRecord?.offerManaged);
  const offer = useV2QuotationOffer({
    inquiryId,
    flowLock: flow ? { stage: flow.stage, toStatus: flow.toStatus } : null,
    enabled: offerEnabled,
    onChanged: refreshAll,
  });
  const salesOrder = useCreateSalesOrder({ inquiry: shownRecord?.inquiry ?? null, jwtToken, isCustomer: false, onCreated: refreshAll });

  // Live refresh (item 8): changes by others to this quotation reload the path; the detail follows its own topic.
  useLiveRefresh([liveTopics.quotation(inquiryId)], () => void loadFlow(), { enabled: Boolean(token) && salesQuotation });

  const steps = useMemo((): SalesSteps => {
    if (!flow || !salesQuotation) return { primary: null, others: [], offerNote: null };
    // An older version: the server's copy access (Sales owner or a Sales manager) and the register's rule.
    const copyOffered = Boolean(shownRecord?.copyOffered) && (flow.isCurrent || Boolean(flow.canCopyToNewVersion));
    return salesQuotationSteps({
      flow,
      offerStep: offerEnabled && !offer.waitingForCosting && offer.loaded ? offer.step : null,
      offerReady: offer.readiness ? offer.readiness.ready : null,
      offerApprove: offerApproveFor(offer.step, offer.pricingApproval),
      copy: { offered: copyOffered, blockedReason: shownRecord?.copyBlockedReason ?? flow.copyBlockedReason ?? null },
      salesOrder: { canCreate: salesOrder.canCreate, label: salesOrder.label },
    });
  }, [flow, salesQuotation, shownRecord, offerEnabled, offer.waitingForCosting, offer.loaded, offer.step, offer.pricingApproval, offer.readiness, salesOrder.canCreate, salesOrder.label]);

  return {
    token,
    isSales,
    flow,
    flowState,
    flowError,
    salesQuotation,
    files,
    filesError,
    record: shownRecord,
    setRecord,
    detailReload,
    reloadFlow: loadFlow,
    refreshAll,
    offer,
    offerEnabled,
    salesOrder,
    steps,
  };
}

export type SalesQuotationPageData = ReturnType<typeof useSalesQuotationPage>;
