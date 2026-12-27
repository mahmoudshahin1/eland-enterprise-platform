import { PageHeader } from '../ui/PageHeader';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Inbox, Plus } from 'lucide-react';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab, isInternalNewInquiryPath } from '../../app/shellRoutes';
import { salesListSearch, salesQuotationSearch, salesStateInquirySearch, salesViewSearch, salesWorkspaceRoute, type SalesView } from '../../app/salesWorkspaceRoute';
import { RfqIntakeWorkspace } from '../inquiry-quotation/RfqIntakeWorkspace';
import type { SystemNotification } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { MY_QUOTATIONS_LABEL, isSalesStaff } from '../../domain/salesQuotationPage';
import { SalesCustomerRequestsView } from './SalesCustomerRequestsView';
import { SalesQuotationsView, type SalesQuotationsEditing } from './SalesQuotationsView';

interface SalesQuotationsProps {
  onAddNotification?: (notif: SystemNotification) => void;
}

const SALES_PATH = internalPathForTab('sales_quotations');

/**
 * The Sales page (feedback item 29): My Quotations (one list with where each one is now) and Customer requests, each with
 * its way back on top and one New Quotation button. An open quotation and New Quotation have their own headers.
 */
export const SalesQuotations: React.FC<SalesQuotationsProps> = ({ onAddNotification }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const onNewQuotationPath = isInternalNewInquiryPath(location.pathname);
  const stateInquiryId = (location.state as { inquiryId?: string } | null)?.inquiryId ?? null;
  const route = useMemo(() => salesWorkspaceRoute(location.search, stateInquiryId), [location.search, stateInquiryId]);

  const [view, setView] = useState<SalesView>(route.view);
  const [editing, setEditing] = useState<SalesQuotationsEditing | null>(
    route.editInquiryId ? { inquiryId: route.editInquiryId, workflowTab: route.editorWorkflowTab } : null
  );
  const [listInquiryId, setListInquiryId] = useState<string | null>(route.listInquiryId);
  const [intakeNotice, setIntakeNotice] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [requestCount, setRequestCount] = useState<number | null>(null);

  // A quotation handed over in the router state goes into the address (replacing this entry), so the quotation's
  // page keeps it when it writes its section.
  useEffect(() => {
    if (onNewQuotationPath) return;
    const next = salesStateInquirySearch(location.search, stateInquiryId);
    if (next) navigate({ pathname: location.pathname, search: next }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onNewQuotationPath, location.key]);

  // The address decides the view: a sidebar entry, a dashboard link or a notification clicked while this page
  // is open changes only the address (old ?tab= links included).
  useEffect(() => {
    if (onNewQuotationPath) return;
    setView(route.view);
    if (route.view !== 'quotations') return;
    if (route.editInquiryId) {
      setEditing({ inquiryId: route.editInquiryId, workflowTab: route.editorWorkflowTab });
    } else {
      setEditing(null);
      setListInquiryId(route.listInquiryId);
    }
    // location.key: the same address followed again still re-applies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onNewQuotationPath, location.key]);

  const { currentUser } = useAuth();
  const selectView = (next: SalesView) => navigate(`${SALES_PATH}${salesViewSearch(next)}`);
  const openNewQuotation = () => navigate(INTERNAL_NEW_INQUIRY_PATH);
  // A quotation and the list each have their own address (R2: the quotation's page keeps its section there too).
  const editQuotation = (inquiryId: string | null) => {
    if (inquiryId) {
      navigate(`${SALES_PATH}${salesQuotationSearch(inquiryId)}`);
      return;
    }
    setView('quotations');
    setEditing({ inquiryId, workflowTab: false });
  };
  // The list's last address (its filters, B1): Back to quotations reopens the list as it was filtered.
  const lastListSearch = useRef('');
  useEffect(() => {
    if (!onNewQuotationPath && route.view === 'quotations' && !route.editInquiryId) lastListSearch.current = location.search;
  }, [onNewQuotationPath, route, location.search]);
  const showInList = (inquiryId: string | null) => navigate(`${SALES_PATH}${salesListSearch(inquiryId, lastListSearch.current)}`);

  if (onNewQuotationPath) {
    return (
      <RfqIntakeWorkspace
        onCancel={() => navigate(`${SALES_PATH}${salesViewSearch('quotations')}`)}
        onCreated={(inquiry, { mode, sent, notice }) => {
          if (mode !== 'draft') {
            // Sent (or the send did not go through): show it in the list, where Sales sees where it is now.
            const where = mode === 'costing' ? 'Costing' : 'the Technical Office';
            setIntakeNotice(
              notice || !sent
                ? { text: notice ?? `${inquiry.inquiryNumber} was saved but not sent.`, tone: 'warn' }
                : { text: `${inquiry.inquiryNumber} was sent to ${where}.`, tone: 'ok' }
            );
            // R2: this address opens the quotation's own page, which shows where it is now.
            navigate(`${SALES_PATH}?tab=technical_path&inquiry=${encodeURIComponent(inquiry.id)}`, { replace: true });
            return;
          }
          setIntakeNotice(notice ? { text: notice, tone: 'warn' } : null);
          navigate(`${SALES_PATH}?inquiry=${encodeURIComponent(inquiry.id)}`, { replace: true });
        }}
      />
    );
  }

  const listLabel = isSalesStaff(currentUser) ? MY_QUOTATIONS_LABEL : 'Sales quotations';
  const onRequests = view === 'requests';
  const requestsLabel = `Customer requests${requestCount !== null ? ` (${requestCount})` : ''}`;
  const home = { label: 'Home', onClick: () => navigate(internalPathForTab('overview')) };

  return (
    <div className="space-y-4">
      {(onRequests || !editing) && (
        <PageHeader
          className="mb-0"
          breadcrumbs={onRequests ? [home, { label: listLabel, onClick: () => selectView('quotations') }, { label: requestsLabel }] : [home, { label: listLabel }]}
          title={onRequests ? 'Customer requests' : listLabel}
          description={onRequests ? 'The customer requests that wait for Sales, and the custom cables back from Costing.' : 'Your quotations with where each one is now, and the customer requests waiting for Sales.'}
          actions={
            <>
              <button type="button" className="eq-btn max-sm:w-full max-sm:justify-center" onClick={openNewQuotation} data-testid="sales-new-inquiry">
                <Plus className="h-4 w-4" aria-hidden />
                New Quotation
              </button>
              {!onRequests && (
                <button type="button" className="eq-btn2" onClick={() => selectView('requests')} data-testid="sales-open-requests">
                  <Inbox className="h-4 w-4" aria-hidden />
                  {requestsLabel}
                </button>
              )}
            </>
          }
        />
      )}

      {view === 'quotations' && intakeNotice && (
        <div
          role={intakeNotice.tone === 'warn' ? 'alert' : 'status'}
          className={`flex items-start gap-3 rounded-field px-3.5 py-2.5 text-[14px] text-ink ${intakeNotice.tone === 'warn' ? 'bg-near-tint' : 'bg-success-50'}`}
        >
          <span className="min-w-0 flex-1 break-words">{intakeNotice.text}</span>
          <button type="button" className="eq-link" onClick={() => setIntakeNotice(null)}>Dismiss</button>
        </div>
      )}
      {/* Customer requests stays mounted, so its count shows on the button from the start. */}
      <div hidden={!onRequests}>
        <SalesCustomerRequestsView
          focusRequestId={route.requestId}
          focusCustomCables={route.focusCustomCables}
          onCount={setRequestCount}
          onOpenQuotation={editQuotation}
        />
      </div>
      {view === 'quotations' && (
        <SalesQuotationsView
          editing={editing}
          listInquiryId={listInquiryId}
          search={location.search}
          onEdit={editQuotation}
          onShowInList={showInList}
          onNewQuotation={openNewQuotation}
          onAddNotification={onAddNotification}
        />
      )}
    </div>
  );
};
