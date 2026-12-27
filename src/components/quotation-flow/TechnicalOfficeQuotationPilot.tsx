import React from 'react';
import { Lock } from 'lucide-react';
import type { UiPilotAccent } from '../../domain/uiPilot';
import { quotationFlowApi, quotationFlowLinks } from '../../services/quotationFlowApiService';
import { Card } from '../ui/pilot/Card';
import { PilotProvider } from '../ui/pilot/PilotProvider';
import { PilotTabs } from '../ui/pilot/PilotTabs';
import { SkeletonCard } from '../ui/pilot/SkeletonCard';
import { ClarificationPanel } from './ClarificationPanel';
import { FlowHistory } from './FlowHistory';
import { FlowTracker } from './FlowTracker';
import { OlderVersionBanner } from './OlderVersionBanner';
import { QuotationFilesPanel } from './QuotationFilesPanel';
import { TechQuoteCablesTab } from './TechQuoteCablesTab';
import { TechQuoteConfirmModal } from './TechQuoteConfirmModal';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';
import { TechQuoteActivity, TechQuoteAttachments, TechQuoteChat } from './TechQuotePanels';
import { TechQuotePilotHeader } from './TechQuotePilotHeader';
import { UrgentPanel } from './UrgentPanel';
import { isPilotTab, type PilotTab } from './techQuotePilotModel';
import { useTechQuotationPage } from './useTechQuotationPage';

/** A tab's count as a small chip; read aloud and by text it is "(3)". */
const Count: React.FC<{ n: number }> = ({ n }) => (
  <span className="ml-1.5 inline-block min-w-[20px] rounded-chip bg-tint px-1.5 text-center text-[12px] font-semibold tabular-nums text-brand-500">
    <span className="sr-only">(</span>{n}<span className="sr-only">)</span>
  </span>
);

/** A message card in the pilot look: the error, the sign-in note and the empty note share it. */
const Note: React.FC<{ testId: string; title: string; children?: React.ReactNode; alert?: boolean }> = ({ testId, title, children, alert }) => (
  <Card className="space-y-2" data-testid={testId} role={alert ? 'alert' : 'status'}>
    <p className="text-[15px] font-bold">{title}</p>
    {children}
  </Card>
);

/**
 * R13-11 (D9): the Technical Office quotation screen in the pilot design, behind UI_PILOT_R13. The same data and the same
 * operations as the classic page (useTechQuotationPage), drawn as a header (quotation, customer, classification, status,
 * engineer, time in stage, owner banner) with ONE action bar at the top right, and five tabs: Cables (with the inline
 * cutting rows), Files, Container, Chat and History. The server decides what is allowed; the screen draws it.
 */
export const TechnicalOfficeQuotationPilot: React.FC<{ inquiryId: string; accent?: UiPilotAccent }> = ({ inquiryId, accent = 'energya' }) => {
  const state = useTechQuotationPage(inquiryId);

  const frame = (children: React.ReactNode) => (
    <PilotProvider enabled accent={accent}>
      <div className="space-y-4" data-testid="techquote-page" data-pilot="true">
        {children}
      </div>
    </PilotProvider>
  );

  if (state.status === 'signin') return frame(<Note testId="techquote-pilot-signin" title="Sign in required" alert><p className="text-[13px]">Sign in to open this quotation.</p></Note>);
  if (state.status === 'loading') {
    return frame(
      <div className="space-y-4" data-testid="techquote-pilot-loading" aria-busy="true">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={6} />
      </div>
    );
  }
  if (state.status === 'failed') {
    return frame(
      <Note testId="techquote-pilot-error" title="The quotation could not be opened" alert>
        <p className="text-[13px]">{state.message}</p>
        <button type="button" className="pilot-btn pilot-btn--secondary" onClick={state.retry}>
          Try again
        </button>
      </Note>
    );
  }

  const page = state.page;
  const { token, detail, technical, files, filesError, canEdit, attachments, chatTitle, loadError, opError, notice, activityKey, load, download } = page;
  const tab: PilotTab = isPilotTab(page.tab) ? page.tab : 'cables';

  return frame(
    <>
      <TechQuotePilotHeader
        page={page}
        onOpenBox={() => page.go('/internal/technical-office')}
        onOpenFiles={() => page.setTab('files')}
        below={
          <>
      <OlderVersionBanner
        detail={detail}
        testId="techquote-earlier-version"
        onOpenVersion={(id) => page.go(quotationFlowLinks.technicalOffice(id))}
        onCopied={(id) => page.go(quotationFlowLinks.sales(id))}
      />
      {detail.isCurrent && !canEdit && technical.lockedReason && (
        <div className="flex items-center gap-3 rounded-panel bg-warning-50 px-5 py-4 text-[13px] text-warning-700" role="status" data-testid="techquote-locked">
          <Lock className="h-4 w-4 flex-none" aria-hidden />
          <span>{technical.lockedReason}</span>
        </div>
      )}

      {loadError && (
        <Note testId="techquote-pilot-load-error" title="The latest state could not be loaded" alert>
          <p className="text-[13px]">{loadError}</p>
          <button type="button" className="pilot-btn pilot-btn--secondary" onClick={() => void load(false)}>
            Reload
          </button>
        </Note>
      )}
      {opError && (
        <Note testId="techquote-pilot-op-error" title="That did not go through" alert>
          <p className="text-[13px]">{opError}</p>
        </Note>
      )}
      {notice && !opError && (
        <p className="pilot-card pilot-card--solid px-3 py-2 text-[13px] font-semibold" role="status" data-testid="techquote-pilot-notice">
          {notice}
        </p>
      )}

      {detail.openReturnRequest && (
        <Note testId="techquote-return-request" title="Sales asks for this quotation back" alert>
          <p className="text-[13px]">{detail.openReturnRequest.reason}</p>
          <button type="button" className="pilot-btn pilot-btn--secondary" onClick={() => page.setTab('chat')}>
            Accept or decline in Chat
          </button>
        </Note>
      )}

      <div className="[&_.pilot-tab]:!rounded-none">
      <PilotTabs
        label="Quotation sections"
        activeId={tab}
        onChange={page.setTab}
        items={[
          { id: 'cables', label: <>Cables <Count n={technical.lines.length} /></>, testId: 'techquote-pilot-tab-cables' },
          { id: 'files', label: files === null ? 'Files' : <>Files <Count n={attachments} /></>, testId: 'techquote-pilot-tab-files' },
          { id: 'container', label: 'Container', testId: 'techquote-pilot-tab-container' },
          { id: 'chat', label: page.chatCount ? <>Chat <Count n={page.chatCount} /></> : 'Chat', testId: 'techquote-pilot-tab-chat' },
          { id: 'history', label: 'History', testId: 'techquote-pilot-tab-history' },
        ]}
      />
      </div>

      <div className="min-w-0 space-y-3" role="tabpanel" data-testid={`techquote-pilot-panel-${tab}`}>
        {tab === 'cables' && <TechQuoteCablesTab page={page} pilot />}
        {tab === 'files' && (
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
        {tab === 'container' && (
          <TechQuoteContainerStudy
            head={{ number: detail.inquiryNumber, customer: detail.customerName, cables: technical.lines.length }}
            inquiryId={detail.inquiryId}
            token={page.token}
            shownByDefault={technical.containerStudyShownByDefault ?? detail.containerStudyShownByDefault}
            hiddenReason={technical.containerStudyHiddenReason ?? null}
            canEdit={canEdit}
            stamp={technical.containerStudy}
            onSaved={page.onContainerPlanSaved}
          />
        )}
        {tab === 'chat' && (
          <div className="space-y-4">
            <TechQuoteChat token={token} inquiryId={detail.inquiryId} title={chatTitle} onCount={page.setChatCount} onChanged={() => void load(false)} />
            <ClarificationPanel token={token} inquiryId={detail.inquiryId} mode="technical-office" />
          </div>
        )}
        {tab === 'history' && (
          <div className="space-y-4">
            <FlowTracker flow={detail} onOpenVersion={(id) => page.go(quotationFlowLinks.technicalOffice(id))} />
            <Card className="space-y-2">
              <h3 className="font-bold">History</h3>
              <FlowHistory events={detail.events} />
            </Card>
            <TechQuoteActivity token={token} inquiryId={detail.inquiryId} events={detail.events} refreshKey={activityKey} />
          </div>
        )}
      </div>

          </>
        }
      >
        {detail.isCurrent && <UrgentPanel token={token} inquiryId={detail.inquiryId} reloadKey={activityKey} onState={page.onUrgentState} />}
      </TechQuotePilotHeader>

      <TechQuoteConfirmModal page={page} />
    </>
  );
};
