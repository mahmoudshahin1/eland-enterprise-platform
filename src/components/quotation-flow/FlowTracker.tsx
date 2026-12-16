import React from 'react';
import { TO_STATUS_LABEL } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { FlowCountersPanel, PriorityBadge, StatusText, toStatusTone } from './FlowBits';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The request progress tracker, like the Approval Cycle: where the quotation is now, the counters,
 * every version newest on top, and every step taken with who, when and the comment.
 */
export const FlowTracker: React.FC<{ flow: QuotationFlowDetail; onOpenVersion?: (inquiryId: string) => void }> = ({ flow, onOpenVersion }) => (
  <div className="space-y-4" data-testid="flow-tracker">
    <div className="eq-card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-[#002f60]">{flow.inquiryNumber}</span>
        <span className="text-slate-500">V{flow.versionNo}</span>
        <PriorityBadge priority={flow.priority} />
        {flow.marketRegionLabel && <span className="border border-[#ccdcec] px-2 py-0.5 text-[12px]">{flow.marketRegionLabel}</span>}
        <StatusText label={flow.whereNow} tone={toStatusTone(flow.toStatus)} />
      </div>
      {flow.lastComment && (
        <div className="border-l-4 border-[#f05335] bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
          <span className="font-semibold">Last comment: </span>
          {flow.lastComment}
        </div>
      )}
      <FlowCountersPanel counters={flow.counters} />
    </div>

    {flow.versions.length > 0 && (
      <div className="eq-card p-4">
        <h3 className="mb-2 font-bold text-[#002f60]">Versions</h3>
        <table className="eq-table w-full text-[13px]">
          <thead>
            <tr>
              <th className="text-left">Version</th>
              <th className="text-left">Created</th>
              <th className="text-left">Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {flow.versions.map((v) => (
              <tr key={v.id} className={v.id === flow.inquiryId ? 'bg-[#f2f6fb]' : undefined}>
                <td className="font-semibold">
                  V{v.versionNo} {v.isCurrent && <span className="ml-1 text-[11px] font-normal text-green-700">current</span>}
                </td>
                <td>{when(v.createdAt)}</td>
                <td>
                  {!v.isCurrent && v.stage === 'CLOSED'
                    ? 'Superseded by a newer version'
                    : v.toStatus === 'NOT_SENT'
                      ? 'With Sales'
                      : TO_STATUS_LABEL[v.toStatus]}
                </td>
                <td className="text-right">
                  {onOpenVersion && v.id !== flow.inquiryId && (
                    <button type="button" className="eq-btn2" onClick={() => onOpenVersion(v.id)}>Open</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}

    <div className="eq-card p-4">
      <h3 className="mb-3 font-bold text-[#002f60]">Progress</h3>
      {flow.events.length === 0 ? (
        <p className="text-[13px] text-slate-500">Nothing has happened on this quotation yet.</p>
      ) : (
        <ol className="relative space-y-3 border-l-2 border-[#ccdcec] pl-4">
          {flow.events.map((e) => (
            <li key={e.id} className="relative">
              <span className="absolute -left-[23px] top-1 h-3 w-3 border-2 border-white bg-[#0050a2]" aria-hidden />
              <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                <span className="font-semibold text-[#002f60]">{e.actionLabel}</span>
                <span className="text-slate-500">V{e.versionNo}</span>
                <span className="text-slate-600">{e.actorName ?? 'System'}</span>
                {e.targetName && <span className="text-slate-600">→ {e.targetName}</span>}
                {e.answer && <span className="font-semibold">{e.answer === 'AVAILABLE' ? 'Available' : 'Not available'}</span>}
                <span className="ml-auto text-[12px] text-slate-500">{when(e.createdAt)}</span>
              </div>
              {e.comment && <p className="mt-1 whitespace-pre-wrap text-[13px] text-slate-700">{e.comment}</p>}
            </li>
          ))}
        </ol>
      )}
    </div>
  </div>
);
