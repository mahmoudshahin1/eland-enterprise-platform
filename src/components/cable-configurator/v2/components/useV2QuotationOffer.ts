import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../../context/AuthContext';
import { offerFileStem, realQuotationNumber } from '../../../../domain/quotationDraftNumber';
import {
  approveV2Quotation,
  createV2QuotationDraft,
  fetchV2Quotation,
  fetchV2QuotationDocument,
  fetchV2QuotationReadiness,
  issueV2Quotation,
  priceV2Quotation,
  returnV2Quotation,
  reviseV2Quotation,
  type V2OfferOwnerDto,
  type V2PricingAlarmDto,
  type V2PricingApprovalDto,
  type V2QuotationDto,
  type V2QuotationReadinessDto,
} from '../../../../services/v2QuotationApiService';
import { readPriceTermsDraft, savedPriceTermsDraft, type PriceTermsDraft } from '../../../../domain/salesPriceTerms';
import { quotationNextStep, readinessStageFor, type QuotationNextStep } from './quotationSectionSteps';

/** The version's place on the Technical Office path (its flow lock), or null for a version never on it. */
export interface OfferFlowLock {
  stage: string;
  toStatus: string;
}

/** The offer is made only after Costing done (the Technical Office released it and Costing finished). */
export function offerWaitsForCosting(lock: OfferFlowLock | null): boolean {
  // Same rule as flowCostingDone (src/domain/quotationFlow.ts), on the two fields the offer needs.
  return Boolean(lock && !(lock.toStatus === 'RELEASED' && lock.stage !== 'COSTING'));
}

export interface V2QuotationOffer {
  inquiryId: string;
  /** On the path and Costing not done: the panel shows one line instead of its actions. */
  waitingForCosting: boolean;
  /** The version was never sent (waiting for the Technical Office, not for Costing). */
  notSentYet: boolean;
  quotation: V2QuotationDto | null;
  /** The server's answer on who approves the pricing (D2, B4); null on older servers. */
  pricingApproval: V2PricingApprovalDto | null;
  /** D12: this quotation's pricing alarms in plain words, and whether a stored approval still covers them. */
  pricingAlarm: V2PricingAlarmDto | null;
  /** B3: the server's answer on who creates, prices and issues the offer (the Sales owner or a Sales manager). */
  offerOwner: V2OfferOwnerDto | null;
  /** The quotation was read at least once for this version (until then the next step is not known). */
  loaded: boolean;
  readiness: V2QuotationReadinessDto | null;
  step: QuotationNextStep;
  loading: boolean;
  error: string | null;
  message: string | null;
  signedIn: boolean;
  reload: () => Promise<void>;
  /** The quotation has alarms that need a Sales manager's approval, not covered by one yet: approving needs a reason. */
  alarmReasonNeeded: boolean;
  /** The reason as typed in the panel (kept here, so a button outside the panel sends it too). */
  alarmReason: string;
  setAlarmReason: (reason: string) => void;
  /** Approving now would be refused for want of a reason of at least ALARM_REASON_MIN characters. */
  alarmReasonMissing: boolean;
  /** The margin and discount boxes (Sales quotations only); null when there is nothing to enter them on. */
  priceTerms: PriceTermsDraft | null;
  setPriceTerms: (draft: PriceTermsDraft) => void;
  /** The boxes were changed since the last Price: the prices shown do not use them yet. */
  priceTermsChanged: boolean;
  /** The next step (Create draft, Price, Approve pricing, Issue); resolves true when it went through. */
  runStep: (step: Exclude<QuotationNextStep, 'DONE'>) => Promise<boolean>;
  priceAgain: () => Promise<boolean>;
  returnQuotation: (reason: string) => Promise<boolean>;
  revise: () => Promise<boolean>;
  download: (draft: boolean) => Promise<void>;
}

/** The shortest reason the server accepts for approving pricing with alarms. */
const ALARM_REASON_MIN = 10;

const STEP_DONE: Record<Exclude<QuotationNextStep, 'DONE'>, string> = {
  CREATE_DRAFT: 'Draft created.',
  PRICE: 'Priced.',
  APPROVE: 'Pricing approved.',
  ISSUE: 'Quotation issued.',
};

/**
 * The staff V2 offer of one version: its quotation, the readiness of its next step, and the steps. One hook feeds
 * the offer panel (QuotationSectionV2) and, on the Sales quotation page, the header's next-step button, so both
 * always show the same state and nothing is pressed twice.
 */
export function useV2QuotationOffer(options: {
  inquiryId: string;
  flowLock: OfferFlowLock | null;
  /** False while the screen does not need the offer (nothing is fetched). */
  enabled?: boolean;
  /** Called after a step succeeds, so the surrounding screen can refresh its own copy. */
  onChanged?: () => void | Promise<void>;
}): V2QuotationOffer {
  const { inquiryId, flowLock, enabled = true, onChanged } = options;
  const { jwtToken } = useAuth();
  const waitingForCosting = offerWaitsForCosting(flowLock);
  const notSentYet = flowLock?.toStatus === 'NOT_SENT';
  const [readiness, setReadiness] = useState<V2QuotationReadinessDto | null>(null);
  const [quotation, setQuotation] = useState<V2QuotationDto | null>(null);
  const [pricingApproval, setPricingApproval] = useState<V2PricingApprovalDto | null>(null);
  const [pricingAlarm, setPricingAlarm] = useState<V2PricingAlarmDto | null>(null);
  const [offerOwner, setOfferOwner] = useState<V2OfferOwnerDto | null>(null);
  const [alarmReason, setAlarmReason] = useState('');
  // What was typed since the last Price; null = the boxes show what is saved.
  const [typedTerms, setTypedTerms] = useState<PriceTermsDraft | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Another version or another place on the path: start clean.
  useEffect(() => {
    setQuotation(null);
    setPricingApproval(null);
    setPricingAlarm(null);
    setOfferOwner(null);
    setAlarmReason('');
    setTypedTerms(null);
    setLoaded(false);
    setReadiness(null);
    setError(null);
    setMessage(null);
  }, [inquiryId]);

  const reload = useCallback(async () => {
    if (!jwtToken || !inquiryId || waitingForCosting || !enabled) return;
    setLoading(true);
    setError(null);
    try {
      // The quotation first: readiness is asked for the next step only (no Issue reasons before a draft exists).
      const loadedOffer = await fetchV2Quotation(jwtToken, inquiryId);
      const q = loadedOffer.quotation;
      // Shown at once, so a readiness failure does not hide an existing draft.
      setQuotation(q);
      setPricingApproval(loadedOffer.pricingApproval ?? null);
      setPricingAlarm(loadedOffer.pricingAlarm ?? null);
      setOfferOwner(loadedOffer.offerOwner ?? null);
      setLoaded(true);
      const stage = readinessStageFor(quotationNextStep(q));
      try {
        setReadiness(stage ? await fetchV2QuotationReadiness(jwtToken, inquiryId, stage) : null);
      } catch (err) {
        setReadiness(null);
        throw err;
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [jwtToken, inquiryId, waitingForCosting, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const run = async (doneMessage: string, fn: (token: string) => Promise<unknown>): Promise<boolean> => {
    if (!jwtToken) return false;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      await fn(jwtToken);
      setMessage(doneMessage);
      await reload();
      await onChanged?.();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setLoading(false);
    }
  };

  const termsApply = Boolean(quotation && pricingApproval?.applies);
  const savedTerms = quotation && termsApply ? savedPriceTermsDraft(quotation) : null;
  const price = async (token: string) => {
    if (!quotation || !typedTerms) return priceV2Quotation(token, inquiryId);
    const read = readPriceTermsDraft(typedTerms, quotation.lines);
    if ('error' in read) throw new Error(read.error);
    const priced = await priceV2Quotation(token, inquiryId, { terms: read.terms });
    setTypedTerms(null);
    return priced;
  };

  const runStep = (step: Exclude<QuotationNextStep, 'DONE'>) =>
    run(STEP_DONE[step], (token) => {
      if (step === 'CREATE_DRAFT') return createV2QuotationDraft(token, inquiryId);
      if (step === 'PRICE') return price(token);
      if (step === 'APPROVE') return approveV2Quotation(token, inquiryId, { alarmApprovalReason: alarmReason.trim() || undefined });
      return issueV2Quotation(token, inquiryId);
    });

  const download = async (draft: boolean) => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const blob = await fetchV2QuotationDocument(jwtToken, inquiryId, { draft });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      const realNumber = realQuotationNumber(quotation);
      anchor.download = realNumber
        ? `${draft ? 'DRAFT-' : ''}${realNumber}-REV${quotation?.versionNo ?? 0}.pdf`
        : `${offerFileStem(quotation, inquiryId)}.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commercial offer download failed.');
    } finally {
      setLoading(false);
    }
  };

  // A cable with no cost cannot be approved whatever the reason: no reason is asked until it is fixed.
  const alarmReasonNeeded = !pricingAlarm?.hardBlockedLines.length && Boolean(pricingAlarm?.approvalRequiredLines.length) && pricingAlarm?.approved === false;

  return {
    inquiryId,
    priceTerms: typedTerms ?? savedTerms,
    setPriceTerms: setTypedTerms,
    priceTermsChanged: Boolean(typedTerms && savedTerms && JSON.stringify(typedTerms) !== JSON.stringify(savedTerms)),
    alarmReasonNeeded,
    alarmReason,
    setAlarmReason,
    alarmReasonMissing: alarmReasonNeeded && alarmReason.trim().length < ALARM_REASON_MIN,
    waitingForCosting,
    notSentYet,
    quotation,
    pricingApproval,
    pricingAlarm,
    offerOwner,
    loaded,
    readiness,
    step: quotationNextStep(quotation),
    loading,
    error,
    message,
    signedIn: Boolean(jwtToken),
    reload,
    runStep,
    priceAgain: () => run('Priced again.', price),
    returnQuotation: (reason: string) => run('Returned.', (token) => returnV2Quotation(token, inquiryId, reason)),
    revise: () => run('Revised.', (token) => reviseV2Quotation(token, inquiryId)),
    download,
  };
}
