import React from 'react';
import type { CustomCableDetailDto } from '../../services/customCableRequestApiService';

const ACTION_LABEL: Record<string, string> = {
  take: 'Taken by the engineer',
  assign: 'Assigned',
  release: 'Released to the pool',
  mark_cable_created: 'Submitted for Tech Lead approval',
  approve: 'Approved and sent to costing',
  return_to_engineer: 'Returned to the engineer',
  reject: 'Rejected',
  cancel: 'Cancelled',
};

type HistoryEvent = {
  id?: string;
  fromDisplayStatus?: string;
  toDisplayStatus?: string;
  notes?: string | null;
  changedByUserName?: string | null;
  createdAt: string;
  metadata?: { executedViaDelegation?: boolean; delegationId?: string };
};

/**
 * Item 16: the request's run history at the bottom of the request page — the persisted workflow events
 * when the detail carries them, and the engineer history (who took, was assigned, submitted…) always.
 */
export const RequestHistoryList: React.FC<{ detail: CustomCableDetailDto & { events?: HistoryEvent[] } }> = ({ detail }) => {
  const events = detail.events || [];
  const history = detail.engineerHistory || [];
  if (events.length === 0 && history.length === 0) {
    return <p className="py-2 text-[13px] eq-muted">No workflow events recorded yet.</p>;
  }
  return (
    <div className="divide-y divide-[#e6eef7] text-[13px]" data-testid="to-run-history">
      <h3 className="eq-h2 pb-2">Run history</h3>
      {events.map((ev, i) => (
        <div key={ev.id || `ev-${i}`} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
          <div>
            <p className="font-semibold text-black">
              {ev.fromDisplayStatus} → {ev.toDisplayStatus}
            </p>
            {ev.notes && <p className="mt-0.5 text-[#3373b5]">{ev.notes}</p>}
            {ev.metadata?.executedViaDelegation && (
              <span className="mt-1 inline-block border border-[#f05335] bg-[#fff4eb] px-2 py-0.5 text-[11px] text-[#f05335]">
                Executed via delegation ({ev.metadata.delegationId})
              </span>
            )}
          </div>
          <div className="text-right text-[12px] eq-muted">
            <div>{ev.changedByUserName || 'System'}</div>
            <div>{new Date(ev.createdAt).toLocaleString()}</div>
          </div>
        </div>
      ))}
      {history.map((h, i) => (
        <div key={`h-${i}`} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
          <p className="font-semibold text-black">
            {ACTION_LABEL[h.action] || h.action}
            {h.holderName ? <span className="font-normal text-slate-600"> · {h.holderName}</span> : null}
          </p>
          <div className="text-right text-[12px] eq-muted">
            <div>{h.byName || 'System'}</div>
            <div>{new Date(h.at).toLocaleString()}</div>
          </div>
        </div>
      ))}
    </div>
  );
};
