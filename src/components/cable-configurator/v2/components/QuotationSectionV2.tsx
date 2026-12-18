import React, { useCallback, useEffect, useState } from 'react';
import { internalOfferReference, offerFileStem, realQuotationNumber } from '../../../../domain/quotationDraftNumber';
import { useAuth } from '../../../../context/AuthContext';
import {
  approveV2Quotation,
  createV2QuotationDraft,
  fetchV2Quotation,
  fetchV2QuotationReadiness,
  issueV2Quotation,
  priceV2Quotation,
  returnV2Quotation,
  reviseV2Quotation,
  fetchV2QuotationDocument,
  type V2PricingApprovalDto,
  type V2QuotationDto,
  type V2QuotationReadinessDto,
} from '../../../../services/v2QuotationApiService';
import { WAITING_FOR_SALES_MANAGER_TEXT } from '../../../../domain/salesPricingApproval';
import { Badge } from '../../../ui/Badge';
import { AlertCircle, CheckCircle2, Download, FileText, MoreHorizontal, RefreshCw } from 'lucide-react';
import { flowCostingDone, readFlowLockMeta } from '../../../../domain/quotationFlow';
import {
  approveStepView,
  groupReasons,
  limitReasonGroups,
  moneyLabel,
  quotationNextStep,
  quotationStatusLabel,
  readinessBadgeLabel,
  readinessStageFor,
  technicalOfferLabel,
  type ReasonGroup,
} from './quotationSectionSteps';

export const V2_QUOTATION_APPROVE_PRICING_LABEL = 'Approve pricing';
export const WAITING_FOR_COSTING_TEXT = 'Sales can create the offer after Costing finishes.';
/** The version is not sent yet (for example a new copy, or one with only a question for Costing). */
export const NOT_SENT_YET_TEXT = 'Send it to the Technical Office first. Sales makes the offer after Costing finishes.';
/** Readiness reasons shown before "+N more". */
const REASONS_SHOWN = 3;

interface QuotationSectionV2Props {
  inquiryId: string;
  /** Called after a quotation action succeeds, so the surrounding screen can refresh its own copy. */
  onChanged?: () => void | Promise<void>;
  /**
   * The inquiry version's commercialMetadata, when the screen has it. On the Technical Office path the offer is
   * made only after Costing done, so until then the panel shows one line instead of its actions.
   */
  commercialMetadata?: unknown;
}

export const QuotationSectionV2: React.FC<QuotationSectionV2Props> = ({ inquiryId, onChanged, commercialMetadata }) => {
  const { jwtToken } = useAuth();
  const flowLock = readFlowLockMeta(commercialMetadata, inquiryId);
  const waitingForCosting = Boolean(flowLock && !flowCostingDone(flowLock));
  const [readiness, setReadiness] = useState<V2QuotationReadinessDto | null>(null);
  const [quotation, setQuotation] = useState<V2QuotationDto | null>(null);
  const [pricingApproval, setPricingApproval] = useState<V2PricingApprovalDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnOpen, setReturnOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [showAllReasons, setShowAllReasons] = useState(false);

  const downloadOffer = async (draft: boolean) => {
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


  const reload = useCallback(async () => {
    if (!jwtToken || !inquiryId || waitingForCosting) return;
    setLoading(true);
    setError(null);
    try {
      // The quotation first: readiness is asked for the next step only (no Issue reasons before a draft exists).
      const loaded = await fetchV2Quotation(jwtToken, inquiryId);
      const q = loaded.quotation;
      // Shown at once, so a readiness failure does not hide an existing draft.
      setQuotation(q);
      setPricingApproval(loaded.pricingApproval ?? null);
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
  }, [jwtToken, inquiryId, waitingForCosting]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const runAction = async (doneMessage: string, fn: () => Promise<void>) => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
      setMessage(doneMessage);
      setReturnOpen(false);
      setMoreOpen(false);
      await reload();
      await onChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  if (!jwtToken) {
    return (
      <div className="rounded-none border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        Sign in to manage V2 quotations.
      </div>
    );
  }

  const step = quotationNextStep(quotation);
  const approveView = approveStepView(step, pricingApproval);
  const badge = readiness ? readinessBadgeLabel(step, readiness.ready) : null;
  const blockingGroups = groupReasons(readiness?.blockingReasons ?? []);
  const warningGroups = groupReasons(readiness?.warnings ?? []);
  const blocking = limitReasonGroups(blockingGroups, showAllReasons ? Number.MAX_SAFE_INTEGER : REASONS_SHOWN);
  const warnings = limitReasonGroups(warningGroups, showAllReasons ? Number.MAX_SAFE_INTEGER : REASONS_SHOWN);
  const hiddenReasons = blocking.hidden + warnings.hidden;
  const grandTotal = quotation ? moneyLabel(quotation.sellingPrice, quotation.currency) : null;
  const showTotals = Boolean(quotation && grandTotal && (step === 'APPROVE' || step === 'ISSUE' || step === 'DONE'));
  const technical = quotation ? technicalOfferLabel(quotation.technicalOfferStatus) : null;

  const primaryClass =
    'rounded-none bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50';
  const secondaryClass =
    'inline-flex items-center gap-1 rounded-none border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50 disabled:opacity-50';

  return (
    <div className="rounded-none border border-slate-200 bg-white p-4 shadow-sm" data-testid="v2-quotation-section">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-slate-600" />
          <h3 className="text-sm font-semibold text-slate-900">V2 Quotation</h3>
        </div>
        {!waitingForCosting && (
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-none border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      {waitingForCosting ? (
        <p className="text-sm text-slate-600" data-testid="v2-quotation-waiting-costing">
          {flowLock?.toStatus === 'NOT_SENT' ? NOT_SENT_YET_TEXT : WAITING_FOR_COSTING_TEXT}
        </p>
      ) : (
        <>
          {error && (
            <div className="mb-3 flex items-start gap-2 rounded-none border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {message && (
            <div role="status" className="mb-3 flex items-start gap-2 rounded-none border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}

          {readiness && badge && (
            <div className="mb-4 space-y-2" data-testid="v2-quotation-readiness">
              <Badge tone={readiness.ready ? 'success' : 'warning'}>{badge}</Badge>
              {blocking.shown.length > 0 && <ReasonGroups groups={blocking.shown} className="text-red-700" />}
              {warnings.shown.length > 0 && <ReasonGroups groups={warnings.shown} className="text-amber-700" />}
              {(hiddenReasons > 0 || showAllReasons) && (blockingGroups.length > 0 || warningGroups.length > 0) && (
                <button
                  type="button"
                  className="text-xs font-medium text-blue-700 hover:underline"
                  aria-expanded={showAllReasons}
                  onClick={() => setShowAllReasons((v) => !v)}
                >
                  {showAllReasons ? 'Show less' : `+${hiddenReasons} more`}
                </button>
              )}
            </div>
          )}

          {quotation ? (
            <div className="mb-4 rounded-none border border-slate-100 bg-slate-50 p-3 text-sm">
              <div className="font-medium text-slate-900">{internalOfferReference(quotation)}</div>
              <div className="mt-1 text-xs text-slate-600" data-testid="v2-quotation-status">
                {quotationStatusLabel(quotation)}
                {technical ? ` · ${technical}` : ''}
                {quotation.commercialOfferStatus === 'RETURNED' ? ' · Returned' : ''}
              </div>
              {quotation.quotationReturnReason ? (
                <div className="mt-1 text-xs text-amber-800">Return reason: {quotation.quotationReturnReason}</div>
              ) : null}
              {quotation.validUntil && (
                <div className="text-xs text-slate-500">Valid until {new Date(quotation.validUntil).toLocaleDateString()}</div>
              )}
              {showTotals && (
                <table className="mt-2 w-full text-xs" data-testid="v2-quotation-totals">
                  <tbody>
                    {[...quotation.lines]
                      .sort((a, b) => a.lineNumber - b.lineNumber)
                      .map((line) => (
                        <tr key={line.id} className="border-t border-slate-200">
                          <td className="py-1 pr-2 text-slate-500">Line {line.lineNumber}</td>
                          <td className="py-1 pr-2 text-slate-700">{line.itemDescription}</td>
                          <td className="py-1 text-right tabular-nums text-slate-900">
                            {moneyLabel(line.sellingPrice, quotation.currency) ?? '—'}
                          </td>
                        </tr>
                      ))}
                    <tr className="border-t border-slate-300 font-semibold">
                      <td className="py-1 pr-2 text-slate-900" colSpan={2}>
                        Grand total
                      </td>
                      <td className="py-1 text-right tabular-nums text-slate-900">{grandTotal}</td>
                    </tr>
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <p className="mb-4 text-sm text-slate-600">No quotation draft yet.</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {step === 'CREATE_DRAFT' && (
              <button
                type="button"
                data-testid="v2-quotation-create"
                disabled={loading}
                onClick={() => void runAction('Draft created.', () => createV2QuotationDraft(jwtToken, inquiryId).then(() => undefined))}
                className={primaryClass}
              >
                Create draft
              </button>
            )}
            {approveView === 'REPRICE' && (
              <p className="text-xs text-slate-600" data-testid="v2-quotation-approve-reprice">
                {pricingApproval?.refusedReason}
              </p>
            )}
            {(step === 'PRICE' || approveView === 'REPRICE') && (
              <button
                type="button"
                data-testid="v2-quotation-price"
                disabled={loading}
                onClick={() => void runAction('Priced.', () => priceV2Quotation(jwtToken, inquiryId).then(() => undefined))}
                className={primaryClass}
              >
                Price
              </button>
            )}
            {approveView === 'WAITING' && (
              <p className="text-xs text-slate-600" data-testid="v2-quotation-approve-waiting" title={pricingApproval?.refusedReason ?? undefined}>
                {WAITING_FOR_SALES_MANAGER_TEXT}
              </p>
            )}
            {approveView === 'BUTTON' && (
              <button
                type="button"
                data-testid="v2-quotation-approve"
                disabled={loading}
                onClick={() => void runAction('Pricing approved.', () => approveV2Quotation(jwtToken, inquiryId).then(() => undefined))}
                className={primaryClass}
              >
                {V2_QUOTATION_APPROVE_PRICING_LABEL}
              </button>
            )}
            {step === 'ISSUE' && (
              <button
                type="button"
                data-testid="v2-quotation-issue"
                disabled={loading || !readiness?.ready}
                onClick={() => void runAction('Quotation issued.', () => issueV2Quotation(jwtToken, inquiryId).then(() => undefined))}
                className="rounded-none bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Issue
              </button>
            )}
            {step === 'DONE' && (
              <button type="button" disabled={loading} onClick={() => void downloadOffer(false)} className={secondaryClass}>
                <Download className="h-3.5 w-3.5" />
                Export Final Commercial Offer PDF
              </button>
            )}
            {quotation && step !== 'DONE' && (
              <button
                type="button"
                data-testid="v2-quotation-more"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-none border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              >
                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                More
              </button>
            )}
          </div>

          {quotation && step !== 'DONE' && moreOpen && (
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2" data-testid="v2-quotation-more-actions">
              {(step === 'APPROVE' || step === 'ISSUE') && (
                <button
                  type="button"
                  data-testid="v2-quotation-reprice"
                  disabled={loading}
                  onClick={() => void runAction('Priced again.', () => priceV2Quotation(jwtToken, inquiryId).then(() => undefined))}
                  className={secondaryClass}
                >
                  Price again
                </button>
              )}
              <button
                type="button"
                data-testid="v2-quotation-return"
                disabled={loading}
                aria-expanded={returnOpen}
                onClick={() => setReturnOpen((v) => !v)}
                className="rounded-none border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                Return
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void runAction('Revised.', () => reviseV2Quotation(jwtToken, inquiryId).then(() => undefined))}
                className={secondaryClass}
              >
                Revise
              </button>
              <button type="button" disabled={loading} onClick={() => void downloadOffer(true)} className={secondaryClass}>
                <Download className="h-3.5 w-3.5" />
                Export Commercial Offer PDF
              </button>
            </div>
          )}

          {quotation && step !== 'DONE' && moreOpen && returnOpen && (
            <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="v2-quotation-return-box">
              <label className="inline-flex items-center gap-1">
                <span className="sr-only">Return reason</span>
                <input
                  type="text"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Why is it returned? (required)"
                  className="w-64 rounded-none border border-slate-300 px-2 py-1.5 text-xs"
                />
              </label>
              <button
                type="button"
                disabled={loading || !returnReason.trim()}
                onClick={() =>
                  void runAction('Returned.', async () => {
                    await returnV2Quotation(jwtToken, inquiryId, returnReason);
                    setReturnReason('');
                  })
                }
                className="rounded-none bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
              >
                Return quotation
              </button>
              <button type="button" onClick={() => setReturnOpen(false)} className="px-2 py-1.5 text-xs text-slate-600 hover:underline">
                Cancel
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const ReasonGroups: React.FC<{ groups: ReasonGroup[]; className: string }> = ({ groups, className }) => (
  <div className={`space-y-1 text-xs ${className}`}>
    {groups.map((g) => (
      <div key={g.title ?? 'all'}>
        {g.title && <p className="font-semibold">{g.title}</p>}
        <ul className="list-disc space-y-0.5 pl-5">
          {g.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </div>
    ))}
  </div>
);
