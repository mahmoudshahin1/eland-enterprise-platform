/**
 * The Technical Office manager's Dashboard page (R3): region progress (Local, Export Europe, Export
 * Africa, Export together, total) and each engineer's work now and performance, for today, this week
 * or this month. The cards over the page come from the Assign summary (one rule for a card and its list).
 *
 * Reads: the sends of the period (createdAt index), the open path rows (stage index), the finishing
 * steps of the period and the whole steps of those quotations only (group index, chunked, bounded).
 */
import type { RequestActor } from './auth';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { TO_STATUS_LABEL, type FlowToStatus, type QuotationMarketRegion } from '../domain/quotationFlow';
import { VIP_TO_STATES } from '../domain/technicalOfficeAssign';
import { FINISH_ACTIONS, cairoMonthStartYmd, cairoWeekStartYmd, cairoYmd, finishedRounds, type FinishedRound } from '../domain/technicalOfficeMetrics';
import { engineerOverview, isOverviewPeriod, regionProgress, type HeldQuotation, type OverviewPeriod } from '../domain/technicalOfficeManagerOverview';
import {
  LIVE_INQUIRY,
  OPEN_STAGES,
  QuotationFlowError,
  ROUND_REF_SELECT,
  cairoDayStart,
  listTechnicalOfficeEngineers,
  prismaOrThrow,
  regionOfInquiries,
  requireActor,
} from './quotationFlowService';
import { technicalOfficeCounters } from './quotationLate/lateReader';
import { stepsOfQuotations } from './technicalOfficeFollowUpService';
import { officeRegionScope } from './technicalOfficeRegion';

/** Most finishing steps read for one page (the office finishes about 120 a day). */
const FINISH_LIMIT = 6000;
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; value: Promise<ManagerOverview> }>();

export type ManagerOverview = Awaited<ReturnType<typeof buildOverview>>;

/**
 * The Dashboard page for the manager. `period` is today, week (Sunday to now) or month (the 1st to now).
 * Cached CACHE_MS per period; a caller passing its own `now` (a test) always gets a fresh build.
 */
export async function getTechnicalOfficeManagerOverview(request: { period?: unknown }, actor: RequestActor, now?: Date): Promise<ManagerOverview> {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager sees this dashboard.', 'FORBIDDEN');
  const period: OverviewPeriod = isOverviewPeriod(request.period) ? request.period : 'week';
  if (now) return buildOverview(period, actor, now);
  const at = Date.now();
  // A regional manager and the manager of the whole office never share a kept answer.
  const key = `${period}:${(await officeRegionScope(who)).key}`;
  const hit = cache.get(key);
  if (hit && at - hit.at < CACHE_MS) return hit.value;
  const value = buildOverview(period, actor, new Date(at));
  cache.set(key, { at, value });
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}

function startOf(ymd: string): Date {
  return cairoDayStart(ymd) ?? new Date(`${ymd}T00:00:00+02:00`);
}

async function buildOverview(period: OverviewPeriod, actor: RequestActor, now: Date) {
  const prisma = prismaOrThrow();
  const startYmd = period === 'today' ? cairoYmd(now) : period === 'week' ? cairoWeekStartYmd(now) : cairoMonthStartYmd(now);
  const since = startOf(startYmd);
  const inPeriod = { gte: since, lte: now };

  const region = await officeRegionScope(requireActor(actor));
  const [engineers, allSends, open, allFinishSteps, vipOpen] = await Promise.all([
    listTechnicalOfficeEngineers(actor),
    prisma.quotationFlowEvent.findMany({ where: { createdAt: inPeriod, action: 'send_to_technical_office' }, select: { inquiryId: true } }),
    prisma.quotationFlow.findMany({
      where: { AND: [region.flow], inquiry: LIVE_INQUIRY, stage: { in: OPEN_STAGES } },
      select: {
        ...ROUND_REF_SELECT,
        holderUserId: true,
        stage: true,
        toStatus: true,
        versionNo: true,
        inquiry: { select: { inquiryNumber: true, commercialMetadata: true, marketRegion: true } },
      },
    }),
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: inPeriod, action: { in: [...FINISH_ACTIONS] } },
      orderBy: { createdAt: 'desc' },
      take: FINISH_LIMIT + 1,
      select: { inquiryId: true, inquiryGroupKey: true },
    }),
    prisma.technicalOfficeRequest.groupBy({
      by: ['assignedToUserId'],
      where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null, assignedToUserId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const [sends, finishSteps] = await Promise.all([region.keep(allSends), region.keep(allFinishSteps)]);

  // Finished rounds of the period, from the whole history of those quotations (a round may start earlier).
  const steps = await stepsOfQuotations(finishSteps.slice(0, FINISH_LIMIT));
  const rounds: FinishedRound[] = [];
  for (const list of steps.values()) {
    for (const r of finishedRounds(list)) if (r.finishedAt >= since && r.finishedAt <= now) rounds.push(r);
  }
  const regions = await regionOfInquiries([...new Set([...sends.map((s) => s.inquiryId), ...rounds.map((r) => r.inquiryId)])]);
  const regionOf = (inquiryId: string) => (regions.get(inquiryId) as QuotationMarketRegion | null | undefined) ?? null;

  const heldRows = open.filter((r) => r.holderUserId);
  const counters = await technicalOfficeCounters(heldRows, now);
  const held: HeldQuotation[] = heldRows.map((r) => {
    const c = counters.get(r.id);
    return {
      inquiryId: r.inquiryId,
      number: displayInquiryNumber(r.inquiry),
      versionNo: r.versionNo,
      holderUserId: r.holderUserId as string,
      statusLabel: r.stage === 'PROCUREMENT' ? 'At Procurement' : TO_STATUS_LABEL[r.toStatus as FlowToStatus] ?? r.toStatus,
      days: c?.days ?? 0,
      late: Boolean(c?.late),
    };
  });
  const vipOf = new Map(vipOpen.map((g) => [g.assignedToUserId, g._count._all]));
  const people = engineers.map((e) => ({ id: e.id, name: e.name, teamName: e.teamName, marketRegion: (e.marketRegion as QuotationMarketRegion | null) ?? null, isManager: e.isManager }));

  return {
    generatedAt: now.toISOString(),
    period,
    periodStart: startYmd,
    limited: allFinishSteps.length > FINISH_LIMIT,
    regions: regionProgress({
      arrivals: sends.map((s) => ({ region: regionOf(s.inquiryId) })),
      open: open.map((r) => ({ region: (r.inquiry.marketRegion as QuotationMarketRegion | null) ?? null, inBox: r.stage === 'TECHNICAL_OFFICE' && r.toStatus === 'IN_BOX' })),
      rounds: rounds.map((r) => ({ region: regionOf(r.inquiryId), finish: r.finish, late: r.late })),
    }),
    ...engineerOverview({ people, rounds, held, vipOpenOf: (id) => vipOf.get(id) ?? 0 }),
  };
}
