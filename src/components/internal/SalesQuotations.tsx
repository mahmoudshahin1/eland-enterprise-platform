import { PageHeader } from '../ui/PageHeader';
import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { FilePlus2 } from 'lucide-react';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab, isInternalNewInquiryPath } from '../../app/shellRoutes';
import { InquiryQuotationWorkspace } from '../inquiry-quotation/InquiryQuotationWorkspace';
import { SystemNotification } from '../../types';
import { CustomCableQueue } from '../custom-cable/CustomCableQueue';
import { SalesWorkbench } from '../sales/SalesWorkbench';
import { RfqIntakeWorkspace } from '../inquiry-quotation/RfqIntakeWorkspace';
import type { SalesStatusCounts } from '../../domain/salesStatusGroups';
import { SalesTechnicalPathWorkspace } from '../quotation-flow/SalesTechnicalPathWorkspace';
import { useAuth } from '../../context/AuthContext';
import { quotationFlowApi, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { PriorityBadge, StatusText, toStatusTone } from '../quotation-flow/FlowBits';
import { salesFiltersFromSearch } from '../dashboard/dashboardLinks';
import { SALES_REGISTER_TITLE } from '../../domain/salesQuotationNumber';
import { WorkflowButton } from '../quotation-flow/WorkflowButton';

interface SalesQuotationsProps {
  onAddNotification?: (notif: SystemNotification) => void;
}

type Tab = 'requests' | 'rfq_intake' | 'custom_cables' | 'quotations' | 'technical_path';
/** Tabs a link may open with ?tab= (the sidebar's Quotations and Customer requests entries use it). */
const LINKABLE_TABS: readonly Tab[] = ['requests', 'custom_cables', 'quotations', 'technical_path'];
const isLinkableTab = (value: string | null): value is Tab => Boolean(value) && (LINKABLE_TABS as readonly string[]).includes(value as string);

/**
 * Slim bar above Inquiries & Quotes: where the selected inquiry is on the Technical Office path, with a
 * button to open the path. Hidden when the path cannot be read (for example a role without access).
 */
const TechnicalPathBar: React.FC<{ inquiryId: string; reloadKey?: number; onOpenPath: (inquiryId: string) => void }> = ({
  inquiryId,
  reloadKey = 0,
  onOpenPath,
}) => {
  const { jwtToken } = useAuth();
  const [flow, setFlow] = useState<QuotationFlowDetail | null>(null);
  useEffect(() => {
    let live = true;
    setFlow(null);
    if (!jwtToken) return;
    quotationFlowApi
      .detail(jwtToken, inquiryId)
      .then((d) => {
        if (live) setFlow(d);
      })
      .catch(() => {
        if (live) setFlow(null);
      });
    return () => {
      live = false;
    };
  }, [jwtToken, inquiryId, reloadKey]);
  // VIP (Eland) inquiries keep their own flow: no Technical Office bar on them.
  if (!flow || !flow.onTechnicalOfficePath) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-white px-3 py-1.5 text-[13px]" data-testid="sales-technical-path-bar">
      <span className="font-semibold text-[#002f60]">
        Technical Office path · {flow.inquiryNumber} V{flow.versionNo}:
      </span>
      <StatusText label={flow.whereNow} tone={toStatusTone(flow.toStatus)} />
      {flow.priority === 'URGENT' && <PriorityBadge priority={flow.priority} />}
      <span className="ml-auto" />
      <WorkflowButton inquiryId={flow.inquiryId} />
      <button type="button" className="eq-btn2" onClick={() => onOpenPath(flow.inquiryId)}>
        Open path
      </button>
    </div>
  );
};

/** New Quotation is a page of its own (header and breadcrumb of its own). */
const isNewQuotationTab = (tab: Tab): boolean => tab === 'rfq_intake';

const tabClass = (active: boolean) =>
  `border-b-[3px] px-[14px] py-3 text-[14px] tabular-nums ${
    active ? 'border-accent-500 text-brand-500 font-bold' : 'border-transparent text-black hover:text-brand-500'
  }`;

export const SalesQuotations: React.FC<SalesQuotationsProps> = ({ onAddNotification }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // /internal/new-inquiry opens this page on New Quotation: Sales starts a quotation for a chosen customer.
  const onNewInquiryPath = isInternalNewInquiryPath(location.pathname);
  const stateInquiryId = (location.state as { inquiryId?: string } | null)?.inquiryId;
  // Deep links: ?inquiry=<id> opens Inquiries & Quotes; ?request=<id> focuses Sales Requests / TCR;
  // ?tab=technical_path&inquiry=<id> (Technical Office path notifications) opens the path on that inquiry.
  const inquiryParam = searchParams.get('inquiry') || undefined;
  const requestParam = searchParams.get('request');
  const tabParam = searchParams.get('tab');
  const deepInquiryId = inquiryParam || stateInquiryId;
  const pathDeepLink = tabParam === 'technical_path';
  const [tab, setTab] = useState<Tab>(
    onNewInquiryPath ? 'rfq_intake' : pathDeepLink ? 'technical_path' : deepInquiryId && !requestParam ? 'quotations' : isLinkableTab(tabParam) ? tabParam : 'requests'
  );
  const [quotationInquiryId, setQuotationInquiryId] = useState<string | undefined>(deepInquiryId);
  // The inquiry open in Inquiries & Quotes now: a copy to a new version or another row moves the path bar.
  const [openQuotation, setOpenQuotation] = useState<{ id: string | null; changeNo: number }>({ id: deepInquiryId ?? null, changeNo: 0 });
  const [pathInquiryId, setPathInquiryId] = useState<string | undefined>(pathDeepLink ? inquiryParam : undefined);
  const [intakeNotice, setIntakeNotice] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [counts, setCounts] = useState<SalesStatusCounts | null>(null);
  const [cableCounts, setCableCounts] = useState<number | null>(null);

  useEffect(() => {
    if (onNewInquiryPath) setTab('rfq_intake');
  }, [onNewInquiryPath, location.key]);

  // A notification clicked while this page is already open changes only the address.
  useEffect(() => {
    if (!pathDeepLink) return;
    setTab('technical_path');
    if (inquiryParam) setPathInquiryId(inquiryParam);
  }, [pathDeepLink, inquiryParam, location.key]);

  // A notification clicked while this page is open: ?inquiry=<id> opens that quotation (feedback item 5).
  useEffect(() => {
    if (!inquiryParam || pathDeepLink || requestParam || onNewInquiryPath) return;
    setQuotationInquiryId(inquiryParam);
    setTab('quotations');
  }, [inquiryParam, pathDeepLink, requestParam, onNewInquiryPath, location.key]);

  // A sidebar entry clicked while this page is open (?tab=requests, ?tab=quotations ...).
  useEffect(() => {
    if (!onNewInquiryPath && isLinkableTab(tabParam) && tabParam !== 'technical_path') setTab(tabParam);
  }, [tabParam, onNewInquiryPath, location.key]);

  const openPath = (inquiryId: string) => {
    setPathInquiryId(inquiryId);
    setTab('technical_path');
  };

  /** Switching away from New Quotation leaves its address, so the sidebar shows the right entry. */
  const selectTab = (next: Tab) => {
    // New Quotation is its own page (with its own header): it always opens at its own address.
    if (next === 'rfq_intake' && !onNewInquiryPath) {
      navigate(INTERNAL_NEW_INQUIRY_PATH);
      return;
    }
    setTab(next);
    if (onNewInquiryPath && next !== 'rfq_intake') navigate(internalPathForTab('sales_quotations'), { replace: true });
    // Keep the address on the open tab, so the sidebar highlights the matching entry.
    else if (!onNewInquiryPath && isLinkableTab(next) && tabParam !== next) {
      navigate(`${internalPathForTab('sales_quotations')}?tab=${next}`, { replace: true });
    }
  };

  const openNewInquiry = () => {
    if (onNewInquiryPath) setTab('rfq_intake');
    else navigate(INTERNAL_NEW_INQUIRY_PATH);
  };

  return (
    <div className="space-y-4">
      {/* The New Quotation page has its own header and breadcrumb: the workbench header and tabs stay off it. */}
      {!isNewQuotationTab(tab) && (
        <>
      <PageHeader
        className="mb-0"
        title="Sales quotations"
        description="Requests ready for Sales, custom cables back from Costing, and every quotation in one workbench."
        actions={
          <button type="button" className="eq-btn" onClick={openNewInquiry} data-testid="sales-new-inquiry">
            <FilePlus2 className="h-4 w-4" aria-hidden />
            New Quotation
          </button>
        }
      />
      <div role="tablist" aria-label="Sales workspace" className="flex bg-white border border-[#ccdcec]">
        <button type="button" role="tab" aria-selected={tab === 'requests'} className={tabClass(tab === 'requests')} onClick={() => selectTab('requests')}>
          Sales Requests{counts ? ` (${counts.all})` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'rfq_intake'} className={tabClass(tab === 'rfq_intake')} onClick={() => selectTab('rfq_intake')}>
          New Quotation
        </button>
        <button type="button" role="tab" aria-selected={tab === 'custom_cables'} className={tabClass(tab === 'custom_cables')} onClick={() => selectTab('custom_cables')}>
          Custom Cables Ready for Sales{cableCounts !== null ? ` (${cableCounts})` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'quotations'} className={tabClass(tab === 'quotations')} onClick={() => selectTab('quotations')}>
          {SALES_REGISTER_TITLE}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'technical_path'} className={tabClass(tab === 'technical_path')} onClick={() => selectTab('technical_path')}>
          Technical Office path
        </button>
      </div>
        </>
      )}

      <div hidden={tab !== 'requests'}>
        <SalesWorkbench
          focusRequestId={requestParam}
          onStatusCounts={setCounts}
          onOpenQuotation={(inquiryId) => {
            setQuotationInquiryId(inquiryId);
            setTab('quotations');
          }}
        />
      </div>
      {tab === 'rfq_intake' && (
        <RfqIntakeWorkspace
          onCancel={() => selectTab('requests')}
          onCreated={(inquiry, { mode, sent, notice }) => {
            if (mode !== 'draft') {
              // Sent (or the send did not go through): open it on the Technical Office path, where Sales sees
              // where it is now and can send it again.
              const where = mode === 'costing' ? 'Costing' : 'the Technical Office';
              setIntakeNotice(
                notice || !sent
                  ? { text: notice ?? `${inquiry.inquiryNumber} was saved but not sent.`, tone: 'warn' }
                  : { text: `${inquiry.inquiryNumber} was sent to ${where}.`, tone: 'ok' }
              );
              setPathInquiryId(inquiry.id);
              setTab('technical_path');
              if (onNewInquiryPath) {
                navigate(`${internalPathForTab('sales_quotations')}?tab=technical_path&inquiry=${encodeURIComponent(inquiry.id)}`, { replace: true });
              }
              return;
            }
            setIntakeNotice(notice ? { text: notice, tone: 'warn' } : null);
            setQuotationInquiryId(inquiry.id);
            setTab('quotations');
            if (onNewInquiryPath) {
              navigate(`${internalPathForTab('sales_quotations')}?inquiry=${encodeURIComponent(inquiry.id)}`, { replace: true });
            }
          }}
        />
      )}
      <div hidden={tab !== 'custom_cables'}>
        <CustomCableQueue stage="sales" onStatusCounts={(c) => setCableCounts(c.all)} />
      </div>
      {(tab === 'quotations' || tab === 'technical_path') && intakeNotice && (
        <div
          role={intakeNotice.tone === 'warn' ? 'alert' : 'status'}
          className={`flex items-start gap-3 border px-3 py-2 text-[13px] ${
            intakeNotice.tone === 'warn' ? 'border-[#f05335] bg-[#fdf0ed]' : 'border-[#0050a2] bg-[#f4f8fc] text-[#002f60]'
          }`}
        >
          <span className="flex-1">{intakeNotice.text}</span>
          <button type="button" className="text-[#0050a2] hover:underline" onClick={() => setIntakeNotice(null)}>Dismiss</button>
        </div>
      )}
      {tab === 'quotations' && openQuotation.id && (
        <TechnicalPathBar inquiryId={openQuotation.id} reloadKey={openQuotation.changeNo} onOpenPath={openPath} />
      )}
      {tab === 'quotations' && (
        <InquiryQuotationWorkspace
          key={quotationInquiryId ?? 'all'}
          title={SALES_REGISTER_TITLE}
          onAddNotification={onAddNotification}
          initialInquiryId={quotationInquiryId}
          initialTab={tabParam === 'workflow' || tabParam === 'workflow_status' ? 'workflow_status' : undefined}
          onNewInquiry={openNewInquiry}
          onOpenInquiry={(id, changeNo) => setOpenQuotation({ id, changeNo })}
        />
      )}
      {tab === 'technical_path' && (
        <SalesTechnicalPathWorkspace
          initialInquiryId={pathInquiryId}
          initialFilters={salesFiltersFromSearch(location.search)}
          onOpenQuotation={(inquiryId) => {
            setQuotationInquiryId(inquiryId);
            setTab('quotations');
          }}
        />
      )}
    </div>
  );
};
