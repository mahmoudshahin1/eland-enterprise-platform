import React from 'react';
import { Lock } from 'lucide-react';
import { quotationFlowApi, quotationFlowLinks } from '../../services/quotationFlowApiService';
import { Tabs } from '../ui/Tabs';
import { ErrorState } from '../ui/ErrorState';
import { LoadingState } from '../ui/LoadingState';
import { FlowTracker } from './FlowTracker';
import { FlowHistory } from './FlowHistory';
import { ReadOnlyBanner } from './ReadOnlyBanner';
import { TechQuoteDecisions } from './TechQuoteDecisions';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';
import { TechQuoteActivity, TechQuoteAttachments, TechQuoteChat } from './TechQuotePanels';
import { UrgentPanel } from './UrgentPanel';
import { QuotationFilesPanel } from './QuotationFilesPanel';
import { ClarificationPanel } from './ClarificationPanel';
import { TechQuoteHeader } from './TechQuoteHeader';
import { TechQuoteLaggingSwitch } from './TechQuoteLaggingSwitch';
import { OlderVersionBanner } from './OlderVersionBanner';
import { WorkflowButton } from './WorkflowButton';
import { TechQuoteCablesTab } from './TechQuoteCablesTab';
import { TechQuoteConfirmModal } from './TechQuoteConfirmModal';
import { useTechQuotationPage, attachmentCount } from './useTechQuotationPage';

export { attachmentCount };

type PageTab = 'cables' | 'attachments' | 'chat' | 'tracker' | 'activity';
const PAGE_TABS: PageTab[] = ['cables', 'attachments', 'chat', 'tracker', 'activity'];

/**
 * The Technical Office page for one quotation on the Technical Office path. Header with the stage strip and
 * attachment count; tabs Cables (default) · Attachments · Quotation chat · Tracker · Activity. The Cables tab
 * holds the cable grid (technical fields only, no prices) with drums, cutting and TDS, one Recalculate for
 * all drums, and the container study under the grid. Read-only until the engineer takes it.
 * R13-11: the state and operations come from useTechQuotationPage, shared with the pilot page.
 */
export const TechnicalOfficeQuotationPage: React.FC<{ inquiryId: string }> = ({ inquiryId }) => {
  const state = useTechQuotationPage(inquiryId);

  if (state.status === 'signin') return <ErrorState title="Sign in required" message="Sign in to open this quotation." />;
  if (state.status === 'loading') return <LoadingState text="Opening the quotation…" />;
  if (state.status === 'failed') {
    return (
      <ErrorState
        title="The quotation could not be opened"
        message={state.message}
        next={
          <button type="button" className="eq-btn2" onClick={state.retry}>
            Try again
          </button>
        }
      />
    );
  }
  const page = state.page;
  const { token, detail, technical, files, filesError, canEdit, tds, chatTitle, attachments, loadError, opError, notice, tab, setTab, chatCount, setChatCount, activityKey, load, download } = page;

  return (
    <div className="space-y-4" data-testid="techquote-page">
      <TechQuoteHeader
        detail={detail}
        technical={technical}
        attachments={files === null ? null : attachments}
        onOpenAttachments={() => setTab('attachments')}
        onOpenBox={() => page.go('/internal/technical-office')}
        extraActions={
          <>
            <TechQuoteLaggingSwitch page={page} />
            <WorkflowButton inquiryId={detail.inquiryId} />
          </>
        }
      />

      <OlderVersionBanner
        detail={detail}
        testId="techquote-earlier-version"
        onOpenVersion={(id) => page.go(quotationFlowLinks.technicalOffice(id))}
        onCopied={(id) => page.go(quotationFlowLinks.sales(id))}
      />
      <ReadOnlyBanner text={detail.readOnlyBanner} />
      {detail.isCurrent && <UrgentPanel token={token} inquiryId={detail.inquiryId} reloadKey={activityKey} onState={page.onUrgentState} />}
      {detail.isCurrent && !canEdit && technical.lockedReason && (
        <div className="flex items-center gap-2 border border-line bg-brand-surface px-4 py-3 text-[13px] text-ink" role="status" data-testid="techquote-locked">
          <Lock className="h-4 w-4 text-brand-500" />
          <span>{technical.lockedReason}</span>
        </div>
      )}

      {loadError && (
        <ErrorState
          title="The latest state could not be loaded"
          message={loadError}
          next={
            <button type="button" className="eq-btn2" onClick={() => void load(false)}>
              Reload
            </button>
          }
        />
      )}
      {opError && <ErrorState title="That did not go through" message={opError} />}
      {notice && !opError && (
        <p className="border border-green-600 bg-green-50 px-3 py-2 text-[13px] text-green-800" role="status">
          {notice}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-3">
          <Tabs
            items={[
              { id: 'cables', label: `Cables (${technical.lines.length})` },
              { id: 'attachments', label: files === null ? 'Attachments' : `Attachments (${attachments})` },
              { id: 'chat', label: chatCount ? `${chatTitle} (${chatCount})` : chatTitle },
              { id: 'tracker', label: 'Tracker' },
              { id: 'activity', label: 'Activity' },
            ]}
            activeId={tab}
            onChange={(id) => setTab(PAGE_TABS.includes(id as PageTab) ? (id as PageTab) : 'cables')}
          />

          {tab === 'attachments' && (
            <div className="space-y-3">
              <QuotationFilesPanel token={token} inquiryId={detail.inquiryId} canWrite={canEdit} files={files} onChanged={() => void load(false)} />
              <TechQuoteAttachments
                files={files}
                filesError={filesError}
                lines={technical.lines}
                onDownloadSalesFile={(f) => download(() => quotationFlowApi.downloadFile(token, detail.inquiryId, f))}
                onDownloadLineFile={(line, f) => download(() => quotationFlowApi.downloadLineFile(token, detail.inquiryId, line.id, f))}
              />
            </div>
          )}
          {tab === 'chat' && (
            <div className="space-y-4">
              <TechQuoteChat token={token} inquiryId={detail.inquiryId} title={chatTitle} onCount={setChatCount} onChanged={() => void load(false)} />
              <ClarificationPanel token={token} inquiryId={detail.inquiryId} mode="technical-office" />
            </div>
          )}
          {tab === 'tracker' && (
            <div className="space-y-4">
              <FlowTracker flow={detail} onOpenVersion={(id) => page.go(quotationFlowLinks.technicalOffice(id))} />
              <div className="eq-panel space-y-2 px-4 py-3">
                <h3 className="font-bold text-ink">History</h3>
                <FlowHistory events={detail.events} />
              </div>
            </div>
          )}
          {tab === 'activity' && <TechQuoteActivity token={token} inquiryId={detail.inquiryId} events={detail.events} refreshKey={activityKey} />}


          {tab === 'cables' && (
            <>
              <TechQuoteCablesTab page={page} />
              <TechQuoteContainerStudy
                head={{ number: detail.inquiryNumber, customer: detail.customerName, cables: technical.lines.length }}
                inquiryId={detail.inquiryId}
                token={token}
                shownByDefault={technical.containerStudyShownByDefault ?? detail.containerStudyShownByDefault}
                hiddenReason={technical.containerStudyHiddenReason ?? null}
                canEdit={canEdit}
                stamp={technical.containerStudy}
                onSaved={page.onContainerPlanSaved}
              />
            </>
          )}
        </div>

        <aside className="space-y-4">
          {detail.openReturnRequest && (
            <div className="eq-card space-y-2 p-4" role="alert" data-testid="techquote-return-request">
              <h3 className="font-bold text-ink">Sales asks for this quotation back</h3>
              <p className="text-[13px]">{detail.openReturnRequest.reason}</p>
              <button type="button" className="eq-btn2 w-full" onClick={() => setTab('chat')}>
                Accept or decline in Chat
              </button>
            </div>
          )}
          <TechQuoteDecisions token={token} detail={detail} tds={tds} cablesAwaitingApproval={page.cablesAwaitingApproval} urgentApproved={page.urgentApproved} onChanged={page.onDecision} confirmDiscard={page.confirmDiscard} />
        </aside>
      </div>

      <TechQuoteConfirmModal page={page} />
    </div>
  );
};
