/**
 * The request progress tracker (pure): one step per move on the path, oldest first, starting with
 * "Created". Each step carries its department, who took it, a status badge, and the working time
 * since the step before (Sunday to Thursday, Cairo time, like the counters).
 */
import { workingMsBetween } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { toStatusTone } from './FlowBits';

export type StepTone = 'neutral' | 'info' | 'warning' | 'success' | 'error' | 'brand' | 'copper';

export interface TrackerStep {
  key: string;
  label: string;
  versionNo: number | null;
  department: string | null;
  actorName: string | null;
  actorEmail: string | null;
  targetName: string | null;
  answer: string | null;
  comment: string | null;
  at: string;
  status: { label: string; tone: StepTone };
  /** Working time since the step before; null on the first step. */
  sincePrevious: string | null;
  /** The department the quotation left, and the one it went to (Workflow view). */
  fromDepartment: string | null;
  toDepartment: string | null;
  /** Working time the quotation stayed after this step: until the next step, or until now on the last one ('' once closed). */
  heldFor: string;
  /** True on the last step while the quotation is still open: the time keeps running. */
  ongoing: boolean;
}

/** Where a stage puts the quotation, as a department name. */
export const STAGE_DEPARTMENT: Record<string, string> = {
  SALES: 'Sales',
  TECHNICAL_OFFICE: 'Technical Office',
  PROCUREMENT: 'Procurement',
  COSTING: 'Costing',
  COSTING_QUESTION: 'Costing',
  CLOSED: 'Closed',
};

export const stageDepartment = (stage: string | null | undefined): string | null => (stage ? STAGE_DEPARTMENT[stage] ?? stage : null);

export const DEPARTMENT_LABEL: Record<string, string> = {
  SALES: 'Sales',
  TECHNICAL_OFFICE: 'Technical Office',
  PROCUREMENT: 'Procurement',
  COSTING: 'Costing',
  PLANNING: 'Planning',
};

const TO_LABEL: Record<string, string> = {
  IN_BOX: 'In the box',
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
};

/** The badge for where a step left the quotation. */
export function stepStatus(toStage: string, toStatus: string): { label: string; tone: StepTone } {
  switch (toStage) {
    case 'TECHNICAL_OFFICE':
      return { label: TO_LABEL[toStatus] ?? 'Technical Office', tone: toStatusTone(toStatus) };
    case 'PROCUREMENT':
      return { label: 'At Procurement', tone: 'warning' };
    case 'COSTING':
      return { label: 'Released to Costing', tone: 'success' };
    case 'COSTING_QUESTION':
      return { label: 'Question at Costing', tone: 'info' };
    case 'CLOSED':
      return toStatus === 'REJECTED' ? { label: 'Rejected', tone: 'error' } : { label: 'Closed', tone: 'neutral' };
    case 'SALES':
      if (toStatus === 'RETURNED_TO_SALES') return { label: 'Returned to Sales', tone: 'warning' };
      if (toStatus === 'RELEASED') return { label: 'Back with Sales', tone: 'success' };
      return { label: 'With Sales', tone: 'neutral' };
    default:
      return { label: toStage, tone: 'neutral' };
  }
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const one = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Working time in plain words: "40 min", "3.5 h", "2.3 d". */
export function formatWorkingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 min';
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < DAY) return `${one(Math.round((ms / HOUR) * 10) / 10)} h`;
  return `${one(Math.round((ms / DAY) * 10) / 10)} d`;
}

type TrackerInput = Pick<QuotationFlowDetail, 'events' | 'versions' | 'created'> & Partial<Pick<QuotationFlowDetail, 'stage'>>;

/** The steps oldest first: Created, then every event on every version. `now` ends the last step's time. */
export function buildTrackerSteps(flow: TrackerInput, now: Date = new Date()): TrackerStep[] {
  const oldestVersion = flow.versions.length ? flow.versions[flow.versions.length - 1] : null;
  const createdAt = flow.created?.at ?? oldestVersion?.createdAt ?? null;
  const raw: Array<Omit<TrackerStep, 'sincePrevious' | 'heldFor' | 'ongoing'>> = [];
  if (createdAt) {
    raw.push({
      key: 'created',
      label: 'Created',
      versionNo: oldestVersion?.versionNo ?? 1,
      department: DEPARTMENT_LABEL.SALES,
      fromDepartment: null,
      toDepartment: DEPARTMENT_LABEL.SALES,
      actorName: flow.created?.byName ?? null,
      actorEmail: flow.created?.byEmail ?? null,
      targetName: null,
      answer: null,
      comment: null,
      at: createdAt,
      status: { label: 'With Sales', tone: 'neutral' },
    });
  }
  const events = [...flow.events].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  for (const e of events) {
    raw.push({
      key: e.id,
      label: e.actionLabel,
      versionNo: e.versionNo,
      department: DEPARTMENT_LABEL[e.department] ?? e.department ?? null,
      fromDepartment: stageDepartment(e.fromStage),
      toDepartment: stageDepartment(e.toStage),
      actorName: e.actorName,
      actorEmail: e.actorEmail ?? null,
      targetName: e.targetName,
      answer: e.answer,
      comment: e.comment,
      at: e.createdAt,
      status: stepStatus(e.toStage, e.toStatus),
    });
  }
  const open = flow.stage !== 'CLOSED';
  return raw.map((step, i) => {
    const last = i === raw.length - 1;
    const until = last ? now : new Date(raw[i + 1].at);
    const held = {
      // A closed quotation's last step has no time after it.
      heldFor: last && !open ? '' : formatWorkingDuration(workingMsBetween(new Date(step.at), until)),
      ongoing: last && open,
    };
    if (i === 0) return { ...step, ...held, sincePrevious: null };
    const ms = workingMsBetween(new Date(raw[i - 1].at), new Date(step.at));
    return { ...step, ...held, sincePrevious: formatWorkingDuration(ms) };
  });
}
