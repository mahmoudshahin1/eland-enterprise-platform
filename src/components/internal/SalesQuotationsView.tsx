import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { InquiryQuotationWorkspace } from '../inquiry-quotation/InquiryQuotationWorkspace';
import { SalesTechnicalPathWorkspace } from '../quotation-flow/SalesTechnicalPathWorkspace';
import { PriorityBadge, StatusText, toStatusTone } from '../quotation-flow/FlowBits';
import { WorkflowButton } from '../quotation-flow/WorkflowButton';
import { quotationFlowApi, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { SALES_REGISTER_TITLE } from '../../domain/salesQuotationNumber';
import { salesFiltersFromSearch } from '../dashboard/dashboardLinks';
import type { SystemNotification } from '../../types';

/**
 * Slim bar above the quotation being edited: where it is on the Technical Office path, with a button back to it
 * in the list. Hidden when the path cannot be read (for example a VIP inquiry, which keeps its own flow).
 */
const WhereNowBar: React.FC<{ inquiryId: string; reloadKey?: number; onShowInList: (inquiryId: string) => void }> = ({
  inquiryId,
  reloadKey = 0,
  onShowInList,
}) => {
  const { jwtToken } = useAuth();
  const [flow, setFlow] = useState<QuotationFlowDetail | null>(null);
  useEffect(() => {
    let live = true;
    setFlow(null);
    if (!jwtToken) return;
    quotationFlowApi
      .detail(jwtToken, inquiryId)
      .then((d) => live && setFlow(d))
      .catch(() => live && setFlow(null));
    return () => {
      live = false;
    };
  }, [jwtToken, inquiryId, reloadKey]);
  if (!flow || !flow.onTechnicalOfficePath) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-white px-3 py-1.5 text-[13px]" data-testid="sales-technical-path-bar">
      <span className="font-semibold text-[#002f60]">
        Where now · {flow.inquiryNumber} V{flow.versionNo}:
      </span>
      <StatusText label={flow.whereNow} tone={toStatusTone(flow.toStatus)} />
      {flow.priority === 'URGENT' && <PriorityBadge priority={flow.priority} />}
      <span className="ml-auto" />
      <WorkflowButton inquiryId={flow.inquiryId} />
      <button type="button" className="eq-btn2" onClick={() => onShowInList(flow.inquiryId)}>
        Show in list
      </button>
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
 * path list). A quotation opens from it for editing in the register's editor, with a way back to the list.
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
  return (
    <div className="space-y-3" data-testid="sales-quotation-editor">
      <button type="button" className="eq-btn2" onClick={() => onShowInList(editing.inquiryId)} data-testid="sales-back-to-quotations">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to quotations
      </button>
      {open.id && <WhereNowBar inquiryId={open.id} reloadKey={open.changeNo} onShowInList={(id) => onShowInList(id)} />}
      <InquiryQuotationWorkspace
        key={editing.inquiryId ?? 'all'}
        title={SALES_REGISTER_TITLE}
        onAddNotification={onAddNotification}
        initialInquiryId={editing.inquiryId ?? undefined}
        initialTab={editing.workflowTab ? 'workflow_status' : undefined}
        onNewInquiry={onNewQuotation}
        onOpenInquiry={(id, changeNo) => setOpen({ id, changeNo })}
      />
    </div>
  );
};
