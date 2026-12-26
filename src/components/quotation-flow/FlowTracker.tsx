import React from 'react';
import { Badge } from '../ui/Badge';
import { TO_STATUS_LABEL } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { FlowCountersPanel, PriorityBadge, StatusText, toStatusTone } from './FlowBits';
import { buildTrackerSteps } from './FlowTrackerModel';
import { LateBadge } from './LateBadge';
import { cairoDateTime } from '../../domain/cairoDateTime';

const when = (iso: string) => cairoDateTime(iso);

/**
 * The request progress tracker, like the Approval Cycle: where the quotation is now, the counters,
 * every version newest on top, and every step from Created on, with the department, who, their email,
 * when, a status badge and the working time since the step before.
 */
export const FlowTracker: React.FC<{ flow: QuotationFlowDetail; onOpenVersion?: (inquiryId: string) => void; now?: Date }> = ({ flow, onOpenVersion, now }) => {
  const steps = buildTrackerSteps(flow, now);
  return (
    <div className="space-y-4" data-testid="flow-tracker">
      <div className="eq-panel eq-panel-pad space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">{flow.inquiryNumber}</span>
          <span className="text-muted">V{flow.versionNo}</span>
          <PriorityBadge priority={flow.priority} />
          {flow.marketRegionLabel && <Badge>{flow.marketRegionLabel}</Badge>}
          <StatusText label={flow.whereNow} tone={toStatusTone(flow.toStatus)} />
          <LateBadge late={flow.late} lateDepartment={flow.lateDepartment} />
        </div>
        {flow.lastComment && (
          <div className="break-words rounded-field border border-line bg-brand-50 px-3.5 py-2.5 text-[14px] text-ink">
            <span className="font-semibold">Last comment: </span>
            {flow.lastComment}
          </div>
        )}
        <FlowCountersPanel counters={flow.counters} />
      </div>

      {flow.versions.length > 0 && (
        <div className="eq-panel overflow-x-auto">
          <h3 className="eq-h2 px-[18px] pb-3 pt-4">Versions</h3>
          <table className="eq-table">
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
                <tr key={v.id} className={v.id === flow.inquiryId ? 'bg-brand-50' : undefined}>
                  <td className="font-semibold">
                    V{v.versionNo} {v.isCurrent && <span className="ml-1 text-[12px] font-normal text-success-600">current</span>}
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

      <div className="eq-panel eq-panel-pad">
        <h3 className="eq-h2 mb-1">Progress</h3>
        <p className="mb-3 text-[13px] text-muted">Oldest first. Each step shows how long the quotation stayed there (working time, Sunday to Thursday).</p>
        {steps.length === 0 ? (
          <p className="text-[14px] text-muted">Nothing has happened on this quotation yet.</p>
        ) : (
          <ol className="space-y-0" data-testid="flow-tracker-steps">
            {steps.map((step, i) => (
              <li key={step.key} data-testid="flow-tracker-step">
                <div className={`relative border-l-2 border-line pb-4 pl-4 ${i === steps.length - 1 ? 'border-l-transparent' : ''}`}>
                  <span className={`absolute -left-[7px] top-1 h-3 w-3 rounded-full border-2 border-white ${i === steps.length - 1 ? 'bg-accent-500' : 'bg-brand-500'}`} aria-hidden />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]">
                    <span className="font-semibold text-ink">{step.label}</span>
                    {step.versionNo != null && <span className="text-muted">V{step.versionNo}</span>}
                    <StatusText label={step.status.label} tone={step.status.tone} />
                    {step.answer && <span className="font-semibold">{step.answer === 'AVAILABLE' ? 'Available' : 'Not available'}</span>}
                    <span className="ml-auto whitespace-nowrap text-[13px] text-muted">{when(step.at)}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-[13px] text-muted">
                    {step.department && <span className="font-semibold text-muted">{step.department}</span>}
                    {/* The name only; the email shows when pointing at it. */}
                    <span title={step.actorEmail ?? undefined}>{step.actorName ?? step.actorEmail ?? 'System'}</span>
                    {step.targetName && <span>→ {step.targetName}</span>}
                  </div>
                  {(step.heldFor || (step.fromDepartment && step.toDepartment && step.fromDepartment !== step.toDepartment)) && (
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-muted" data-testid="flow-tracker-step-move">
                      {step.fromDepartment && step.toDepartment && step.fromDepartment !== step.toDepartment && (
                        <span>
                          {step.fromDepartment} → <span className="font-semibold text-ink">{step.toDepartment}</span>
                        </span>
                      )}
                      {step.heldFor && (
                        <span className="tabular-nums" title="Working time until the next step (Sunday to Thursday)">
                          {step.ongoing ? `There ${step.heldFor} so far` : `Stayed ${step.heldFor}`}
                        </span>
                      )}
                    </div>
                  )}
                  {step.comment && <p className="mt-1 whitespace-pre-wrap break-words text-[14px] text-ink">{step.comment}</p>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
};
