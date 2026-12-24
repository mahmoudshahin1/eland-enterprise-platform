/**
 * R13 step 6L (LR1, LR5): reads the flow events of some quotations and answers lateState for each. The one place the
 * server asks "is this quotation late now"; the lists, dashboards, overview and the late scan all come here, so they
 * cannot disagree. Read-only. Imports no flow service, so any of them may import it.
 */

import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import {
  DEPARTMENT_DUE_WORKING_DAYS,
  NEAR_LIMIT_WORKING_DAYS,
  lateState,
  type CounterDepartment,
  type CounterTone,
  type FlowEventLike,
  type LateState,
} from '../../domain/quotationFlow';

export interface LateReadRef {
  inquiryId: string;
  inquiryGroupKey: string | null;
  /** When this version of the quotation was created (the start of the time it can have been in a department). */
  createdAt: Date;
  /** The offer has been issued to the customer (inquiry status QUOTED): nothing is late any more. */
  issued: boolean;
}

export interface LateEventRow extends FlowEventLike {
  id: string;
  inquiryId: string;
  inquiryGroupKey: string | null;
}

const groupKeyOf = (r: { inquiryId: string; inquiryGroupKey: string | null }) => (r.inquiryGroupKey ? `g:${r.inquiryGroupKey}` : `i:${r.inquiryId}`);

/** Pure: lateState for each reference, from the events already read (keyed by inquiry id). */
export function lateStatesFromEvents(refs: LateReadRef[], events: LateEventRow[], now: Date): Map<string, LateState> {
  const byKey = new Map<string, LateEventRow[]>();
  for (const e of events) {
    for (const key of [groupKeyOf(e), `i:${e.inquiryId}`]) {
      const list = byKey.get(key);
      if (list) list.push(e);
      else byKey.set(key, [e]);
    }
  }
  const out = new Map<string, LateState>();
  for (const r of refs) {
    const own = byKey.get(groupKeyOf(r)) ?? [];
    out.set(r.inquiryId, lateState({ createdAt: r.createdAt, events: own, now, issued: r.issued }));
  }
  return out;
}

const READ_CHUNK = 200;

/** lateState of each quotation (keyed by the version's inquiry id). */
export async function readLateStates(refs: LateReadRef[], now: Date = new Date()): Promise<Map<string, LateState>> {
  const prisma = getPrisma();
  if (!prisma) throw new Error('The database is not available.');
  const out = new Map<string, LateState>();
  for (let i = 0; i < refs.length; i += READ_CHUNK) {
    const chunk = refs.slice(i, i + READ_CHUNK);
    const keys = [...new Set(chunk.map((r) => r.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
    const ids = chunk.filter((r) => !r.inquiryGroupKey).map((r) => r.inquiryId);
    if (!keys.length && !ids.length) continue;
    const events = await prisma.quotationFlowEvent.findMany({
      where: { OR: [...(keys.length ? [{ inquiryGroupKey: { in: keys } }] : []), ...(ids.length ? [{ inquiryId: { in: ids } }] : [])] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, inquiryId: true, inquiryGroupKey: true, action: true, toStage: true, toStatus: true, createdAt: true },
    });
    for (const [id, state] of lateStatesFromEvents(chunk, events, now)) out.set(id, state);
  }
  return out;
}

/** The fields every list row carries, so no screen works the rule out itself (LR5). */
export interface LateRowFields {
  /** Past the limit in the department that has the quotation now. */
  late: boolean;
  /** That department, or null when none has it (closed). */
  lateDepartment: LateState['department'];
  /** Not late yet, not on hold, within a working day of the limit. */
  nearLimit: boolean;
}

export function lateRowFields(state: LateState): LateRowFields {
  return { late: state.late, lateDepartment: state.department, nearLimit: state.closeToLimit };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The shortest limit of any department: a stay can be late (or near the limit) only after this much clock time at the earliest. */
export const SMALLEST_DUE_WORKING_DAYS = Math.min(...Object.values(DEPARTMENT_DUE_WORKING_DAYS));
/** A stay can be late only once this much clock time has passed since its round started (working time is never more). */
export const LATE_MIN_WALL_MS = SMALLEST_DUE_WORKING_DAYS * DAY_MS;
/** A stay can be within a working day of the limit only once this much clock time has passed. */
export const NEAR_MIN_WALL_MS = Math.max(0, SMALLEST_DUE_WORKING_DAYS - NEAR_LIMIT_WORKING_DAYS) * DAY_MS;
/** The clock-time pre-filters keep a little more than they need (database and server clocks may differ a little); lateState then decides exactly. */
export const WALL_PREFILTER_SLACK_MS = 10 * 60 * 1000;

/**
 * The clock-time pre-filter every late read shares: a stay can only be late if its round started long enough ago. The round
 * starts when the quotation was sent to the Technical Office; a never-sent draft that Sales asked Costing about has no such
 * date, so its stage-entry date stands in for it.
 */
export function stayWallPrefilter(now: Date, minWallMs: number = LATE_MIN_WALL_MS): Prisma.QuotationFlowWhereInput {
  const cutoff = new Date(now.getTime() - minWallMs + WALL_PREFILTER_SLACK_MS);
  return { OR: [{ sentToTechnicalOfficeAt: { lte: cutoff } }, { sentToTechnicalOfficeAt: null, stageEnteredAt: { lte: cutoff } }] };
}

/**
 * The flow rows that can be late: on the path, not rejected, the inquiry live and not issued. A never-sent Sales draft is
 * left out; a draft Sales asked Costing about (COSTING_QUESTION) is a stay in Costing and is kept.
 */
export const LATE_CANDIDATE_WHERE = {
  stage: { in: ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION'] },
  toStatus: { not: 'REJECTED' },
  NOT: { stage: 'SALES', toStatus: 'NOT_SENT' },
  inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED', 'QUOTED'] } },
} satisfies Prisma.QuotationFlowWhereInput;

const CANDIDATE_SELECT = {
  id: true,
  inquiryId: true,
  inquiryGroupKey: true,
  stage: true,
  toStatus: true,
  holderUserId: true,
  inquiry: { select: { inquiryNumber: true, versionNo: true, createdAt: true, status: true, marketRegion: true, customerId: true } },
} satisfies Prisma.QuotationFlowSelect;

export type LateCandidate = Prisma.QuotationFlowGetPayload<{ select: typeof CANDIDATE_SELECT }>;

/** Every quotation that is open in some department, with its lateState (one read of the rows, one of their events). */
export async function readLateCandidates(opts: { now?: Date; inquiryIds?: string[] } = {}): Promise<{ rows: LateCandidate[]; states: Map<string, LateState> }> {
  const prisma = getPrisma();
  if (!prisma) throw new Error('The database is not available.');
  const now = opts.now ?? new Date();
  const rows = await prisma.quotationFlow.findMany({
    where: { AND: [LATE_CANDIDATE_WHERE, stayWallPrefilter(now), ...(opts.inquiryIds ? [{ inquiryId: { in: opts.inquiryIds } }] : [])] },
    select: CANDIDATE_SELECT,
  });
  const states = await readLateStates(
    rows.map((r) => ({ inquiryId: r.inquiryId, inquiryGroupKey: r.inquiryGroupKey, createdAt: r.inquiry.createdAt, issued: r.inquiry.status === 'QUOTED' })),
    now
  );
  return { rows, states };
}

/** Quotations late now, per department (the overview, and every count that must agree with it). */
export async function lateCountsByDepartment(now: Date = new Date(), inquiryIds?: string[]): Promise<Record<CounterDepartment, number>> {
  const { states } = await readLateCandidates({ now, inquiryIds });
  const out: Record<CounterDepartment, number> = { TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0, SALES: 0 };
  for (const state of states.values()) if (state.late && state.department) out[state.department] += 1;
  return out;
}

/** The counter of the stay in the department that has the quotation now, in the shape the dashboards read. */
export interface LiveCounter {
  /** Working days of this stay, rounded to two decimals (for display). */
  days: number;
  /** The same, unrounded, in milliseconds. */
  workingMs: number;
  tone: CounterTone;
  /** Past the limit in the department that has it now. */
  late: boolean;
  department: CounterDepartment | null;
  closeToLimit: boolean;
}

/**
 * LR5: the live counters of open quotations (held rows, boxes, the manager's cards). They answer "late now" with
 * lateState, the one rule, where roundCounters answers "how long was the Technical Office round" (reports).
 */
export async function liveCounters(
  rows: Array<{ id: string; inquiryId: string; inquiryGroupKey: string | null; toStatus?: string }>,
  now: Date = new Date()
): Promise<Map<string, LiveCounter>> {
  const out = new Map<string, LiveCounter>();
  if (!rows.length) return out;
  const prisma = getPrisma();
  if (!prisma) throw new Error('The database is not available.');
  const inquiries = new Map<string, { createdAt: Date; status: string }>();
  const ids = [...new Set(rows.map((r) => r.inquiryId))];
  for (let i = 0; i < ids.length; i += READ_CHUNK) {
    const found = await prisma.commercialInquiry.findMany({ where: { id: { in: ids.slice(i, i + READ_CHUNK) } }, select: { id: true, createdAt: true, status: true } });
    for (const f of found) inquiries.set(f.id, { createdAt: f.createdAt, status: f.status });
  }
  const states = await readLateStates(
    rows.map((r) => ({ inquiryId: r.inquiryId, inquiryGroupKey: r.inquiryGroupKey, createdAt: inquiries.get(r.inquiryId)?.createdAt ?? now, issued: inquiries.get(r.inquiryId)?.status === 'QUOTED' })),
    now
  );
  for (const r of rows) {
    const s = states.get(r.inquiryId);
    if (!s) continue;
    out.set(r.id, {
      days: Math.round((s.workingMs / DAY_MS) * 100) / 100,
      workingMs: s.workingMs,
      tone: s.late ? 'LATE' : r.toStatus === 'ON_HOLD' ? 'PAUSED' : s.department ? 'ON_TIME' : 'NOT_STARTED',
      late: s.late,
      department: s.department,
      closeToLimit: s.closeToLimit,
    });
  }
  return out;
}

/**
 * The Technical Office's own counters (its cards, dashboards, follow-up and overview): the same counter, but a quotation that
 * is late (or near the limit) at Procurement is Procurement's to chase, not counted here. The rows themselves still carry
 * the Late tag in Technical Office lists, titled with the department that has them.
 */
export function technicalOfficeOnly(counters: Map<string, LiveCounter>): Map<string, LiveCounter> {
  const out = new Map<string, LiveCounter>();
  for (const [id, c] of counters) {
    out.set(id, c.department === 'TECHNICAL_OFFICE' ? c : { ...c, late: false, closeToLimit: false, tone: c.tone === 'LATE' ? 'ON_TIME' : c.tone });
  }
  return out;
}

/** liveCounters, kept to the Technical Office's own stays (see technicalOfficeOnly). */
export async function technicalOfficeCounters(
  rows: Array<{ id: string; inquiryId: string; inquiryGroupKey: string | null; toStatus?: string }>,
  now: Date = new Date()
): Promise<Map<string, LiveCounter>> {
  return technicalOfficeOnly(await liveCounters(rows, now));
}
