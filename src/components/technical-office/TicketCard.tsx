import React from 'react';
import { MessageSquare } from 'lucide-react';
import { ProcessBadge } from './ProcessBadge';

export interface TicketCardProps {
  requestNumber: string;
  customerName: string;
  construction: string;
  stateLabel: string;
  processCode: string | null;
  holderName: string | null;
  ageLabel: string;
  commentCount?: number;
  actions?: React.ReactNode;
}

/** One request as a card: same facts and actions as a table row. */
export const TicketCard: React.FC<TicketCardProps> = ({
  requestNumber,
  customerName,
  construction,
  stateLabel,
  processCode,
  holderName,
  ageLabel,
  commentCount,
  actions,
}) => (
  <article className="flex flex-col gap-2 rounded-none border border-slate-200 bg-white p-3 text-xs shadow-sm">
    <header className="flex items-start justify-between gap-2">
      <p className="font-mono text-[11px] font-bold text-slate-900">{requestNumber}</p>
      <ProcessBadge processCode={processCode} />
    </header>
    <p className="line-clamp-2 font-medium text-slate-800">{construction}</p>
    <p className="text-[11px] text-slate-500">{customerName}</p>
    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
      <span className=" border border-slate-300 bg-slate-50 px-2 py-0.5 font-bold text-slate-700">{stateLabel}</span>
      <span className="text-slate-500">{holderName ? `Held by ${holderName}` : 'Unassigned'}</span>
      <span className="tabular-nums text-slate-400">{ageLabel}</span>
      {typeof commentCount === 'number' && (
        <span className="inline-flex items-center gap-0.5 tabular-nums text-slate-500">
          <MessageSquare className="h-3 w-3" />
          {commentCount}
        </span>
      )}
    </div>
    {actions && <div className="mt-auto flex flex-wrap gap-1.5 pt-1">{actions}</div>}
  </article>
);
