/**
 * The Technical Office's open work, read once for its dashboards and for the lists their figures open (R13-15): every quotation with the
 * office now, with its late state and its time on hold. The rules are in src/domain/dashboardStates.ts; "late" is lateState's answer.
 *
 * Scope: a manager reads the whole office, an engineer what they hold and the shared box. Nothing that Sales has not sent is read.
 */
import type { Prisma } from '@prisma/client';
import { counterInquiryIds } from '../quotationCounterQueries';
import { getPrisma } from '../db';
import { readLateStates } from '../quotationLate/lateReader';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS, workingMsBetween, type FlowActorRoles } from '../../domain/quotationFlow';
import { cairoMonthStartYmd, cairoWeekStartYmd, cairoYmd } from '../../domain/technicalOfficeMetrics';
import { OFFICE_FINISHED_LISTS, inOfficeList, isOnHold, officeListKeyOf, statePeriodOf, type OfficeListKey, type OfficeWorkFacts, type StatePeriod } from '../../domain/dashboardStates';
import { officeRegionScope } from '../technicalOfficeRegion';

export interface OfficeReader {
  id: string;
  roles: FlowActorRoles;
}

/** What the reader's figures cover; also the key of anything kept between two reads, so no reader gets another's numbers. */
export function officeScopeKey(who: OfficeReader): string {
  return who.roles.technicalOfficeManager ? 'office' : `engineer:${who.id}`;
}

/** Quotations with the office now, of the reader's scope. */
export function officeOpenWhere(who: OfficeReader): Prisma.QuotationFlowWhereInput {
  const open: Prisma.QuotationFlowWhereInput = { stage: 'TECHNICAL_OFFICE', inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } } };
  return who.roles.technicalOfficeManager ? open : { AND: [open, { OR: [{ holderUserId: who.id }, { toStatus: 'IN_BOX' }] }] };
}

const WORK_SELECT = {
  inquiryId: true,
  inquiryGroupKey: true,
  versionNo: true,
  toStatus: true,
  holderUserId: true,
  stageEnteredAt: true,
  inquiry: { select: { inquiryNumber: true, commercialMetadata: true, customerName: true, marketRegion: true, priority: true, createdAt: true, status: true } },
} satisfies Prisma.QuotationFlowSelect;

export type OfficeWork = Prisma.QuotationFlowGetPayload<{ select: typeof WORK_SELECT }> & OfficeWorkFacts & { dueWorkingDays: number };

function database() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('The database is not available.');
  return prisma;
}

/** When each quotation that is on hold was put there. */
async function holdStartedAt(inquiryIds: string[]): Promise<Map<string, Date>> {
  if (!inquiryIds.length) return new Map();
  const holds = await database().quotationFlowEvent.findMany({
    where: { inquiryId: { in: inquiryIds }, action: 'hold' },
    orderBy: { createdAt: 'desc' },
    distinct: ['inquiryId'],
    select: { inquiryId: true, createdAt: true },
  });
  return new Map(holds.map((h) => [h.inquiryId, h.createdAt]));
}

export async function readOfficeWork(who: OfficeReader, now: Date): Promise<OfficeWork[]> {
  const { flow: ours } = await officeRegionScope(who);
  const rows = await database().quotationFlow.findMany({ where: { AND: [officeOpenWhere(who), ours] }, orderBy: [{ stageEnteredAt: 'asc' }, { id: 'asc' }], select: WORK_SELECT });
  const [states, holds] = await Promise.all([
    readLateStates(rows.map((r) => ({ inquiryId: r.inquiryId, inquiryGroupKey: r.inquiryGroupKey, createdAt: r.inquiry.createdAt, issued: r.inquiry.status === 'QUOTED' })), now),
    holdStartedAt(rows.filter(isOnHold).map((r) => r.inquiryId)),
  ]);
  return rows.map((r) => {
    const state = states.get(r.inquiryId);
    const held = isOnHold(r) ? holds.get(r.inquiryId) : undefined;
    return {
      ...r,
      priority: r.inquiry.priority,
      late: Boolean(state?.late),
      closeToLimit: Boolean(state?.closeToLimit),
      workingMs: state?.workingMs ?? 0,
      dueWorkingDays: state?.dueWorkingDays || TECHNICAL_OFFICE_DUE_WORKING_DAYS,
      holdWorkingMs: held ? workingMsBetween(held, now) : null,
    };
  });
}

/** The first day of a period, as the other figures of these dashboards count it (Cairo days, the week starts on Sunday). */
export function periodStartYmd(period: StatePeriod, now: Date): string {
  return period === 'today' ? cairoYmd(now) : period === 'week' ? cairoWeekStartYmd(now) : cairoMonthStartYmd(now);
}

const FINISH_ACTIONS_OF: Partial<Record<OfficeListKey, string[]>> = {
  finished: ['release', 'return_to_sales', 'reject'],
  released: ['release'],
  returned: ['return_to_sales'],
};

/** The versions finished in a period (each once), from the steps: one that Sales copied to a new version since still counts. */
export async function finishedInquiryIds(who: OfficeReader, list: OfficeListKey, since: Date): Promise<string[]> {
  const rows = await database().quotationFlowEvent.findMany({
    where: { createdAt: { gte: since }, action: { in: FINISH_ACTIONS_OF[list] ?? [] }, ...(who.roles.technicalOfficeManager ? {} : { actorUserId: who.id }) },
    distinct: ['inquiryId'],
    select: { inquiryId: true },
  });
  return (await (await officeRegionScope(who)).keep(rows)).map((r) => r.inquiryId);
}

/** The quotations of the reader's scope with an open request to the office to send them back. */
export async function returnRequestIds(who: OfficeReader): Promise<string[]> {
  const asked = await counterInquiryIds('returnRequests', 'TECHNICAL_OFFICE');
  if (!asked.length) return [];
  const { flow: ours } = await officeRegionScope(who);
  const rows = await database().quotationFlow.findMany({
    where: { AND: [ours], inquiryId: { in: asked }, inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } }, stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT'] }, ...(who.roles.technicalOfficeManager ? {} : { holderUserId: who.id }) },
    select: { inquiryId: true },
  });
  return rows.map((r) => r.inquiryId);
}

/**
 * The condition of the list a figure opens (`?state=`), or null when the request names none. The Technical Office list uses it in place of
 * its own scope; the dashboards count with the same functions, so a figure is the number of rows of its list.
 */
export async function officeListWhere(filter: { state?: unknown; period?: unknown }, who: OfficeReader, dayStart: (ymd: string) => Date | null, now = new Date()): Promise<Prisma.QuotationFlowWhereInput | null> {
  const list = officeListKeyOf(filter.state);
  if (!list) return null;
  if (OFFICE_FINISHED_LISTS.includes(list)) {
    const since = dayStart(periodStartYmd(statePeriodOf(filter.period), now));
    return { inquiryId: { in: since ? await finishedInquiryIds(who, list, since) : [] } };
  }
  if (list === 'at_procurement') {
    return { stage: 'PROCUREMENT', inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } }, ...(who.roles.technicalOfficeManager ? {} : { holderUserId: who.id }) };
  }
  if (list === 'return_requests') return { inquiryId: { in: await returnRequestIds(who) } };
  const engineerId = who.roles.technicalOfficeManager ? null : who.id;
  const work = await readOfficeWork(who, now);
  return { inquiryId: { in: work.filter((w) => inOfficeList(w, list, engineerId)).map((w) => w.inquiryId) } };
}
