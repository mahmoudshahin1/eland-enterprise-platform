import React from 'react';
import type { InquiryActivityEvent } from '../../services/commercialInquiryApiService';
import { activityActionWords, activityEntityWords } from './activityWords';

/** The Activity and Audit Trail tabs: what happened, who did it and when, in plain words. */
export const InquiryActivityList: React.FC<{ events: InquiryActivityEvent[]; loading: boolean; noun: string }> = ({ events, loading, noun }) => (
  <div className="space-y-3 p-4 sm:p-5">
    <h3 className="eq-h2">Activity & Audit Trail</h3>
    {loading ? (
      <p className="py-6 text-center text-[14px] text-muted">Loading activity…</p>
    ) : events.length === 0 ? (
      <p className="py-6 text-center text-[14px] text-muted">No activity recorded yet.</p>
    ) : (
      <ul className="divide-y divide-line text-[14px]" data-testid="inquiry-activity">
        {events.map((event) => {
          const entity = activityEntityWords(event.entity, noun);
          const detail = event.message || event.entityId;
          return (
            <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <p className="break-words font-semibold text-ink">
                  {activityActionWords(event.action)}
                  {entity && <span className="font-normal text-muted"> · {entity}</span>}
                </p>
                {detail && <p className="whitespace-pre-line break-words text-muted">{detail}</p>}
              </div>
              <p className="text-[13px] text-muted">
                {event.actorName || 'System'} · <span className="tabular-nums">{new Date(event.at).toLocaleString()}</span>
              </p>
            </li>
          );
        })}
      </ul>
    )}
  </div>
);
