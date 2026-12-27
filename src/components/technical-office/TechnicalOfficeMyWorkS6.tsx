import React, { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { useNavigate } from 'react-router-dom';
import { Eye, Pencil, RefreshCw } from 'lucide-react';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { useAuth } from '../../context/AuthContext';
import { internalPathForTab } from '../../app/shellRoutes';
import { fetchEngineerMyWork } from '../../services/technicalOfficeV3ApiService';
import { TechnicalOfficeWorkTable } from './TechnicalOfficeWorkTable';
import { TechnicalOfficeLoading } from './TechnicalOfficeLoading';
import { engineerNextAction, type TechnicalOfficeWorkItem } from './technicalOfficeWorkPresentation';

/**
 * Item 13: the engineer lands here. Every item assigned or delegated to them, most urgent first, in the
 * same row design as the manager dashboard (item 12). The next step sits on each row, and a click on a
 * row opens it (the design workbench for work in progress, the request page otherwise).
 */
export const TechnicalOfficeMyWorkS6: React.FC<{
  onOpenDesign?: (requestId: string) => void;
}> = ({ onOpenDesign }) => {
  const { jwtToken, hasPermission } = useAuth();
  const navigate = useNavigate();
  // The inquiry number opens the inquiry's own screen, for a user who may open inquiries.
  const openInquiry = hasPermission('salesQuotations')
    ? (inquiryId: string) => navigate(internalPathForTab('sales_quotations'), { state: { inquiryId } })
    : undefined;
  const [items, setItems] = useState<TechnicalOfficeWorkItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchEngineerMyWork(jwtToken);
      setItems([...(res.activeEditing || []), ...(res.awaitingApprovalReadOnly || [])]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load My Work.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const openRequestPage = (item: TechnicalOfficeWorkItem) => navigate(`/internal/technical-office/requests/${encodeURIComponent(item.id)}`);

  const open = (item: TechnicalOfficeWorkItem) => {
    const next = engineerNextAction(item);
    if (next.target === 'design' && onOpenDesign) onOpenDesign(item.id);
    else openRequestPage(item);
  };

  const renderActions = (item: TechnicalOfficeWorkItem) => {
    const next = engineerNextAction(item);
    return (
      <div className="flex flex-wrap items-center gap-1.5" data-row-click="ignore">
        {item.isDelegated && (
          <span className="border border-accent-500 bg-accent-50 px-2 py-0.5 text-[12px] font-semibold text-accent-700">Delegated</span>
        )}
        {/* Item 10.2: no primary on a list; the next step is a row action. */}
        <button type="button" className="eq-btn2 whitespace-nowrap !border-transparent !bg-tint" data-action="next-step" onClick={() => open(item)}>
          {next.target === 'design' ? <Pencil className="h-[18px] w-[18px]" aria-hidden /> : <Eye className="h-[18px] w-[18px]" aria-hidden />} {next.label}
        </button>
        {next.target === 'design' && (
          <RowMenu label={`More for ${item.requestNumber}`}>
            <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => openRequestPage(item)}>
              Request details
            </button>
          </RowMenu>
        )}
      </div>
    );
  };

  if (loading && !items) return <TechnicalOfficeLoading text="Loading your assigned and delegated work…" />;

  return (
    <div className="space-y-5">
      {error && <ErrorState title="Your assigned work could not be loaded" message={error} next="Press Refresh to try again." />}

      <section className="eq-panel p-0 overflow-visible" aria-labelledby="to-my-work-title">
        <header className="border-b border-line px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <h2 id="to-my-work-title" className="eq-h2">
              My work
            </h2>
            <p className="text-[12px] text-muted">
              Everything assigned or delegated to you, most urgent first. Requests waiting for Tech Lead approval are read-only.
            </p>
          </div>
          <button type="button" className="eq-btn2" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
          </button>
        </header>
        <TechnicalOfficeWorkTable
          items={items || []}
          onOpenRequest={open}
          onOpenRequestDetails={openRequestPage}
          onOpenInquiry={openInquiry}
          renderActions={renderActions}
          order="urgent"
          defaultExpanded
          showAssignee={false}
          caption="My work"
          emptyText="Nothing is assigned or delegated to you right now."
        />
      </section>
    </div>
  );
};
