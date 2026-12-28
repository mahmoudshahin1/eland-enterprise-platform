/**
 * The read-only figures R13-15 adds to the Technical Office dashboards: the three state cards, what left the office, "Needs you now",
 * the days grid, the engineers' day, and what came in and went out per working day. Every figure is the size of the list it opens.
 */
import type { RequestActor } from '../auth';
import { displayInquiryNumber } from '../../domain/inquiryPortalLifecycle';
import { TO_STATUS_LABEL, type FlowToStatus } from '../../domain/quotationFlow';
import { cairoYmd, lastWorkingDays } from '../../domain/technicalOfficeMetrics';
import {
  DAY_COLUMNS,
  OFFICE_LIST_LABEL,
  engineersToday,
  inOfficeList,
  isOnHold,
  officeMovesPerDay,
  statePeriodOf,
  type OfficeListKey,
  type OfficeMove,
  type StatePeriod,
} from '../../domain/dashboardStates';
import { QuotationFlowError, cairoDayStart, listTechnicalOfficeEngineers, prismaOrThrow, requireActor, userNames } from '../quotationFlowService';
import { finishedInquiryIds, officeScopeKey, periodStartYmd, readOfficeWork, returnRequestIds, type OfficeReader, type OfficeWork } from './officeWork';
import { officeRegionScope } from '../technicalOfficeRegion';

/** Quotations shown under each group and each day; the rest are behind "Show all". */
const SHOWN = 4;
const MOVES_DAYS = 5;
const CACHE_MS = 10_000;

const NEEDS: ReadonlyArray<{ key: OfficeListKey; detail: string }> = [
  { key: 'late', detail: 'Over 3 working days with the office' },
  { key: 'in_box', detail: 'Nobody has it yet' },
  { key: 'return_requests', detail: 'Someone asked for it back' },
  { key: 'close_to_limit', detail: 'Within a working day of the limit' },
  { key: 'on_hold_long', detail: 'Paused for more than 3 working days' },
  { key: 'urgent', detail: 'Urgent quotations with the office' },
];

/** One quotation on a dashboard. Ages are milliseconds: every screen writes them with formatElapsed. */
function workRow(w: OfficeWork, names: Map<string, string>, now: Date) {
  return {
    inquiryId: w.inquiryId,
    number: displayInquiryNumber(w.inquiry),
    versionNo: w.versionNo,
    customerName: w.inquiry.customerName,
    toStatus: w.toStatus,
    statusLabel: TO_STATUS_LABEL[w.toStatus as FlowToStatus] ?? w.toStatus,
    holderUserId: w.holderUserId,
    holderName: w.holderUserId ? names.get(w.holderUserId) ?? null : null,
    marketRegion: w.inquiry.marketRegion,
    urgent: w.priority === 'URGENT',
    ageMs: Math.max(0, now.getTime() - w.stageEnteredAt.getTime()),
    workingDays: w.workingMs / 86_400_000,
    dueWorkingDays: w.dueWorkingDays,
    late: w.late && !isOnHold(w),
  };
}

function sinceOf(period: StatePeriod, now: Date): Date {
  const ymd = periodStartYmd(period, now);
  return cairoDayStart(ymd) ?? new Date(`${ymd}T00:00:00+02:00`);
}

/** The three cards of the reader's scope. */
async function stateCounts(who: OfficeReader, work: OfficeWork[], period: StatePeriod, now: Date) {
  const engineerId = who.roles.technicalOfficeManager ? null : who.id;
  const count = (key: OfficeListKey) => work.filter((w) => inOfficeList(w, key, engineerId)).length;
  const onHold = work.filter((w) => isOnHold(w));
  return {
    finished: (await finishedInquiryIds(who, 'finished', sinceOf(period, now))).length,
    pending: count('pending'),
    late: count('late'),
    open: work.length,
    onHold: onHold.length,
    /** On hold, and past the limit before the hold: counted as Pending, and marked Late on its row. */
    onHoldPastLimit: onHold.filter((w) => w.late).length,
  };
}

async function buildManager(who: OfficeReader, actor: RequestActor, period: StatePeriod, now: Date) {
  const prisma = prismaOrThrow();
  const today = sinceOf('today', now);
  const days = lastWorkingDays(now, MOVES_DAYS);
  const movesFrom = cairoDayStart(days[0]) ?? today;
  const region = await officeRegionScope(who);
  const [work, engineers, returnIds, released, returned, atProcurement, allMoves] = await Promise.all([
    readOfficeWork(who, now),
    listTechnicalOfficeEngineers(actor),
    returnRequestIds(who),
    finishedInquiryIds(who, 'released', sinceOf(period, now)),
    finishedInquiryIds(who, 'returned', sinceOf(period, now)),
    prisma.quotationFlow.count({ where: { AND: [region.flow], stage: 'PROCUREMENT', inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } } } }),
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: movesFrom, lte: now } },
      select: { inquiryId: true, action: true, fromStage: true, toStage: true, actorUserId: true, targetUserId: true, createdAt: true },
    }) as Promise<OfficeMove[]>,
  ]);

  const moves = await region.keep(allMoves);

  // Who holds, now, the quotations that came today (they may be at Procurement: still that engineer's).
  const todaysMoves = moves.filter((m) => m.createdAt >= today);
  const holders = await prisma.quotationFlow.findMany({ where: { inquiryId: { in: [...new Set(todaysMoves.map((m) => m.inquiryId))] } }, select: { inquiryId: true, holderUserId: true } });
  const holderOf = new Map(holders.map((h) => [h.inquiryId, h.holderUserId]));
  const report = engineersToday(todaysMoves, (id) => holderOf.get(id) ?? null);
  const listed = new Map(engineers.map((e) => [e.id, e.name]));
  const others = [...report.byEngineer.keys()].filter((id) => id && !listed.has(id));
  const names = await userNames([...new Set([...work.map((w) => w.holderUserId), ...others].filter((id): id is string => Boolean(id)))]);
  const row = (w: OfficeWork) => workRow(w, names, now);
  const nothing = { assigned: 0, came: 0, finishedOfCame: 0, finishedEarlier: 0 };

  const returns = new Set(returnIds);
  const inList = (w: OfficeWork, key: OfficeListKey) => (key === 'return_requests' ? returns.has(w.inquiryId) : inOfficeList(w, key));
  /** A quotation is written out once, under the first group it is in; every group still counts it. */
  const written = new Set<string>();
  return {
    generatedAt: now.toISOString(),
    period,
    states: await stateCounts(who, work, period, now),
    left: { atProcurement, released: released.length, returned: returned.length },
    needs: NEEDS.map((n) => {
      const rows = work.filter((w) => inList(w, n.key));
      const shown = rows.filter((w) => !written.has(w.inquiryId)).slice(0, SHOWN);
      for (const w of shown) written.add(w.inquiryId);
      return { key: n.key, label: OFFICE_LIST_LABEL[n.key], detail: n.detail, count: n.key === 'return_requests' ? returnIds.length : rows.length, rows: shown.map(row) };
    }),
    days: DAY_COLUMNS.map((c) => {
      const rows = work.filter((w) => inOfficeList(w, c.key));
      return { key: c.key, label: c.label, count: rows.length, rows: rows.slice(0, SHOWN).map(row) };
    }),
    engineers: [
      ...engineers.map((e) => ({ id: e.id, name: e.name, teamName: e.teamName, ...(report.byEngineer.get(e.id) ?? nothing) })),
      ...others.map((id) => ({ id, name: names.get(id) ?? 'Someone else', teamName: null, ...report.byEngineer.get(id)! })),
    ],
    /** Came today and nobody has it yet. */
    nobodyYet: report.byEngineer.get('')?.came ?? 0,
    office: report.office,
    moves: officeMovesPerDay(moves, days, cairoYmd),
    withTheOffice: work.length,
  };
}
export type OfficeManagerFigures = Awaited<ReturnType<typeof buildManager>>;

/** Kept for ten seconds per reader's scope and period, unless a step moved a quotation since. */
const cache = new Map<string, { at: number; signature: string; value: OfficeManagerFigures }>();
export function resetOfficeDashboardCache() {
  cache.clear();
}

export async function getOfficeManagerFigures(request: { period?: unknown }, actor: RequestActor, at?: Date): Promise<OfficeManagerFigures> {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager sees this dashboard.', 'FORBIDDEN');
  const period = statePeriodOf(request.period);
  if (at) return buildManager(who, actor, period, at);
  const now = new Date();
  const newest = await prismaOrThrow().quotationFlow.aggregate({ _max: { updatedAt: true }, _count: { _all: true } });
  const signature = `${cairoYmd(now)}:${newest._max.updatedAt?.getTime() ?? 0}:${newest._count._all}`;
  const key = `${officeScopeKey(who)}:${(await officeRegionScope(who)).key}:${period}`;
  const hit = cache.get(key);
  if (hit && hit.signature === signature && now.getTime() - hit.at < CACHE_MS) return hit.value;
  const value = await buildManager(who, actor, period, now);
  cache.set(key, { at: now.getTime(), signature, value });
  return value;
}

/** An engineer's own: the three cards over their work and the box, and their work oldest first. Never kept between two reads. */
export async function getOfficeEngineerFigures(actor: RequestActor, at?: Date) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees this dashboard.', 'FORBIDDEN');
  // A manager who opens the engineer's page reads it as an engineer: their own work and the box.
  const reader: OfficeReader = { id: who.id, roles: { ...who.roles, technicalOfficeManager: false } };
  const now = at ?? new Date();
  const work = await readOfficeWork(reader, now);
  const names = await userNames([who.id]);
  const mine = work.filter((w) => w.holderUserId === who.id);
  const box = work.filter((w) => !w.holderUserId && w.toStatus === 'IN_BOX');
  return {
    generatedAt: now.toISOString(),
    states: await stateCounts(reader, work, 'today', now),
    finishedThisWeek: (await finishedInquiryIds(reader, 'finished', sinceOf('week', now))).length,
    inBox: box.length,
    boxLate: box.filter((w) => w.late).length,
    mine: mine.map((w) => workRow(w, names, now)),
    days: DAY_COLUMNS.map((c) => {
      const rows = mine.filter((w) => inOfficeList(w, c.key));
      return { key: c.key, label: c.label, count: rows.length, rows: rows.map((w) => workRow(w, names, now)) };
    }),
  };
}
