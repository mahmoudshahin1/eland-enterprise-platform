import React from 'react';
import { TO_STATUS_LABEL } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { FlowCountersPanel, PriorityBadge, StatusText, toStatusTone } from './FlowBits';
import { buildTrackerSteps } from './FlowTrackerModel';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The request progress tracker, like the Approval Cycle: where the quotation is now, the counters,
 * every version newest on top, and every step from Created on, with the department, who, their email,
 * when, a status badge and the working time since the step before.
 */
export const FlowTracker: React.FC<{ flow: QuotationFlowDetail; onOpenVersion?: (inquiryId: string) => void; now?: Date }> = ({ flow, onOpenVersion, now }) => {
  const steps = buildTrackerSteps(flow, now);
  return (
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
        <h3 className="mb-1 font-bold text-[#002f60]">Progress</h3>
        <p className="mb-3 text-[12px] text-slate-500">Oldest first. The time on the left is working time since the step before (Sunday to Thursday).</p>
        {steps.length === 0 ? (
          <p className="text-[13px] text-slate-500">Nothing has happened on this quotation yet.</p>
        ) : (
          <ol className="space-y-0" data-testid="flow-tracker-steps">
            {steps.map((step, i) => (
              <li key={step.key} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3" data-testid="flow-tracker-step">
                <div className="pt-0.5 text-right text-[12px] tabular-nums text-slate-500" title="Working time since the step before">
                  {step.sincePrevious ? `+${step.sincePrevious}` : 'Start'}
                </div>
                <div className={`relative border-l-2 border-[#ccdcec] pb-4 pl-4 ${i === steps.length - 1 ? 'border-l-transparent' : ''}`}>
                  <span className={`absolute -left-[7px] top-1 h-3 w-3 border-2 border-white ${i === steps.length - 1 ? 'bg-[#f05335]' : 'bg-[#0050a2]'}`} aria-hidden />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                    <span className="font-semibold text-[#002f60]">{step.label}</span>
                    {step.versionNo != null && <span className="text-slate-500">V{step.versionNo}</span>}
                    <StatusText label={step.status.label} tone={step.status.tone} />
                    {step.answer && <span className="font-semibold">{step.answer === 'AVAILABLE' ? 'Available' : 'Not available'}</span>}
                    <span className="ml-auto whitespace-nowrap text-[12px] text-slate-500">{when(step.at)}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] text-slate-600">
                    {step.department && <span className="font-semibold uppercase tracking-wide text-[#3373b5]">{step.department}</span>}
                    <span>{step.actorName ?? 'System'}</span>
                    {step.actorEmail && <span className="text-slate-500">{step.actorEmail}</span>}
                    {step.targetName && <span>→ {step.targetName}</span>}
                  </div>
                  {(step.heldFor || (step.fromDepartment && step.toDepartment && step.fromDepartment !== step.toDepartment)) && (
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-slate-600" data-testid="flow-tracker-step-move">
                      {step.fromDepartment && step.toDepartment && step.fromDepartment !== step.toDepartment && (
                        <span>
                          {step.fromDepartment} → <span className="font-semibold text-[#002f60]">{step.toDepartment}</span>
                        </span>
                      )}
                      {step.heldFor && (
                        <span className="tabular-nums" title="Working time until the next step (Sunday to Thursday)">
                          {step.ongoing ? `There ${step.heldFor} so far` : `Stayed ${step.heldFor}`}
                        </span>
                      )}
                    </div>
                  )}
                  {step.comment && <p className="mt-1 whitespace-pre-wrap text-[13px] text-slate-700">{step.comment}</p>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
};
