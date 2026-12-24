import React from 'react';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { FlowTracker } from './FlowTracker';
import { buildWorkflowView } from './WorkflowModel';
import { formatWorkingDays } from '../../utils/plainCounts';

import { cairoDateTime } from '../../domain/cairoDateTime';

/** Step times in Cairo time, as the tracker and the Sales list. */
const when = (iso: string | null) => cairoDateTime(iso);

/**
 * The Workflow view of one quotation: where it came from, the departments it went through in order,
 * who has it now and for how long, then every step with its times (the request tracker).
 */
export const WorkflowPanel: React.FC<{
  flow: QuotationFlowDetail;
  onOpenVersion?: (inquiryId: string) => void;
  now?: Date;
}> = ({ flow, onOpenVersion, now }) => {
  const view = buildWorkflowView(flow, now);
  return (
    <div className="space-y-4" data-testid="workflow-panel">
      <div className="eq-card grid gap-4 p-4 md:grid-cols-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Came from</div>
          <div className="font-semibold text-[#002f60]" data-testid="workflow-origin">
            {view.origin.label}
            {view.origin.byName ? ` · ${view.origin.byName}` : ''}
          </div>
          <div className="text-[12px] text-slate-500">{when(view.origin.at)}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{view.now.closed ? 'Finished at' : 'Who has it now'}</div>
          <div className="font-semibold text-[#002f60]" data-testid="workflow-now">
            {view.now.department}
            {view.now.holderName ? ` · ${view.now.holderName}` : ''}
          </div>
          <div className="text-[12px] text-slate-600">{view.now.whereNow}</div>
          {view.now.workingFor && (
            <div className="text-[12px] tabular-nums text-slate-500" data-testid="workflow-now-for">
              There {view.now.workingFor} (working time) since {when(view.now.since)}
            </div>
          )}
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total</div>
          <div className="font-semibold tabular-nums text-[#002f60]">
            {formatWorkingDays(view.totalWorkingDays)}
          </div>
          <div className="text-[12px] text-slate-500">{view.steps.length} steps · Sunday to Thursday</div>
        </div>
        {view.route.length > 0 && (
          <ol className="flex flex-wrap items-center gap-1 md:col-span-3" aria-label="Route" data-testid="workflow-route">
            {view.route.map((stop, i) => (
              <li key={`${stop.department}-${i}`} className="flex items-center gap-1">
                {i > 0 && <span aria-hidden className="text-slate-400">→</span>}
                <span
                  className={`border px-2 py-0.5 text-[12px] ${stop.current ? 'border-[#f05335] font-semibold text-[#002f60]' : 'border-[#ccdcec] text-slate-700'}`}
                  aria-current={stop.current ? 'step' : undefined}
                >
                  {stop.department}
                  {stop.visit > 1 ? ` (${stop.visit})` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
      <FlowTracker flow={flow} onOpenVersion={onOpenVersion} now={now} />
    </div>
  );
};
