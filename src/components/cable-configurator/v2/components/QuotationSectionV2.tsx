import React, { useState } from 'react';
import { internalOfferReference } from '../../../../domain/quotationDraftNumber';
import { Badge } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { Field, Textarea } from '../../../ui/Form';
import { AlertCircle, CheckCircle2, Download, MoreHorizontal, RefreshCw } from 'lucide-react';
import { readFlowLockMeta } from '../../../../domain/quotationFlow';
import { salesOfferOwnerBlockedReason } from '../../../../domain/salesOfferOwnerRule';
import { MissingDataPriceWarning } from '../../../common/MissingDataPriceWarning';
import {
  approveStepView,
  approveWaitingText,
  groupReasons,
  limitReasonGroups,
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
import { BeforeYouIssueCard, PriceSummaryCard } from './OfferSideCards';
import { alarmLineTexts, offerChecklist } from './offerChecklist';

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
      <div className="rounded-panel border border-warning-100 bg-near-tint p-4 text-[14px] text-near">
        Sign in to manage V2 quotations.
      </div>
    );
  }

  const approveView = approveStepView(step, pricingApproval);
  // B3: Create draft, Price and Issue belong to the quotation's Sales owner or a Sales manager (the server's answer).
  const ownerBlocked = offerOwnerStepBlocked(step, approveView, offer.offerOwner);
  // A Sales quotation on its own page, or wherever the server says the Sales rules apply. A VIP inquiry has neither.
  const salesQuotation = hideNextStep || pricingApproval?.applies === true;
  const title = salesQuotation ? 'Offer' : 'V2 Quotation';
  if (waitingForCosting) {
    return (
      <Card title={title} data-testid="v2-quotation-section">
        <p className="text-[14px] text-muted" data-testid="v2-quotation-waiting-costing">
          {offer.notSentYet ? NOT_SENT_YET_TEXT : WAITING_FOR_COSTING_TEXT}
        </p>
      </Card>
    );
  }

  const badge = readiness ? readinessBadgeLabel(step, readiness.ready) : null;
  const blockingGroups = groupReasons(readiness?.blockingReasons ?? []);
  const warningGroups = groupReasons(readiness?.warnings ?? []);
  const blocking = limitReasonGroups(blockingGroups, showAllReasons ? Number.MAX_SAFE_INTEGER : REASONS_SHOWN);
  const warnings = limitReasonGroups(warningGroups, showAllReasons ? Number.MAX_SAFE_INTEGER : REASONS_SHOWN);
  const hiddenReasons = blocking.hidden + warnings.hidden;
  const showTotals = Boolean(quotation && offerTotalWithFreight(quotation) !== null && (step === 'APPROVE' || step === 'ISSUE' || step === 'DONE'));
  const checklist = salesQuotation && offer.loaded ? offerChecklist(offer) : [];
  const hasSide = showTotals || checklist.length > 0;
  const technical = quotation ? technicalOfferLabel(quotation.technicalOfferStatus) : null;
  const returned = quotation?.commercialOfferStatus === 'RETURNED';

  return (
    <div className={`grid items-start gap-[18px] ${hasSide ? 'xl:grid-cols-[minmax(0,1fr)_330px]' : ''}`} data-testid="v2-quotation-section">
      <div className="min-w-0 space-y-[18px]">
        {error && (
          <div className="flex items-start gap-2 rounded-panel border border-red-200 bg-error-50 px-[18px] py-3 text-[14px] text-error-600">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}
        {message && (
          <div role="status" className="flex items-start gap-2 rounded-panel border border-success-100 bg-success-50 px-[18px] py-3 text-[14px] text-success-700">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{message}</span>
          </div>
        )}

        {/* VIP quotations only (the server's answer): Sales reads it before the button that prices, approves or issues. */}
        <MissingDataPriceWarning warnings={quotation?.priceWarnings} />

        <Card
          title={title}
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="tertiary" size="sm" onClick={() => void offer.reload()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
                Refresh
              </Button>
              {!hideNextStep && step === 'CREATE_DRAFT' && (
                <Button size="sm" data-testid="v2-quotation-create" disabled={loading || Boolean(ownerBlocked)} title={ownerBlocked ?? undefined} onClick={() => void act(() => offer.runStep('CREATE_DRAFT'))}>
                  Create draft
                </Button>
              )}
              {!hideNextStep && (step === 'PRICE' || approveView === 'REPRICE') && (
                <Button size="sm" data-testid="v2-quotation-price" disabled={loading || Boolean(ownerBlocked)} title={ownerBlocked ?? undefined} onClick={() => void act(() => offer.runStep('PRICE'))}>
                  Price
                </Button>
              )}
              {!hideNextStep && approveView === 'BUTTON' && (
                <Button size="sm" data-testid="v2-quotation-approve" disabled={loading || offer.alarmReasonMissing || offer.priceTermsChanged} onClick={() => void act(() => offer.runStep('APPROVE'))}>
                  {V2_QUOTATION_APPROVE_PRICING_LABEL}
                </Button>
              )}
              {!hideNextStep && step === 'ISSUE' && (
                <Button
                  size="sm"
                  data-testid="v2-quotation-issue"
                  disabled={loading || !readiness?.ready || Boolean(ownerBlocked) || offer.priceTermsChanged}
                  title={ownerBlocked ?? undefined}
                  onClick={() => void act(() => offer.runStep('ISSUE'))}
                >
                  Issue
                </Button>
              )}
              {step === 'DONE' && (
                <Button variant="secondary" size="sm" disabled={loading} onClick={() => void offer.download(false)} leadingIcon={Download}>
                  Export Final Commercial Offer PDF
                </Button>
              )}
              {quotation && step !== 'DONE' && (
                <Button variant="secondary" size="sm" data-testid="v2-quotation-more" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)} leadingIcon={MoreHorizontal}>
                  More
                </Button>
              )}
            </div>
          }
        >
          <div className="space-y-3 text-[14px]">
            {quotation && step !== 'DONE' && moreOpen && <OfferMoreActions offer={offer} onDone={() => setMoreOpen(false)} />}
            {!hideNextStep && ownerBlocked && (
              <p className="text-[13px] text-muted" role="note" data-testid="v2-quotation-owner-only">
                {ownerBlocked}
              </p>
            )}
            {!hideNextStep && approveView === 'REPRICE' && (
              <p className="text-ink" data-testid="v2-quotation-approve-reprice">
                {pricingApproval?.refusedReason}
              </p>
            )}
            {!hideNextStep && approveView === 'WAITING' && (
              <p className="text-ink" data-testid="v2-quotation-approve-waiting">
                {approveWaitingText(pricingApproval)}
              </p>
            )}
            {quotation ? (
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                <Fact label="Offer">{internalOfferReference(quotation)}</Fact>
                <Fact label="Status" testId="v2-quotation-status">
                  {quotationStatusLabel(quotation, pricingApproval)}
                  {technical ? ` · ${technical}` : ''}
                  {returned ? ' · Returned' : ''}
                </Fact>
                {quotation.validUntil && <Fact label="Valid until">{new Date(quotation.validUntil).toLocaleDateString('en-GB')}</Fact>}
                {quotation.quotationReturnReason ? (
                  <div className="min-w-0 break-words sm:col-span-2">
                    <dt className="text-[13px] text-muted">Return reason</dt>
                    <dd className="mt-0.5 font-semibold text-returned">{quotation.quotationReturnReason}</dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="text-muted">No quotation draft yet.</p>
            )}
            {readiness && badge && (
              <div className="space-y-2 border-t border-line pt-3" data-testid="v2-quotation-readiness">
                <Badge tone={readiness.ready ? 'success' : 'warning'}>{badge}</Badge>
                {blocking.shown.length > 0 && <ReasonGroups groups={blocking.shown} className="text-error-600" />}
                {warnings.shown.length > 0 && <ReasonGroups groups={warnings.shown} className="text-near" />}
                {(hiddenReasons > 0 || showAllReasons) && (blockingGroups.length > 0 || warningGroups.length > 0) && (
                  <button type="button" className="eq-link text-[13px]" aria-expanded={showAllReasons} onClick={() => setShowAllReasons((v) => !v)}>
                    {showAllReasons ? 'Show less' : `+${hiddenReasons} more`}
                  </button>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* D12: this quotation's pricing alarms (none for an Eland VIP inquiry). Shown on the Sales page too: its header approves with the reason typed here. */}
        {pricingAlarm && step !== 'DONE' && (pricingAlarm.hardBlockedLines.length > 0 || pricingAlarm.approvalRequiredLines.length > 0) && (
          <div className="space-y-3 break-words rounded-panel border border-warning-100 bg-near-tint px-[18px] py-4 text-[14px] text-ink" data-testid="v2-quotation-pricing-alarms">
            {pricingAlarm.hardBlockedLines.length > 0 && (
              <AlarmList title="Cannot be approved or issued until fixed: " texts={alarmLineTexts(pricingAlarm.hardBlockedLines, quotation?.currency)} />
            )}
            {pricingAlarm.approvalRequiredLines.length > 0 && (
              <AlarmList
                title={pricingAlarm.approved ? 'Approved with a reason: ' : "Needs a Sales manager or Admin's approval before issue: "}
                texts={alarmLineTexts(pricingAlarm.approvalRequiredLines, quotation?.currency)}
              />
            )}
            {offer.alarmReasonNeeded && approveView === 'BUTTON' && (
              <Field label="Reason for approving with these alarms (at least 10 characters)" htmlFor="v2-quotation-alarm-reason">
                <Textarea id="v2-quotation-alarm-reason" data-testid="v2-quotation-alarm-reason" value={offer.alarmReason} onChange={(e) => offer.setAlarmReason(e.target.value)} rows={2} />
              </Field>
            )}
          </div>
        )}

        {/* Sales quotations: the margin and discount Sales enters, for all cables or one. */}
        <SalesPriceTermsPanel offer={offer} blockedReason={salesOfferOwnerBlockedReason(offer.offerOwner)} />
      </div>
      {hasSide && (
        <aside className="grid min-w-0 items-start gap-[18px] md:grid-cols-2 xl:grid-cols-1" aria-label="Offer summary">
          {quotation && showTotals && <PriceSummaryCard quotation={quotation} />}
          <BeforeYouIssueCard items={checklist} />
        </aside>
      )}
    </div>
  );
};

const Fact: React.FC<{ label: string; testId?: string; children: React.ReactNode }> = ({ label, testId, children }) => (
  <div className="min-w-0 break-words">
    <dt className="text-[13px] text-muted">{label}</dt>
    <dd className="mt-0.5 font-semibold text-ink" data-testid={testId}>
      {children}
    </dd>
  </div>
);

/** One alarm heading and its cables, a line each. */
const AlarmList: React.FC<{ title: string; texts: string[] }> = ({ title, texts }) => (
  <div>
    <p className="font-semibold">{title}</p>
    <ul className="mt-0.5 space-y-0.5">
      {texts.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  </div>
);

const ReasonGroups: React.FC<{ groups: ReasonGroup[]; className: string }> = ({ groups, className }) => (
  <div className={`space-y-1 break-words text-[13px] ${className}`}>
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
