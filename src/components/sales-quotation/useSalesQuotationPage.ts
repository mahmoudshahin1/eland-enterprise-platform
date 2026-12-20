import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HttpError } from '../../api/httpClient';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { flowActorRoles } from '../../domain/quotationFlow';
import { isSalesPathQuotation, salesCostingDone, salesQuotationSteps, userRoleCodes, type SalesSteps } from '../../domain/salesQuotationPage';
import { seesCustomerReplyLoadError } from '../../domain/customerDecisionOnBehalf';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { flowErrorMessage, quotationFlowApi, type QuotationFlowDetail, type QuotationFile } from '../../services/quotationFlowApiService';
import { useV2QuotationOffer } from '../cable-configurator/v2/components/useV2QuotationOffer';
import { approveStepView, approveWaitingText } from '../cable-configurator/v2/components/quotationSectionSteps';
import { salesOfferOwnerBlockedReason } from '../../domain/salesOfferOwnerRule';
import { useCreateSalesOrder } from '../inquiry-quotation/useCreateSalesOrder';
import type { SalesPageRecord } from '../inquiry-quotation/salesPageEmbed';
import { useCustomerReply } from './useCustomerReply';

/** The Approve pricing step for this user (D2), with the line the header shows when it is not the button. */
function offerApproveFor(step: Parameters<typeof approveStepView>[0], approval: Parameters<typeof approveStepView>[1]) {
  const view = approveStepView(step, approval);
  if (view === 'WAITING') return { view, text: approveWaitingText(approval) };
  if (view === 'REPRICE') return { view, text: approval?.refusedReason ?? null };
  return { view, text: null };
}

/** A 404 (NOT_FOUND) answer: the quotation cannot be opened by trying again. */
export function isNotFound(err: unknown): boolean {
  return err instanceof HttpError && (err.status === 404 || err.code === 'NOT_FOUND');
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
  /** The quotation does not exist (or is not this user's to see): a retry would not open it. */
  const [flowNotFound, setFlowNotFound] = useState(false);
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
      setFlowNotFound(false);
      setFlowState('ready');
    } catch (e) {
      if (seq !== flowSeq.current) return;
      setFlowError(flowErrorMessage(e, 'This quotation could not be opened.'));
      setFlowNotFound(isNotFound(e));
      setFlowState((s) => (s === 'ready' ? s : 'error'));
    }
  }, [token, inquiryId]);

  // Another version opened: start clean, then load it.
  useEffect(() => {
    setFlow(null);
    setFlowState('loading');
    setFlowError(null);
    setFlowNotFound(false);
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

  /** Tries to open the quotation again after its first load failed. */
  const retryFlow = useCallback(async () => {
    setFlowState('loading');
    setFlowError(null);
    await loadFlow();
  }, [loadFlow]);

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
  const salesOrder = useCreateSalesOrder({
    inquiry: shownRecord?.inquiry ?? null,
    jwtToken,
    isCustomer: false,
    onCreated: refreshAll,
    // B3: the offer's read already says who may act; without the offer the hook asks the server itself.
    ownerView: offerEnabled ? offer.offerOwner : undefined,
  });
  // B2: the customer's reply to the issued offer (asked of the server once Costing is done; it says what is allowed).
  const customerReply = useCustomerReply({
    token,
    inquiryId,
    enabled: Boolean(salesQuotation && flow?.isCurrent && flow && salesCostingDone(flow)),
    reloadSignal: detailReload,
    onChanged: refreshAll,
  });
  const reloadReply = customerReply.reload;
  /** A failed load of the reply is said, in one line, to the Sales owner and Sales managers. */
  const customerReplyLoadError =
    customerReply.loadError &&
    seesCustomerReplyLoadError({ userId: currentUser?.id, salesOwnerUserId: flow?.salesOwner?.userId, roles: userRoleCodes(currentUser) })
      ? customerReply.loadError
      : null;

  // Live refresh (item 8): changes by others to this quotation reload the path; the detail follows its own topic.
  useLiveRefresh(
    [liveTopics.quotation(inquiryId)],
    () => {
      void loadFlow();
      void reloadReply();
    },
    { enabled: Boolean(token) && salesQuotation }
  );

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
      salesOrder: { canCreate: salesOrder.canCreate, label: salesOrder.label, blockedReason: salesOrder.blockedReason },
      offerOwnerBlocked: salesOfferOwnerBlockedReason(offer.offerOwner),
      customerReply: customerReply.state,
    });
  }, [
    flow,
    salesQuotation,
    shownRecord,
    offerEnabled,
    offer.waitingForCosting,
    offer.loaded,
    offer.step,
    offer.pricingApproval,
    offer.offerOwner,
    offer.readiness,
    salesOrder.canCreate,
    salesOrder.label,
    salesOrder.blockedReason,
    customerReply.state,
  ]);

  return {
    token,
    isSales,
    flow,
    flowState,
    flowError,
    flowNotFound,
    salesQuotation,
    files,
    filesError,
    record: shownRecord,
    setRecord,
    detailReload,
    reloadFlow: loadFlow,
    retryFlow,
    refreshAll,
    offer,
    offerEnabled,
    salesOrder,
    customerReply,
    customerReplyLoadError,
    steps,
  };
}

export type SalesQuotationPageData = ReturnType<typeof useSalesQuotationPage>;
