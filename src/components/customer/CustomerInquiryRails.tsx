import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, ClipboardList, Headphones, UserRound } from 'lucide-react';
import { customerPathForTab } from '../../app/shellRoutes';
import { Drawer } from '../ui';
import { SupportChatPanel } from './SupportChatPanel';
import { customerFacingInquiryStatusLabel } from './customerInquiryListPresentation';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

/** The customer inquiry screen's side rails (split out of CustomerInquiryDetailChrome.tsx, item 10.6). */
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
      <section className="eq-panel eq-panel-pad">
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

