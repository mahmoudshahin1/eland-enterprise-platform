import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { InquiryQuotationWorkspace } from '../inquiry-quotation/InquiryQuotationWorkspace';
import { SalesTechnicalPathWorkspace } from '../quotation-flow/SalesTechnicalPathWorkspace';
import { PriorityBadge, StatusText, toStatusTone } from '../quotation-flow/FlowBits';
import { WorkflowButton } from '../quotation-flow/WorkflowButton';
import { FlowActionDialog } from '../quotation-flow/FlowActionDialog';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { ACTION_LABEL, quotationFlowApi, type FlowAction, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { SALES_REGISTER_TITLE } from '../../domain/salesQuotationNumber';
import { salesFiltersFromSearch } from '../dashboard/dashboardLinks';
import { isSalesPathQuotation, isSalesStaff } from '../../domain/salesQuotationPage';
import { SalesQuotationPage } from '../sales-quotation/SalesQuotationPage';
import { LateBadge } from '../quotation-flow/LateBadge';
import type { SystemNotification } from '../../types';

/** The sending steps the bar offers; the server's availableActions decides who may take them (owner rules). */
const BAR_SEND_ACTIONS: readonly FlowAction[] = ['send_to_technical_office', 'send_to_costing'];

/**
 * Sending steps to show on the bar: only while the current version is with Sales, and only those the server
 * offers (Send to Technical Office before it is sent or after a return; Send to Costing while with Sales).
 */
export function whereNowBarSendActions(flow: Pick<QuotationFlowDetail, 'isCurrent' | 'stage' | 'availableActions'>): FlowAction[] {
  if (!flow.isCurrent || flow.stage !== 'SALES') return [];
  return BAR_SEND_ACTIONS.filter((a) => flow.availableActions.includes(a));
}

/**
 * Slim bar above the quotation being edited: where it is on the Technical Office path, with a button back to it
 * in the list. Hidden when the path cannot be read (for example a VIP inquiry, which keeps its own flow).
 * While the version is with Sales, it also offers Send to Technical Office / Send to Costing when the server
 * allows them (the same dialog and rules as the list's side panel).
 */
const WhereNowBar: React.FC<{
  inquiryId: string;
  reloadKey?: number;
  onShowInList: (inquiryId: string) => void;
  /** Told whether the bar is on screen (the page then drops its own Workflow button). */
  onShownChange?: (shown: boolean) => void;
  /** Called after a send from the bar, so the quotation below reloads too. */
  onSent?: () => void;
  /** Told the quotation's place on the path once it is read. */
  onLoaded?: (flow: QuotationFlowDetail) => void;
}> = ({ inquiryId, reloadKey = 0, onShowInList, onShownChange, onSent, onLoaded }) => {
  const { jwtToken } = useAuth();
  const [flow, setFlow] = useState<QuotationFlowDetail | null>(null);
  const [action, setAction] = useState<FlowAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ownReload, setOwnReload] = useState(0);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  useEffect(() => {
    let live = true;
    setFlow(null);
    if (!jwtToken) return;
    quotationFlowApi
      .detail(jwtToken, inquiryId)
      .then((d) => {
        if (!live) return;
        setFlow(d);
        onLoadedRef.current?.(d);
      })
      .catch(() => live && setFlow(null));
    return () => {
      live = false;
    };
  }, [jwtToken, inquiryId, reloadKey, ownReload]);
  useEffect(() => setNotice(null), [inquiryId]);
  const shown = Boolean(flow && flow.onTechnicalOfficePath);
  const onShownChangeRef = useRef(onShownChange);
  onShownChangeRef.current = onShownChange;
  useEffect(() => {
    onShownChangeRef.current?.(shown);
  }, [shown]);
  if (!flow || !shown || !jwtToken) return null;
  const sendActions = whereNowBarSendActions(flow);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-white px-3 py-1.5 text-[13px]" data-testid="sales-technical-path-bar">
        <span className="font-semibold text-[#002f60]">
          Where now · {flow.inquiryNumber} V{flow.versionNo}:
        </span>
        <StatusText label={flow.whereNow} tone={toStatusTone(flow.toStatus)} />
        <LateBadge late={flow.late} lateDepartment={flow.lateDepartment} />
        {flow.priority === 'URGENT' && <PriorityBadge priority={flow.priority} />}
        <span className="ml-auto" />
        {sendActions.map((a) => (
          <button key={a} type="button" className={a === 'send_to_technical_office' ? 'eq-btn' : 'eq-btn2'} onClick={() => setAction(a)}>
            {ACTION_LABEL[a]}
          </button>
        ))}
        <WorkflowButton inquiryId={flow.inquiryId} />
        <button type="button" className="eq-btn2" onClick={() => onShowInList(flow.inquiryId)}>
          Show in list
        </button>
      </div>
      {flow.isCurrent && flow.stage === 'SALES' && flow.sendToTechnicalOfficeBlockedReason && (
        <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-1.5 text-[13px] text-[#002f60]" role="note">
          {flow.sendToTechnicalOfficeBlockedReason}
        </p>
      )}
      {notice && (
        <p className="border border-green-200 bg-green-50 px-3 py-1.5 text-[13px] text-green-800" role="status">
          {notice}
        </p>
      )}
      <FlowActionDialog
        token={jwtToken}
        inquiryId={flow.inquiryId}
        action={action}
        marketRegion={flow.marketRegion}
        priority={flow.priority}
        routingFixed={Boolean(flow.sentToTechnicalOfficeAt)}
        onClose={() => setAction(null)}
        onDone={(done) => {
          setAction(null);
          setNotice(`${ACTION_DONE_LABEL[done]}.`);
          setOwnReload((n) => n + 1);
          onSent?.();
        }}
      />
    </div>
  );
};

export interface SalesQuotationsEditing {
  /** null: the full register (search any record). */
  inquiryId: string | null;
  workflowTab: boolean;
}

interface SalesQuotationsViewProps {
  /** A quotation open for editing; null shows the list. */
  editing: SalesQuotationsEditing | null;
  listInquiryId: string | null;
  /** The page address, for the list's filters (dashboard links). */
  search: string;
  /** Opens a quotation for editing; null opens the full register to search any record. */
  onEdit: (inquiryId: string | null) => void;
  onShowInList: (inquiryId: string | null) => void;
  onNewQuotation: () => void;
  onAddNotification?: (notif: SystemNotification) => void;
}

/**
 * Quotations (feedback item 29): one list of Sales quotations with where each one is now (the Technical Office
 * path list). For Sales staff a quotation opens on its own page (R2: SalesQuotationPage); a VIP (Eland) inquiry,
 * a record the path cannot read, and every other role keep the register's editor, with a way back to the list.
 */
export const SalesQuotationsView: React.FC<SalesQuotationsViewProps> = ({
  editing,
  listInquiryId,
  search,
  onEdit,
  onShowInList,
  onNewQuotation,
  onAddNotification,
}) => {
  const [open, setOpen] = useState<{ id: string | null; changeNo: number }>({ id: editing?.inquiryId ?? null, changeNo: 0 });
  useEffect(() => setOpen({ id: editing?.inquiryId ?? null, changeNo: 0 }), [editing?.inquiryId]);
  const { currentUser } = useAuth();
  const salesStaff = isSalesStaff(currentUser);
  const [barShown, setBarShown] = useState(false);
  // Bumped after a send from the Where-now bar: the quotation below reloads its header and panels.
  const [detailReload, setDetailReload] = useState(0);
  // A notice for the version opened next (Copy to new version's confirmation): the page of the new version is a
  // new page, so the notice is handed to it. It lasts while that version stays open.
  const [openedNotice, setOpenedNotice] = useState<{ inquiryId: string; text: string } | null>(null);
  useEffect(() => setOpenedNotice((n) => (n && n.inquiryId === editing?.inquiryId ? n : null)), [editing?.inquiryId]);

  if (!editing) {
    return (
      <div className="space-y-2" data-testid="sales-quotations-list">
        <SalesTechnicalPathWorkspace initialInquiryId={listInquiryId ?? undefined} initialFilters={salesFiltersFromSearch(search)} onOpenQuotation={onEdit} />
        <p className="text-[12px] text-slate-500">
          Looking for an older record that is not in this list?{' '}
          <button type="button" className="text-[#0050a2] hover:underline" onClick={() => onEdit(null)} data-testid="sales-open-register">
            Search all records
          </button>
        </p>
      </div>
    );
  }
  const editor = (
    <div className="space-y-3" data-testid="sales-quotation-editor">
      <button type="button" className="eq-btn2" onClick={() => onShowInList(editing.inquiryId)} data-testid="sales-back-to-quotations">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to quotations
      </button>
      {open.id && (
        <WhereNowBar
          inquiryId={open.id}
          reloadKey={open.changeNo}
          onShowInList={(id) => onShowInList(id)}
          onShownChange={setBarShown}
          onSent={() => setDetailReload((n) => n + 1)}
          // Search all records: a Sales quotation on the path opened by Sales staff goes to its own page (R2); a VIP
          // inquiry or a record without the path stays in the register's editor.
          onLoaded={(flow) => {
            if (!editing.inquiryId && salesStaff && isSalesPathQuotation(flow)) onEdit(flow.inquiryId);
          }}
        />
      )}
      <InquiryQuotationWorkspace
        key={editing.inquiryId ?? 'all'}
        title={SALES_REGISTER_TITLE}
        onAddNotification={onAddNotification}
        initialInquiryId={editing.inquiryId ?? undefined}
        initialTab={editing.workflowTab ? 'workflow_status' : undefined}
        onNewInquiry={onNewQuotation}
        onOpenInquiry={(id, changeNo) => setOpen({ id, changeNo })}
        // Opened for one quotation, the page's own Back to quotations is the way back; the Where-now bar
        // carries the Workflow button.
        detailHideBackLink={Boolean(editing.inquiryId)}
        detailHideWorkflowButton={Boolean(open.id) && barShown}
        detailReloadSignal={detailReload}
      />
    </div>
  );
  if (editing.inquiryId && salesStaff) {
    return (
      <SalesQuotationPage
        key={editing.inquiryId}
        inquiryId={editing.inquiryId}
        onBackToList={(id) => onShowInList(id)}
        onOpenVersion={(id, notice) => {
          setOpenedNotice(notice ? { inquiryId: id, text: notice } : null);
          onEdit(id);
        }}
        openedNotice={openedNotice?.inquiryId === editing.inquiryId ? openedNotice.text : null}
        fallback={editor}
        onAddNotification={onAddNotification}
      />
    );
  }
  return editor;
};
