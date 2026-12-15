import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Banknote,
  Bot,
  Calculator,
  Check,
  ClipboardList,
  Copy,
  Headphones,
  Layers,
  Pencil,
  Ruler,
  Save,
  UserRound,
  Ship,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { CUSTOMER_HOME_PATH, CUSTOMER_INQUIRIES_PATH, customerPathForTab } from '../../app/shellRoutes';
import { Badge, Drawer } from '../ui';
import { WoodenDrumIcon } from '../common/WoodenDrumIcon';
import { SupportChatPanel } from './SupportChatPanel';
import { customerFacingInquiryStatusLabel, customerFacingInquiryStatusTone } from './customerInquiryListPresentation';
import { inquiryVersionLabel } from '../../domain/inquiryVersioning';
import {
  calculateInquiryPhaseProgress,
  customerBannerIdentity,
  resolveInquiryLifecycleSteps,
} from './customerInquiryDetailPresentation';
import { InquiryLifecycleStepper } from './InquiryLifecycleStepper';
import { InquiryCompletenessGauge } from './InquiryCompletenessGauge';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

export function CustomerInquiryDetailHero({
  inquiry,
  actions,
  totalContractValueSlot,
  headerForm,
}: {
  inquiry: CommercialInquiryDto;
  actions?: React.ReactNode;
  totalContractValueSlot?: React.ReactNode;
  totalContractValuePlacement?: 'titleAccessory' | 'actions';
  headerForm?: any;
}) {
  const lifecycleSteps = resolveInquiryLifecycleSteps(inquiry);
  const identity = customerBannerIdentity(inquiry);
  // rc7: progress follows the four phases (Draft, Submitted, Approved, Order) — 100% when the order exists.
  const completeness = calculateInquiryPhaseProgress(lifecycleSteps, lifecycleSteps[3]?.state === 'current');
  void headerForm;

  return (
    <section
      aria-label="Inquiry Header Hero"
      className="bg-[#0050a2] text-white px-[22px] py-4 select-none"
    >
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          {/* Breadcrumbs */}
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[12px] text-[#ccdcec]">
            <Link to={CUSTOMER_HOME_PATH} className="hover:text-white transition-colors">
              Home
            </Link>
            <span aria-hidden="true">/</span>
            <Link to={CUSTOMER_INQUIRIES_PATH} className="hover:text-white transition-colors">
              My Inquiries
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-white font-semibold">{identity.breadcrumbLeaf}</span>
          </nav>

          {/* Title, version, status and reference on one line */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-[26px] font-normal uppercase leading-tight text-white">{identity.title}</h1>
            <span data-testid="version-label" className="text-[11px] font-bold px-2 py-0.5 bg-white/15 text-white font-mono">
              {inquiryVersionLabel(inquiry).text}
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 bg-white/15 text-white font-sans">
              {customerFacingInquiryStatusLabel(inquiry.status, inquiry.commercialMetadata)}
            </span>
            {identity.secondaryRef && (
              <span className="font-mono text-xs tabular-nums text-white/75">{identity.secondaryRef}</span>
            )}
          </div>

          {/* Embedded Action Toolbar */}
          {actions && <div className="pt-1">{actions}</div>}
        </div>

        {/* Stepper + completeness gauge (+ optional Total Contract Value below) */}
        <div className="flex flex-col gap-2.5 self-start xl:self-center bg-[#003d7c] px-4 py-3 border border-[#3373b5] min-w-[320px] sm:min-w-[400px]">
          <div className="flex items-center justify-between gap-4 sm:gap-6">
            <InquiryLifecycleStepper steps={lifecycleSteps} />
            <div className="h-10 w-px bg-white/20 hidden sm:block" aria-hidden="true" />
            <InquiryCompletenessGauge completeness={completeness} />
          </div>
          {totalContractValueSlot && (
            <div className="border-t border-white/15 pt-2.5">
              {totalContractValueSlot}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

const heroButtonBaseClass =
  'inline-flex items-center gap-1.5 min-h-[36px] px-3.5 text-[13px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-45 disabled:cursor-not-allowed select-none';

const heroEditButtonClass = `${heroButtonBaseClass} bg-white text-[#0050a2] border border-white hover:bg-[#eef4fa]`;

const heroGhostButtonClass = `${heroButtonBaseClass} bg-transparent text-white border border-[#99b9da] hover:bg-[#003d7c]`;

const heroCalculateButtonClass = `${heroButtonBaseClass} bg-[#f05335] text-black border border-[#f05335] hover:bg-[#f37058] font-bold`;

const heroApproveButtonClass = `${heroButtonBaseClass} bg-white text-[#0050a2] border border-white hover:bg-[#eef4fa] font-bold`;

export function CustomerInquiryPrimaryActions({
  canEdit,
  canSave,
  canCalculate,
  canApprove,
  canSendToSales = false,
  canCancel,
  canCopy,
  canCreateRevision,
  canDiscardRevision,
  calculateLabel,
  savingHeader,
  costingLoading,
  hasLines,
  onEdit,
  onSave,
  onCalculate,
  onApprove,
  onSendToSales,
  onCancel,
  onCopy,
  onCreateRevision,
  onDiscardRevision,
  editHidden = false,
  editBlockedReason,
}: {
  /** Item 8: an approved or earlier version shows no Edit or Save at all. */
  editHidden?: boolean;
  /** Why Edit is disabled, shown on the button. */
  editBlockedReason?: string | null;
  canEdit: boolean;
  canSave: boolean;
  canCalculate: boolean;
  canApprove: boolean;
  canSendToSales?: boolean;
  canCancel: boolean;
  canCopy: boolean;
  canCreateRevision?: boolean;
  canDiscardRevision?: boolean;
  calculateLabel?: string;
  savingHeader: boolean;
  costingLoading: boolean;
  hasLines: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCalculate: () => void;
  onApprove: () => void;
  onSendToSales?: () => void;
  onCancel: () => void;
  onCopy: () => void;
  onCreateRevision?: () => void;
  onDiscardRevision?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Inquiry actions">
      {canCreateRevision ? (
        <button type="button" className={heroGhostButtonClass} onClick={onCreateRevision}>
          <Pencil className="h-3.5 w-3.5" />
          <span>Copy to new version</span>
        </button>
      ) : editHidden ? null : (
        <button
          type="button"
          className={heroEditButtonClass}
          onClick={onEdit}
          disabled={!canEdit}
          title={!canEdit && editBlockedReason ? editBlockedReason : undefined}
        >
          <Pencil className="h-3.5 w-3.5 text-slate-700" />
          <span>Edit</span>
        </button>
      )}
      {editHidden ? null : (
        <button type="button" className={heroGhostButtonClass} onClick={onSave} disabled={!canSave || savingHeader}>
          <Save className="h-3.5 w-3.5" />
          <span>{savingHeader ? 'Saving…' : 'Save'}</span>
        </button>
      )}
      <button
        type="button"
        data-tour="inquiry-calculate"
        className={heroCalculateButtonClass}
        onClick={onCalculate}
        disabled={!canCalculate || costingLoading || !hasLines}
      >
        <Calculator className="h-3.5 w-3.5 text-white/95" />
        <span>{costingLoading ? 'Processing…' : calculateLabel || 'Calculate'}</span>
      </button>
      {canSendToSales && !costingLoading ? (
        <button
          type="button"
          data-tour="inquiry-send-to-sales"
          className={heroApproveButtonClass}
          onClick={onSendToSales}
        >
          <Check className="h-3.5 w-3.5" />
          <span>Approve &amp; Send to Sales</span>
        </button>
      ) : null}
      {canApprove ? (
        <button
          type="button"
          data-tour="inquiry-quotation-approve"
          className={heroApproveButtonClass}
          onClick={onApprove}
        >
          <Check className="h-3.5 w-3.5" />
          <span>Approve Quotation</span>
        </button>
      ) : null}
      <button type="button" className={heroGhostButtonClass} onClick={onCancel} disabled={!canCancel}>
        <XCircle className="h-3.5 w-3.5" />
        <span>Cancel</span>
      </button>
      {canDiscardRevision ? (
        <button type="button" className={heroGhostButtonClass} onClick={onDiscardRevision}>
          <span>Discard Revision</span>
        </button>
      ) : null}
      <button type="button" className={heroGhostButtonClass} onClick={onCopy} disabled={!canCopy}>
        <Copy className="h-3.5 w-3.5" />
        <span>Copy</span>
      </button>
    </div>
  );
}

export function CustomerInquirySummaryRail({
  inquiry,
  lineCount,
  totalQuantityMeters,
}: {
  inquiry: CommercialInquiryDto;
  lineCount: number;
  totalQuantityMeters: number;
}) {
  const rows = [
    { label: 'Customer', value: inquiry.customerName || '—' },
    { label: 'Project', value: inquiry.projectName || '—' },
    { label: 'Currency', value: inquiry.currency || '—' },
    { label: 'No. of Lines', value: String(lineCount) },
    {
      label: 'Total Quantity',
      value: `${Math.round(totalQuantityMeters).toLocaleString('en-GB')} m`,
    },
    { label: 'Status', value: customerFacingInquiryStatusLabel(inquiry.status), status: true },
  ];
  return (
    <section className="rounded-none border border-slate-200 bg-white overflow-hidden">
      <div className="px-4 py-3 flex items-center gap-2 border-b border-slate-100">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-none bg-sky-50 text-sky-700">
          <ClipboardList className="h-3.5 w-3.5" />
        </span>
        <h2 className="text-sm font-bold font-display text-brand-800">Inquiry Summary</h2>
      </div>
      <dl className="px-4 py-3 space-y-2.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start justify-between gap-3 text-[13px]">
            <dt className="text-slate-500">{row.label}</dt>
            <dd className={`text-right font-semibold ${row.status ? 'text-slate-500 italic' : 'text-slate-800'}`}>
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CustomerInquiryAssistanceRail({
  chatOpen,
  chatChannel,
  onOpenChat,
  onCloseChat,
}: {
  chatOpen: boolean;
  chatChannel: 'AI_ASSISTANT' | 'ENGINEER';
  onOpenChat: (channel: 'AI_ASSISTANT' | 'ENGINEER') => void;
  onCloseChat: () => void;
}) {
  const navigate = useNavigate();
  return (
    <>
      <section className="rounded-none border border-slate-200 bg-white p-4">
        <div className="flex items-start gap-3">
          <span className="h-9 w-9 rounded-none bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
            <Headphones className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold font-display text-slate-900">Need Assistance?</h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Chat with our AI Assistant or speak with a Technical Office Engineer.
            </p>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          <button
            type="button"
            onClick={() => onOpenChat('AI_ASSISTANT')}
            className="w-full inline-flex items-center justify-center gap-2 h-9 rounded-none bg-[#0050a2] hover:bg-[#0050a2] text-white text-[13px] font-semibold"
          >
            <Bot className="h-3.5 w-3.5" />
            Chat with AI Assistant
          </button>
          <button
            type="button"
            onClick={() => onOpenChat('ENGINEER')}
            className="w-full inline-flex items-center justify-center gap-2 h-9 rounded-none border border-slate-200 bg-white text-slate-700 text-[13px] font-semibold hover:bg-slate-50"
          >
            <UserRound className="h-3.5 w-3.5" />
            Talk to an Engineer
          </button>
        </div>
      </section>
      <Drawer open={chatOpen} onClose={onCloseChat} title="Chat with our Support Team">
        <div className="-m-5">
          <SupportChatPanel
            compact
            initialChannel={chatChannel}
            onNewCase={() => {
              onCloseChat();
              navigate(`${customerPathForTab('support')}?new=1`);
            }}
            onOpenCase={(id) => {
              onCloseChat();
              navigate(`${customerPathForTab('support')}?case=${encodeURIComponent(id)}`);
            }}
          />
        </div>
      </Drawer>
    </>
  );
}

export function CustomerInquiryFooterKpis({
  totalLines,
  totalDrums,
  totalLength,
  estimatedValueLabel,
  freightCostLabel,
  grandTotalLabel,
  totalsPending,
  incoterm,
  destination,
  containerType,
}: {
  totalLines: number;
  totalDrums: number;
  totalLength: number;
  estimatedValueLabel: string | null;
  freightCostLabel?: string | null;
  grandTotalLabel?: string | null;
  totalsPending?: boolean;
  incoterm?: string | null;
  destination?: string | null;
  containerType?: string | null;
}) {
  const showFreightBreakdown = Boolean(freightCostLabel && grandTotalLabel);
  const pendingNote = totalsPending ? 'Recalculate to update totals' : null;

  const cards = [
    {
      label: 'Total Lines',
      value: String(totalLines),
      icon: Layers,
      wrap: 'bg-sky-50 text-sky-700',
      helper: null as string | null,
      isGrandTotal: false,
    },
    {
      label: 'Total Drums',
      value: String(totalDrums),
      icon: WoodenDrumIcon,
      wrap: 'bg-slate-100 text-slate-600',
      helper: null,
      isGrandTotal: false,
    },
    {
      label: 'Total Length (m)',
      value: Math.round(totalLength).toLocaleString('en-GB'),
      icon: Ruler,
      wrap: 'bg-brand-50 text-brand-700',
      helper: null,
      isGrandTotal: false,
    },
    {
      label: showFreightBreakdown ? 'Products Subtotal' : 'Estimated Value',
      value: estimatedValueLabel || '—',
      icon: Banknote,
      wrap: 'bg-amber-50 text-amber-700',
      helper: pendingNote
        ? pendingNote
        : showFreightBreakdown
          ? 'Ex-Works / Cable value'
          : estimatedValueLabel
            ? null
            : 'Shown when a selling price is available',
      isGrandTotal: false,
    },
    ...(showFreightBreakdown
      ? [
          {
            label: `Sea Freight (${containerType || '20STD'})`,
            value: freightCostLabel || '—',
            icon: Ship,
            wrap: 'bg-blue-50 text-blue-700',
            helper: pendingNote || (destination ? `To ${destination}` : 'Container shipping'),
            isGrandTotal: false,
          },
          {
            label: `Grand Total (${incoterm || 'DAP'})`,
            value: grandTotalLabel || '—',
            icon: Sparkles,
            wrap: 'bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500/30',
            helper: pendingNote || 'All Inclusive: Products + Freight',
            isGrandTotal: true,
          },
        ]
      : []),
  ];

  return (
    <div
      className={`grid gap-3.5 ${
        showFreightBreakdown
          ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-[minmax(100px,0.7fr)_minmax(100px,0.7fr)_minmax(120px,0.9fr)_minmax(180px,1.4fr)_minmax(150px,1.1fr)_minmax(200px,1.5fr)]'
          : 'grid-cols-2 xl:grid-cols-4'
      }`}
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className={`rounded-none border border-slate-200 bg-white p-4 shadow-sm min-w-0 transition-colors ${
              card.isGrandTotal ? 'bg-brand-500 from-white border-emerald-300' : ''
            }`}
          >
            <div className="flex items-center gap-2.5 text-slate-500">
              <span className={`inline-flex h-8 w-8 items-center justify-center rounded-none shrink-0 ${card.wrap}`}>
                <Icon className="h-4 w-4" />
              </span>
              <span className={`text-[12px] font-semibold leading-tight text-slate-600 ${card.isGrandTotal ? 'font-bold text-emerald-950' : ''}`}>
                {card.label}
              </span>
            </div>
            <p className={`mt-2.5 text-xl leading-tight font-display font-bold tabular-nums whitespace-nowrap ${
              card.isGrandTotal ? 'text-emerald-900 font-black' : 'text-brand-800'
            }`}>
              {card.value}
            </p>
            {card.helper ? (
              <p className={`mt-1 text-[11px] break-words ${card.isGrandTotal ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`}>
                {card.helper}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
