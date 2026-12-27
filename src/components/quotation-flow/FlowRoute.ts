/**
 * The one line of steps across the top of a quotation page (pure): Sales, Technical Office, Costing, Sales, as this
 * version really went, with the date it reached each department, the working time it stayed there, and who has it now.
 * Built on the tracker steps and the domain's working time, so the days match Replies & progress.
 */
import { CAIRO_TIME_ZONE } from '../../domain/cairoDateTime';
import { workingMsBetween } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import type { StepItem } from '../ui/Steps';
import { buildTrackerSteps, formatWorkingDuration, stageDepartment } from './FlowTrackerModel';

export type FlowRouteInput = Pick<QuotationFlowDetail, 'events' | 'versions' | 'versionNo' | 'stage' | 'toStatus' | 'holderName' | 'stageEnteredAt'> &
  Partial<Pick<QuotationFlowDetail, 'created' | 'salesOwner'>>;

/** One stay in a department. `ms`: working time there (every stay of it, once folded). */
interface Stay {
  department: string;
  at: string;
  ms: number;
  visits: number;
}

const SALES = 'Sales';
const OFFICE = 'Technical Office';
const COSTING = 'Costing';
const PROCUREMENT = 'Procurement';
/** More steps than this do not fit one line: earlier rounds are folded into one stay per department. */
const MOST_STEPS = 6;

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: CAIRO_TIME_ZONE });
const dayAndTime = (iso: string) =>
  `${day(iso)}, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: CAIRO_TIME_ZONE })}`;

/** The departments this version was in, in order. */
function staysOf(flow: FlowRouteInput, now: Date): Stay[] {
  const own = (flow.versions ?? []).filter((v) => v.versionNo === flow.versionNo);
  const steps = buildTrackerSteps(
    {
      stage: flow.stage,
      events: (flow.events ?? []).filter((e) => e.versionNo === flow.versionNo),
      versions: own,
      // The quotation's own creation belongs to its first version only.
      created: flow.versionNo === 1 ? flow.created : undefined,
    },
    now
  );
  const stays: Stay[] = [];
  steps.forEach((step, i) => {
    const department = step.toDepartment;
    if (!department || department === stageDepartment('CLOSED')) return;
    const after = steps[i + 1];
    const ms = workingMsBetween(new Date(step.at), after ? new Date(after.at) : now);
    const last = stays[stays.length - 1];
    if (last && last.department === department) last.ms += ms;
    else stays.push({ department, at: step.at, ms, visits: 1 });
  });
  return stays;
}

/** A finished question to Procurement is part of the Technical Office's work: it is not a step of its own on the line. */
function withoutPastProcurement(stays: Stay[]): Stay[] {
  const out: Stay[] = [];
  stays.forEach((stay, i) => {
    if (stay.department === PROCUREMENT && i < stays.length - 1) return;
    const last = out[out.length - 1];
    if (last && last.department === stay.department) out[out.length - 1] = { ...last, ms: last.ms + stay.ms };
    else out.push(stay);
  });
  return out;
}

/** The first stay, then the last stay of each department with its earlier rounds added to it. */
function folded(stays: Stay[], stillAhead: number): Stay[] {
  if (stays.length + stillAhead <= MOST_STEPS) return stays;
  const [first, ...rest] = stays;
  const byDepartment = new Map<string, Stay>();
  for (const stay of rest) {
    const before = byDepartment.get(stay.department);
    byDepartment.delete(stay.department);
    byDepartment.set(stay.department, before ? { ...stay, ms: before.ms + stay.ms, visits: before.visits + 1 } : stay);
  }
  const [second, ...others] = [...byDepartment.values()];
  // Sales first and again right after it (its rounds between the others are folded away) is one step, not two.
  if (second?.department === first.department && others.length) return [{ ...first, ms: first.ms + second.ms, visits: first.visits + second.visits }, ...others];
  return [first, ...byDepartment.values()];
}

/** What is still ahead, from where it is now. */
function ahead(flow: Pick<FlowRouteInput, 'stage' | 'toStatus'>): string[] {
  if (flow.stage === 'CLOSED') return [];
  if (flow.stage === 'TECHNICAL_OFFICE') return [COSTING, SALES];
  if (flow.stage === 'PROCUREMENT') return [OFFICE, COSTING, SALES];
  if (flow.stage === 'COSTING' || flow.toStatus === 'RELEASED') return flow.stage === 'SALES' ? [] : [SALES];
  return [OFFICE, COSTING, SALES];
}

/** The path as the stage alone tells it, when its steps were not recorded or do not end where it is now. */
function staysByStage(flow: FlowRouteInput): string[] {
  const now = stageDepartment(flow.stage) ?? SALES;
  if (flow.stage === 'SALES') return flow.toStatus === 'RELEASED' ? [SALES, OFFICE, COSTING, SALES] : flow.toStatus === 'NOT_SENT' ? [SALES] : [SALES, OFFICE, SALES];
  if (flow.stage === 'CLOSED') return flow.toStatus === 'RELEASED' ? [SALES, OFFICE, COSTING, SALES] : flow.toStatus === 'NOT_SENT' ? [SALES] : [SALES, OFFICE];
  if (flow.stage === 'PROCUREMENT') return [SALES, OFFICE, now];
  if (flow.stage === 'COSTING') return [SALES, OFFICE, COSTING];
  return [SALES, now];
}

export function flowRouteSteps(flow: FlowRouteInput, now: Date = new Date()): StepItem[] {
  const closed = flow.stage === 'CLOSED';
  const here = stageDepartment(flow.stage);
  const next = ahead(flow);
  const recorded = withoutPastProcurement(staysOf(flow, now));
  const departments = recorded.map((s) => s.department);
  const complete = recorded.length > 0 && (closed || (departments[departments.length - 1] === here && (flow.toStatus !== 'RELEASED' || departments.includes(OFFICE))));
  const items: StepItem[] = [];
  const nowNote = (since: string | null) => [flow.stage === 'SALES' ? null : flow.holderName, since ? `since ${dayAndTime(since)}` : null].filter(Boolean).join(' · ') || undefined;

  if (complete) {
    const stays = folded(recorded, next.length);
    stays.forEach((stay, i) => {
      const isNow = !closed && i === stays.length - 1;
      items.push({
        title: stay.department,
        state: isNow ? 'now' : 'done',
        note: isNow ? [nowNote(stay.at), stay.visits > 1 && stay.department !== SALES ? `round ${stay.visits}` : null].filter(Boolean).join(' · ') : `${day(stay.at)} · ${formatWorkingDuration(stay.ms)}${stay.visits > 1 ? ` in ${stay.visits} rounds` : ''}`,
      });
    });
  } else {
    const path = staysByStage(flow);
    path.forEach((title, i) => {
      const isNow = !closed && i === path.length - 1;
      items.push({ title, state: isNow ? 'now' : 'done', note: isNow ? nowNote(flow.stageEnteredAt) : undefined });
    });
  }
  return [...items, ...next.map((title): StepItem => ({ title, state: 'todo' }))];
}
