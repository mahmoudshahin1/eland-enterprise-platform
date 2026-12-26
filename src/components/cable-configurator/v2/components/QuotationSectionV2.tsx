import React, { useState } from 'react';
import { internalOfferReference } from '../../../../domain/quotationDraftNumber';
import { Badge } from '../../../ui/Badge';
import { AlertCircle, CheckCircle2, Download, FileText, MoreHorizontal, RefreshCw } from 'lucide-react';
import { readFlowLockMeta } from '../../../../domain/quotationFlow';
import { salesOfferOwnerBlockedReason } from '../../../../domain/salesOfferOwnerRule';
import { pricingAlarmText } from '../../../../domain/pricingAlarms';
import { MissingDataPriceWarning } from '../../../common/MissingDataPriceWarning';
import {
  approveStepView,
  approveWaitingText,
  freightAtCostLabel,
  groupReasons,
  limitReasonGroups,
  moneyLabel,
  offerFreight,
  offerTotalWithFreight,
  offerOwnerStepBlocked,
  quotationStatusLabel,
  readinessBadgeLabel,
  technicalOfferLabel,
  type ReasonGroup,
} from './quotationSectionSteps';
import { useV2QuotationOffer, type V2QuotationOffer } from './useV2QuotationOffer';
import { SalesPriceTermsPanel } from './SalesPriceTermsPanel';
import { OfferMoreActions } from './QuotationSectionV2More';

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
  /**
   * The offer as the page around the panel holds it (the Sales quotation page, whose header carries the next
   * step). Left out, the panel loads and runs its own.
   */
  offer?: V2QuotationOffer;
  /** The page's header carries the next step (Create draft, Price, Approve pricing, Issue): the panel leaves it out. */
  hideNextStep?: boolean;
}

/** The panel with its own offer (every screen but the Sales quotation page). */
const OwnOfferSection: React.FC<Pick<QuotationSectionV2Props, 'inquiryId' | 'onChanged' | 'commercialMetadata'>> = ({ inquiryId, onChanged, commercialMetadata }) => {
  const offer = useV2QuotationOffer({ inquiryId, flowLock: readFlowLockMeta(commercialMetadata, inquiryId), onChanged });
  return <QuotationSectionV2View offer={offer} />;
};

export const QuotationSectionV2: React.FC<QuotationSectionV2Props> = ({ offer, hideNextStep = false, ...own }) =>
  offer ? <QuotationSectionV2View offer={offer} hideNextStep={hideNextStep} /> : <OwnOfferSection {...own} />;

const QuotationSectionV2View: React.FC<{ offer: V2QuotationOffer; hideNextStep?: boolean }> = ({ offer, hideNextStep = false }) => {
  const { quotation, pricingApproval, pricingAlarm, readiness, loading, error, message, step, waitingForCosting } = offer;
  const [moreOpen, setMoreOpen] = useState(false);
  const [showAllReasons, setShowAllReasons] = useState(false);

  /** A step from the panel; on success the More row closes. */
  const act = async (fn: () => Promise<boolean>) => {
    if (await fn()) setMoreOpen(false);
  };

  if (!offer.signedIn) {
    return (
      <div className="rounded-panel border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        Sign in to manage V2 quotations.
      </div>
    );
  }

  const approveView = approveStepView(step, pricingApproval);
  // B3: Create draft, Price and Issue belong to the quotation's Sales owner or a Sales manager (the server's answer).
  const ownerBlocked = offerOwnerStepBlocked(step, approveView, offer.offerOwner);
  const badge = readiness ? readinessBadgeLabel(step, readiness.ready) : null;
  const blockingGroups = groupReasons(readiness?.blockingReasons ?? []);
  const warningGroups = groupReasons(readiness?.warnings ?? []);
  const blocking = limitReasonGroups(blockingGroups, showAllReasons ? Number.MAX_SAFE_INTEGER : REASONS_SHOWN);
  const warnings = limitReasonGroups(warningGroups, showAllReasons ? Number.MAX_SAFE_INTEGER : REASONS_SHOWN);
  const hiddenReasons = blocking.hidden + warnings.hidden;
  const grandTotal = quotation ? moneyLabel(offerTotalWithFreight(quotation), quotation.currency) : null;
  const freight = quotation ? moneyLabel(offerFreight(quotation), quotation.currency) : null;
  const showTotals = Boolean(quotation && grandTotal && (step === 'APPROVE' || step === 'ISSUE' || step === 'DONE'));
  const technical = quotation ? technicalOfferLabel(quotation.technicalOfferStatus) : null;

  const primaryClass =
    'rounded-panel bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50';
  const secondaryClass =
    'inline-flex items-center gap-1 rounded-panel border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50 disabled:opacity-50';

  return (
    <div className="rounded-panel border border-slate-200 bg-white p-4 shadow-sm" data-testid="v2-quotation-section">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-slate-600" />
          <h3 className="text-sm font-semibold text-slate-900">V2 Quotation</h3>
        </div>
        {!waitingForCosting && (
          <button
            type="button"
            onClick={() => void offer.reload()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-btn border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      {waitingForCosting ? (
        <p className="text-sm text-slate-600" data-testid="v2-quotation-waiting-costing">
          {offer.notSentYet ? NOT_SENT_YET_TEXT : WAITING_FOR_COSTING_TEXT}
        </p>
      ) : (
        <>
          {error && (
            <div className="mb-3 flex items-start gap-2 rounded-panel border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {message && (
            <div role="status" className="mb-3 flex items-start gap-2 rounded-panel border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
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
            <div className="mb-4 rounded-panel border border-slate-100 bg-slate-50 p-3 text-sm">
              <div className="font-medium text-slate-900">{internalOfferReference(quotation)}</div>
              <div className="mt-1 text-xs text-slate-600" data-testid="v2-quotation-status">
                {quotationStatusLabel(quotation, pricingApproval)}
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
                          <td className="py-1 pr-2 text-slate-700">
                            {line.itemDescription}
                            <LineFreightAtCost label={freightAtCostLabel(line.freightAtCost, quotation.currency)} lineNumber={line.lineNumber} />
                          </td>
                          <td className="py-1 text-right tabular-nums text-slate-900">
                            {moneyLabel(line.sellingPrice, quotation.currency) ?? '—'}
                          </td>
                        </tr>
                      ))}
                    {freight && (
                      <tr className="border-t border-slate-200" data-testid="v2-quotation-freight">
                        <td className="py-1 pr-2 text-slate-700" colSpan={2}>Freight</td>
                        <td className="py-1 text-right tabular-nums text-slate-900">{freight}</td>
                      </tr>
                    )}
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

          {/* Sales quotations: the margin and discount Sales enters, for all cables or one. */}
          <SalesPriceTermsPanel offer={offer} blockedReason={salesOfferOwnerBlockedReason(offer.offerOwner)} />

          {/* VIP quotations only (the server's answer): Sales reads it where it prices, approves and issues. */}
          <MissingDataPriceWarning warnings={quotation?.priceWarnings} className="mb-3" />

          {/* D12: this quotation's pricing alarms (none for an Eland VIP inquiry). Shown on the Sales page too: its header approves with the reason typed here. */}
          {pricingAlarm && step !== 'DONE' && (pricingAlarm.hardBlockedLines.length > 0 || pricingAlarm.approvalRequiredLines.length > 0) && (
            <div className="mb-3 rounded-panel border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" data-testid="v2-quotation-pricing-alarms">
              {pricingAlarm.hardBlockedLines.length > 0 && (
                <div className="mb-1">
                  <span className="font-medium">Cannot be approved or issued until fixed: </span>
                  {pricingAlarm.hardBlockedLines
                    .map((l) => `Line ${l.lineNumber}: ${l.codes.map((c) => pricingAlarmText(c, quotation?.currency)).join(' ')}`)
                    .join(' · ')}
                </div>
              )}
              {pricingAlarm.approvalRequiredLines.length > 0 && (
                <div>
                  <span className="font-medium">{pricingAlarm.approved ? 'Approved with a reason: ' : "Needs a Sales manager or Admin's approval before issue: "}</span>
                  {pricingAlarm.approvalRequiredLines
                    .map((l) => `Line ${l.lineNumber}: ${l.codes.map((c) => pricingAlarmText(c, quotation?.currency)).join(' ')}`)
                    .join(' · ')}
                </div>
              )}
              {offer.alarmReasonNeeded && approveView === 'BUTTON' && (
                <div className="mt-2">
                  <label className="mb-1 block font-medium" htmlFor="v2-quotation-alarm-reason">
                    Reason for approving with these alarms (at least 10 characters)
                  </label>
                  <textarea
                    id="v2-quotation-alarm-reason"
                    data-testid="v2-quotation-alarm-reason"
                    value={offer.alarmReason}
                    onChange={(e) => offer.setAlarmReason(e.target.value)}
                    rows={2}
                    className="w-full rounded-field border border-amber-300 p-2 text-xs"
                  />
                </div>
              )}
            </div>
          )}
          {!hideNextStep && ownerBlocked && (
            <p className="mb-2 text-xs text-slate-600" role="note" data-testid="v2-quotation-owner-only">
              {ownerBlocked}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!hideNextStep && step === 'CREATE_DRAFT' && (
              <button
                type="button"
                data-testid="v2-quotation-create"
                disabled={loading || Boolean(ownerBlocked)}
                title={ownerBlocked ?? undefined}
                onClick={() => void act(() => offer.runStep('CREATE_DRAFT'))}
                className={primaryClass}
              >
                Create draft
              </button>
            )}
            {!hideNextStep && approveView === 'REPRICE' && (
              <p className="text-xs text-slate-600" data-testid="v2-quotation-approve-reprice">
                {pricingApproval?.refusedReason}
              </p>
            )}
            {!hideNextStep && (step === 'PRICE' || approveView === 'REPRICE') && (
              <button
                type="button"
                data-testid="v2-quotation-price"
                disabled={loading || Boolean(ownerBlocked)}
                title={ownerBlocked ?? undefined}
                onClick={() => void act(() => offer.runStep('PRICE'))}
                className={primaryClass}
              >
                Price
              </button>
            )}
            {!hideNextStep && approveView === 'WAITING' && (
              <p className="text-xs text-slate-600" data-testid="v2-quotation-approve-waiting">
                {approveWaitingText(pricingApproval)}
              </p>
            )}
            {!hideNextStep && approveView === 'BUTTON' && (
              <button
                type="button"
                data-testid="v2-quotation-approve"
                disabled={loading || offer.alarmReasonMissing || offer.priceTermsChanged}
                onClick={() => void act(() => offer.runStep('APPROVE'))}
                className={primaryClass}
              >
                {V2_QUOTATION_APPROVE_PRICING_LABEL}
              </button>
            )}
            {!hideNextStep && step === 'ISSUE' && (
              <button
                type="button"
                data-testid="v2-quotation-issue"
                disabled={loading || !readiness?.ready || Boolean(ownerBlocked) || offer.priceTermsChanged}
                title={ownerBlocked ?? undefined}
                onClick={() => void act(() => offer.runStep('ISSUE'))}
                className="rounded-btn bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Issue
              </button>
            )}
            {step === 'DONE' && (
              <button type="button" disabled={loading} onClick={() => void offer.download(false)} className={secondaryClass}>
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
                className="inline-flex items-center gap-1 rounded-btn border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              >
                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                More
              </button>
            )}
          </div>

          {quotation && step !== 'DONE' && moreOpen && (
            <OfferMoreActions offer={offer} buttonClass={secondaryClass} onDone={() => setMoreOpen(false)} />
          )}
        </>
      )}
    </div>
  );
};

/** Why a line's price is higher: the costed freight it carries at cost (staff screens only). */
const LineFreightAtCost: React.FC<{ label: string | null; lineNumber: number }> = ({ label, lineNumber }) =>
  label ? (
    <div className="text-[11px] text-slate-500" data-testid={`v2-quotation-line-freight-${lineNumber}`}>
      {label}
    </div>
  ) : null;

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
