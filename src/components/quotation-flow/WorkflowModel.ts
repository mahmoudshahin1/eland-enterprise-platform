/**
 * The Workflow view of one quotation (pure): where it came from, the departments it went through in order,
 * who has it now and for how long. Built on the tracker steps, so the times match the tracker.
 */
import { workingMsBetween } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { buildTrackerSteps, formatWorkingDuration, stageDepartment, type TrackerStep } from './FlowTrackerModel';

export interface RouteStop {
  department: string;
  /** Times the quotation arrived here in a row of moves (a return and a resend count again). */
  visit: number;
  current: boolean;
}

export interface WorkflowNow {
  department: string;
  whereNow: string;
  holderName: string | null;
  since: string | null;
  /** Working time since the last step; null when the quotation is closed. */
  workingFor: string | null;
  closed: boolean;
}

export interface WorkflowView {
  origin: { label: string; byName: string | null; at: string | null };
  route: RouteStop[];
  now: WorkflowNow;
  steps: TrackerStep[];
  totalWorkingDays: number;
}

type WorkflowInput = Pick<
  QuotationFlowDetail,
  'events' | 'versions' | 'created' | 'stage' | 'whereNow' | 'holderName' | 'counters'
>;

/** The departments in the order the quotation reached them; repeated visits stay, back-to-back repeats fold. */
export function buildWorkflowRoute(steps: TrackerStep[], closed: boolean): RouteStop[] {
  const stops: RouteStop[] = [];
  const visits = new Map<string, number>();
  for (const step of steps) {
    const dept = step.toDepartment;
    if (!dept) continue;
    if (stops.length && stops[stops.length - 1].department === dept) continue;
    const visit = (visits.get(dept) ?? 0) + 1;
    visits.set(dept, visit);
    stops.push({ department: dept, visit, current: false });
  }
  if (stops.length && !closed) stops[stops.length - 1].current = true;
  return stops;
}

export function buildWorkflowView(flow: WorkflowInput, now: Date = new Date()): WorkflowView {
  const steps = buildTrackerSteps(flow, now);
  const closed = flow.stage === 'CLOSED';
  const last = steps.length ? steps[steps.length - 1] : null;
  const first = steps[0] ?? null;
  return {
    origin: {
      label: first?.label === 'Created' ? 'Created by Sales' : 'Started',
      byName: first?.actorName ?? null,
      at: first?.at ?? null,
    },
    route: buildWorkflowRoute(steps, closed),
    now: {
      department: stageDepartment(flow.stage) ?? flow.stage,
      whereNow: flow.whereNow,
      holderName: flow.holderName ?? null,
      since: last?.at ?? null,
      workingFor: !closed && last ? formatWorkingDuration(workingMsBetween(new Date(last.at), now)) : null,
      closed,
    },
    steps,
    totalWorkingDays: flow.counters?.totalWorkingDays ?? 0,
  };
}
