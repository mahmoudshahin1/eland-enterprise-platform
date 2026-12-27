import React, { useEffect, useState } from 'react';
import { CableMarks } from '../quotation-flow/CableMarks';
import { SalesOrderRevisionsPanel } from '../sales-order-revisions/SalesOrderRevisionsPanel';
import { salesOrderRevisionApi } from '../../services/salesOrderRevisionApiService';
import { ArrowLeft } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { SALES_SECTIONS, defaultSalesSection, salesOfferPriced, salesSectionFromSearch, type SalesSection, type SalesStep } from '../../domain/salesQuotationPage';
import { SalesTermsCard } from './SalesTermsCard';
import { moneyLabel, offerTotalWithFreight } from '../cable-configurator/v2/components/quotationSectionSteps';
import type { FlowAction } from '../../services/quotationFlowApiService';
import type { SystemNotification } from '../../types';
import { Tabs } from '../ui/Tabs';
import { CommercialInquiryDetail } from '../inquiry-quotation/CommercialInquiryDetail';
import { FlowActionDialog } from '../quotation-flow/FlowActionDialog';
import { SalesOwnerPanel } from '../quotation-flow/SalesOwnerPanel';
import { UrgentPanel } from '../quotation-flow/UrgentPanel';
import { SalesRoutingPanel, canEditRouting } from '../quotation-flow/SalesRoutingPanel';
import { SalesQuotationHeader } from './SalesQuotationHeader';
import { CustomerReplyDialog } from './CustomerReplyDialog';
import { CloseAsLostDialog, CustomerReplyPanel } from './CustomerReplyPanel';
import { SalesTechnicalCostingSection } from './SalesTechnicalCostingSection';
import { salesNowSentence } from './salesStepWords';
import { useSalesQuotationPage } from './useSalesQuotationPage';

/**
 * The address of a section on the page. The other parameters stay, and the quotation is always in it: a page
 * opened from a link that handed the quotation over in the router state keeps it when the section is written.
 */
export function salesSectionSearch(search: string, section: SalesSection, inquiryId: string): string {
  const p = new URLSearchParams(search);
  p.delete('tab');
  if (!p.get('inquiry')) p.set('inquiry', inquiryId);
  p.set('section', section);
  return `?${p.toString()}`;
}

/** Approve or Issue pressed while margin or discount boxes are changed and not applied. */
export const APPLY_TERMS_FIRST = 'You changed the margin or discount. Press Apply and price in the Offer section first.';

/** Approve pricing pressed while the prices have alarms and no reason is written yet. */
export const ALARM_REASON_FIRST = 'These prices have alarms. Write why you approve them in the Offer section (at least 10 characters), then press Approve pricing again.';

const SECTION_TABS = SALES_SECTIONS.map((s) => ({ id: s.id, label: s.label }));
const NOTICE = 'break-words rounded-field border px-3.5 py-2.5 text-[14px]';
const ERROR = 'border-red-200 bg-error-50 text-error-600';

interface SalesQuotationPageProps {
  inquiryId: string;
  /** Back to the Sales quotations list, with this quotation marked. */
  onBackToList: (inquiryId: string) => void;
  /** Opens another version (or a new copy) of the quotation on this page, with the notice to show on it. */
  onOpenVersion: (inquiryId: string, notice?: string) => void;
  /** Shown in the page's notice line as it opens (Copy to new version's confirmation, from the version copied). */
  openedNotice?: string | null;
  /** Shown instead when the record is not a quotation Sales made on the Technical Office path (a VIP inquiry). */
  fallback: React.ReactNode;
  onAddNotification?: (notif: SystemNotification) => void;
}

/**
 * One page per Sales quotation (R2): a header with where it is now and the one next step, then its sections as
 * tabs (Details, Files & cables, Replies & progress, Offer, Versions). Tabs, not one long
 * page: the sections are long work areas (the files and cables, the offer), so a
 * tab keeps the header and its next step in view and loads only the section in use. The section is in the address.
 */
export const SalesQuotationPage: React.FC<SalesQuotationPageProps> = ({ inquiryId, onBackToList, onOpenVersion, openedNotice = null, fallback, onAddNotification }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const page = useSalesQuotationPage(inquiryId);
  const { flow, salesQuotation, offer, salesOrder, customerReply, steps } = page;
  const [action, setAction] = useState<FlowAction | null>(null);
  const [replyDialog, setReplyDialog] = useState<'accept' | 'other' | 'lost' | null>(null);
  const [notice, setNotice] = useState<string | null>(openedNotice);
  /** What the user must do before the step they pressed (shown as a warning, not as a success). */
  const [stepWarning, setStepWarning] = useState<string | null>(null);
  const [copyRequest, setCopyRequest] = useState(0);
  const [takeError, setTakeError] = useState<string | null>(null);
  // A revised version has no order number of its own: the family's order is asked of the server so its waiting amendment can be approved here.
  const [familyOrder, setFamilyOrder] = useState<string | null>(null);
  const ownOrderNumber = salesOrder.existingNumber;
  useEffect(() => {
    let live = true;
    if (ownOrderNumber || !page.token) {
      setFamilyOrder(null);
      return undefined;
    }
    void salesOrderRevisionApi
      .forInquiry(page.token, inquiryId)
      .then((o) => { if (live) setFamilyOrder(o?.salesOrderNumber ?? null); })
      .catch(() => { if (live) setFamilyOrder(null); });
    return () => { live = false; };
  }, [page.token, inquiryId, ownOrderNumber]);

  const requested = salesSectionFromSearch(location.search);
  const section: SalesSection = requested ?? (flow ? defaultSalesSection(flow) : 'details');
  const changeSection = (next: SalesSection) => navigate({ search: salesSectionSearch(location.search, next, inquiryId) }, { replace: true });
  // The section a quotation opens on is written into the address once, so later changes of state do not move it.
  const flowShownId = flow && salesQuotation ? flow.inquiryId : null;
  useEffect(() => {
    if (flowShownId && !requested) changeSection(section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowShownId]);
  useEffect(() => {
    setNotice(openedNotice);
    setStepWarning(null);
    setTakeError(null);
    // Only a new quotation resets the notice line (to the notice it was opened with).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inquiryId]);

  // A VIP (Eland) inquiry or a record without the path keeps the register editor.
  if (flow && !salesQuotation) return <>{fallback}</>;
  const offerTotal =
    page.offerEnabled && offer.quotation && salesOfferPriced(offer.step) ? moneyLabel(offerTotalWithFreight(offer.quotation), offer.quotation.currency) : null;

  const runStep = async (step: SalesStep) => {
    setNotice(null);
    setStepWarning(null);
    if (step.kind === 'flow') setAction(step.action);
    else if (step.kind === 'copy') setCopyRequest((n) => n + 1);
    else if (step.kind === 'sales_order') await salesOrder.create();
    else if (step.kind === 'customer_reply' || step.kind === 'close_lost') {
      customerReply.clearError();
      setReplyDialog(step.kind === 'customer_reply' ? 'accept' : 'lost');
    }
    else {
      // The offer's result (and any reason it was refused) shows in the Offer section.
      if (section !== 'offer') changeSection('offer');
      const first =
        (step.step === 'APPROVE' || step.step === 'ISSUE') && offer.priceTermsChanged ? APPLY_TERMS_FIRST
        : step.step === 'APPROVE' && offer.alarmReasonMissing ? ALARM_REASON_FIRST
        : null;
      if (first) {
        setStepWarning(first);
        return;
      }
      await offer.runStep(step.step);
    }
  };

  return (
    <div className="space-y-4" data-testid="sales-quotation-page">
      <button type="button" className="eq-link inline-flex items-center gap-1.5 text-[13px]" onClick={() => onBackToList(flow?.inquiryId ?? inquiryId)} data-testid="sales-back-to-quotations">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to quotations
      </button>
      {!flow && page.flowState === 'error' && (
        <div className={`flex flex-wrap items-center gap-3 ${NOTICE} ${ERROR}`} role="alert" data-testid="sales-quotation-load-error">
          <span className="flex-1">{page.flowError ?? 'This quotation could not be opened.'}</span>
          {page.flowNotFound ? (
            <button type="button" className="eq-btn2" onClick={() => onBackToList(inquiryId)} data-testid="sales-load-error-back">
              Back to quotations
            </button>
          ) : (
            <button type="button" className="eq-btn2" onClick={() => void page.retryFlow()}>
              Retry
            </button>
          )}
        </div>
      )}
      {!flow && page.flowState !== 'error' && <p className="text-[14px] text-muted">Loading quotation…</p>}
      {flow && (
        <>
          <SalesQuotationHeader
            flow={flow}
            steps={steps}
            customerReference={page.record?.inquiry.customerReference ?? null}
            offerTotal={offerTotal}
            sentence={salesNowSentence(flow, steps, { termsChanged: offer.priceTermsChanged, returned: offer.quotation?.commercialOfferStatus === 'RETURNED' })}
            onOtherReply={() => {
              customerReply.clearError();
              setReplyDialog('other');
            }}
            busy={offer.loading || salesOrder.busy || customerReply.busy}
            onStep={(s) => void runStep(s)}
            take={{
              token: page.token,
              onTaken: () => {
                setTakeError(null);
                setNotice('This quotation is now yours.');
                void page.refreshAll();
              },
              onFailed: setTakeError,
            }}
          />
          {notice && (
            <p className={`${NOTICE} border-success-100 bg-success-50 text-success-700`} role="status">
              {notice}
            </p>
          )}
          {stepWarning && !(stepWarning === APPLY_TERMS_FIRST && !offer.priceTermsChanged) && (
            <p className={`${NOTICE} border-warning-100 bg-near-tint text-near`} role="alert" data-testid="sales-step-warning">
              {stepWarning}
            </p>
          )}
          {takeError && (
            <p className={`${NOTICE} ${ERROR}`} role="alert" data-testid="sales-take-error">
              {takeError}
            </p>
          )}
          {page.flowError && <p className={`${NOTICE} ${ERROR}`} role="alert">{page.flowError}</p>}
          {salesOrder.error && <p className={`${NOTICE} ${ERROR}`} role="alert">{salesOrder.error}</p>}
          {salesOrder.existingNumber && (
            <p className="text-[14px] text-ink" data-testid="sales-quotation-order">
              Sales Order <span className="font-semibold">{salesOrder.existingNumber}</span>
            </p>
          )}
          {salesOrder.existingNumber && <SalesOrderRevisionsPanel token={page.token} salesOrder={salesOrder.existingNumber} onChanged={() => void page.refreshAll()} />}
          {/* A revised version has no order of its own: the family's order (made from an earlier version) and its waiting amendment are shown here. */}
          {!salesOrder.existingNumber && familyOrder && (
            <>
              <p className="text-[14px] text-ink" data-testid="sales-quotation-family-order">
                Sales Order <span className="font-semibold">{familyOrder}</span> (made from an earlier version of this quotation)
              </p>
              <SalesOrderRevisionsPanel token={page.token} salesOrder={familyOrder} onChanged={() => void page.refreshAll()} />
            </>
          )}
          {/* Cables not in the Cable Master yet, or changed after pricing. */}
          <CableMarks token={page.token} inquiryId={flow.inquiryId} />
          {/* Urgent (R13-5) matters in every section, so it sits above the tabs. */}
          <UrgentPanel token={page.token} inquiryId={flow.inquiryId} onChanged={() => void page.refreshAll()} />
          <Tabs
            label="Quotation sections"
            activeId={section}
            onChange={(id) => changeSection(id as SalesSection)}
            items={SECTION_TABS.map((tab) => (tab.id === 'lines' && page.record?.inquiry.lines?.length
              ? { ...tab, label: <>{tab.label} <span className="rounded-chip bg-slate-100 px-1.5 text-[12px] font-semibold text-muted">{page.record.inquiry.lines.length}</span></> }
              : tab))}
          />
          {section === 'details' && (
            <div className={`grid items-start gap-4 ${canEditRouting(flow, page.isSales) ? 'lg:grid-cols-2' : ''}`}>
              <SalesOwnerPanel token={page.token} detail={flow} onChanged={() => void page.refreshAll()} />
              <SalesRoutingPanel
                token={page.token}
                detail={flow}
                isSales={page.isSales}
                onSaved={(text) => {
                  setNotice(text);
                  void page.refreshAll();
                }}
              />
            </div>
          )}
          {section === 'offer' && <CustomerReplyPanel reply={customerReply.state} loadError={page.customerReplyLoadError} />}
          {section === 'offer' && (
            <SalesTermsCard
              token={page.token}
              inquiryId={flow.inquiryId}
              reloadKey={`${page.detailReload}|${offer.quotation?.sellingPrice ?? ''}`}
              onSaved={() => void page.refreshAll()}
            />
          )}
          {section === 'technical' && (
            <SalesTechnicalCostingSection token={page.token} flow={flow} files={page.files} filesError={page.filesError} onOpenVersion={onOpenVersion} />
          )}
          <CommercialInquiryDetail
            inquiryId={inquiryId}
            portalMode="internal"
            onBack={() => onBackToList(inquiryId)}
            onInquiryChanged={(next) => {
              if (next.id !== inquiryId) onOpenVersion(next.id);
              else void page.reloadFlow();
            }}
            onAddNotification={onAddNotification}
            reloadSignal={page.detailReload}
            salesPage={{
              section,
              copyRequest,
              offer: page.offerEnabled ? offer : undefined,
              onOpenVersion,
              onRecord: page.setRecord,
            }}
          />
          <CustomerReplyDialog
            open={replyDialog === 'accept' || replyDialog === 'other'}
            startWith={replyDialog === 'other' ? 'REJECT' : 'ACCEPT'}
            vipCustomer={customerReply.state?.vipCustomer}
            busy={customerReply.busy}
            error={customerReply.error}
            onClose={() => setReplyDialog(null)}
            onSubmit={customerReply.record}
          />
          <CloseAsLostDialog
            open={replyDialog === 'lost'}
            busy={customerReply.busy}
            error={customerReply.error}
            defaultReason={customerReply.state?.decision?.reason ?? ''}
            onClose={() => setReplyDialog(null)}
            onSubmit={customerReply.closeAsLost}
          />
          <FlowActionDialog
            token={page.token}
            inquiryId={flow.inquiryId}
            action={action}
            marketRegion={flow.marketRegion}
            priority={flow.priority}
            routingFixed={Boolean(flow.sentToTechnicalOfficeAt)}
            onClose={() => setAction(null)}
            onDone={(done) => {
              setAction(null);
              setNotice(`${ACTION_DONE_LABEL[done]}.`);
              void page.refreshAll();
            }}
          />
        </>
      )}
    </div>
  );
};
