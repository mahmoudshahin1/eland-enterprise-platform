import React from 'react';
import type { FlowEvent } from '../../services/quotationFlowApiService';

/** One line of the history: who, what, and where the quotation went. */
export function historyLine(e: FlowEvent): string {
  const parts: string[] = [e.actionLabel];
  if (e.fromName && e.targetName) parts.push(`${e.fromName} → ${e.targetName}`);
  else if (e.targetName) parts.push(`to ${e.targetName}`);
  else if (e.fromName) parts.push(`from ${e.fromName}`);
  if (e.ownerFrom && e.ownerTo && e.ownerFrom !== e.ownerTo) parts.push(`owner: ${e.ownerFrom} → ${e.ownerTo}`);
  return parts.join(' · ');
}

/**
 * The quotation's history for internal staff (R13-3, rule 14): who did what and when, the status it moved to, any owner
 * change, the comment, and the reason of a Reject. Customers never get this screen: the server refuses them.
 */
export const FlowHistory: React.FC<{ events: FlowEvent[] }> = ({ events }) => {
  if (events.length === 0) return <p className="text-[13px] text-slate-500">Nothing has happened to this quotation yet.</p>;
  return (
    <ol className="space-y-2" data-testid="flow-history">
      {events.map((e) => (
        <li key={e.id} className="border-l-2 border-[#ccdcec] pl-3 text-[13px]" data-testid="flow-history-item">
          <div className="font-semibold text-[#002f60]">{historyLine(e)}</div>
          <div className="text-slate-600">
            {e.actorName ?? 'System'} · {new Date(e.createdAt).toLocaleString('en-GB')} · V{e.versionNo}
          </div>
          {e.rejectReason && <div>Reason: <b>{e.rejectReason}</b></div>}
          {e.comment && <div className="whitespace-pre-line text-slate-700">{e.comment}</div>}
        </li>
      ))}
    </ol>
  );
};
