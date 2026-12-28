/**
 * The Sales dashboard (item 18), read from Sales data only. A Sales rep sees their own quotations; the
 * Sales manager (or an admin) sees the whole team with a row per rep. Grouped counts and small bounded
 * reads only: the current versions are counted in the database, never loaded.
 */
import { regionCoverage } from './salesRegionCoverage';
import type { Prisma, QuotationMarketRegion } from '@prisma/client';
import type { RequestActor } from './auth';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { MARKET_REGIONS, REGION_LABEL, computeFlowCounters, flowActorRoles, workingDaysBetween } from '../domain/quotationFlow';
import { SALES_WHERE_NOW, SALES_WHERE_NOW_LABEL, isOpenForSales, salesWhereNow, type SalesWhereNow } from '../domain/salesDashboard';
import { cairoMonthStartYmd, cairoYmd, lastWorkingDays } from '../domain/technicalOfficeMetrics';
import {
  LIVE_INQUIRY,
  QuotationFlowError,
  cairoDayStart,
  prismaOrThrow,
  requireActor,
  salesListWhere,
  salesWhereNowWhere,
  userNames,
  type SalesListFilter,
} from './quotationFlowService';
import { salesRegionScopeOf } from './salesRegionScope';
import { lateAmong, lateIds } from './dashboardStates/salesStates';
import { approvalWaitingInquiryIds } from './salesApprovalQueue';

const TREND_DAYS = 20;
const TURNAROUND_DAYS = 30;
const TURNAROUND_LIMIT = 500;
const LEADERBOARD_DAYS = 90;
const OLDEST_LISTED = 6;


type RegionKey = QuotationMarketRegion | 'NONE';
const REGION_KEYS: RegionKey[] = [...MARKET_REGIONS, 'NONE'];
/** The groups of the manager's per-rep table (drafts are not counted per rep). */
const REP_GROUPS: SalesWhereNow[] = ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'RETURNED', 'PRICED'];

function emptyCounts(): Record<SalesWhereNow, number> {
  return Object.fromEntries(SALES_WHERE_NOW.map((w) => [w, 0])) as Record<SalesWhereNow, number>;
}

export async function getSalesDashboard(actor: RequestActor, now = new Date()) {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales sees the Sales dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  // One region rule for the dashboard and the list (salesRegionScope.ts): a card's number and the list it opens agree.
  const { team, isHeadOfSales, managedRegions, regionFilter } = await salesRegionScopeOf(prisma, actor, who.id);
  const scope = team ? 'all' : 'mine';
  // Every count below uses the Sales list's own condition, so the list a card opens shows its number.
  const listWhere = (f: SalesListFilter): Prisma.CommercialInquiryWhereInput => {
    const base = salesListWhere({ scope, ...f }, { actor, userId: who.id });
    return team && !isHeadOfSales ? { AND: [base, regionFilter] } : base;
  };
  const flowOwner: Prisma.QuotationFlowWhereInput = team
    ? (isHeadOfSales ? {} : { inquiry: regionFilter })
    : { salesUserId: who.id };
  const monthStartYmd = cairoMonthStartYmd(now);
  const trendDays = lastWorkingDays(now, TREND_DAYS);
  const trendStart = cairoDayStart(trendDays[0]) ?? now;
  const leadersFrom = cairoYmd(new Date(now.getTime() - LEADERBOARD_DAYS * 86_400_000));

  // By region and where now: one grouped count per group.
  const [perGroup, sentMonth, sends, completed, oldest, leaders, perRep] = await Promise.all([
    Promise.all(SALES_WHERE_NOW.map((w) => prisma.commercialInquiry.groupBy({ by: ['marketRegion'], where: listWhere({ whereNow: w }), _count: { _all: true } }))),
    prisma.commercialInquiry.count({ where: listWhere({ sentFrom: monthStartYmd }) }),
    prisma.quotationFlowEvent
      .findMany({
        where: { createdAt: { gte: trendStart }, action: 'send_to_technical_office', ...(team ? {} : { actorUserId: who.id }) },
        select: { inquiryId: true, createdAt: true },
      })
      // A step carries no region: a regional manager's chart keeps the sends of the quotations in their regions.
      .then(async (rows) => {
        if (!team || isHeadOfSales) return rows;
        const ours = new Set((await prisma.commercialInquiry.findMany({ where: { AND: [{ id: { in: rows.map((r) => r.inquiryId) } }, regionFilter] }, select: { id: true } })).map((r) => r.id));
        return rows.filter((r) => ours.has(r.inquiryId));
      }),
    prisma.quotationFlow.findMany({
      where: { ...flowOwner, lastAction: 'costing_complete', lastActionAt: { gte: new Date(now.getTime() - TURNAROUND_DAYS * 86_400_000) } },
      orderBy: { lastActionAt: 'desc' },
      take: TURNAROUND_LIMIT,
      select: { inquiryId: true, inquiryGroupKey: true },
    }),
    prisma.quotationFlow.findMany({
      where: {
        ...flowOwner,
        // Both conditions: naming `inquiry` here alone would replace a manager's region filter.
        inquiry: team && !isHeadOfSales ? { AND: [LIVE_INQUIRY, regionFilter] } : LIVE_INQUIRY,
        OR: [{ stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION'] } }, { stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }],
        sentToTechnicalOfficeAt: { not: null },
      },
      orderBy: { sentToTechnicalOfficeAt: 'asc' },
      take: OLDEST_LISTED,
      select: { inquiryId: true, stage: true, toStatus: true, sentToTechnicalOfficeAt: true, inquiry: { select: { inquiryNumber: true, commercialMetadata: true, customerName: true } } },
    }),
    prisma.commercialInquiry.groupBy({
      by: ['customerName'],
      where: listWhere({ dateFrom: leadersFrom }),
      _count: { _all: true },
      orderBy: { _count: { customerName: 'desc' } },
      take: 5,
    }),
    team
      ? Promise.all(
          REP_GROUPS.map((w) =>
            prisma.quotationFlow.groupBy({
              by: ['salesUserId'],
              where: {
                salesUserId: { not: null },
                inquiry: isHeadOfSales ? salesWhereNowWhere(w) : { AND: [salesWhereNowWhere(w), regionFilter] },
              },
              _count: { _all: true },
            })
          )
        )
      : Promise.resolve([] as Array<Array<{ salesUserId: string | null; _count: { _all: number } }>>),
  ]);

  // Region x where-now matrix.
  const byRegion = Object.fromEntries(REGION_KEYS.map((r) => [r, emptyCounts()])) as Record<RegionKey, Record<SalesWhereNow, number>>;
  SALES_WHERE_NOW.forEach((w, i) => {
    for (const g of perGroup[i]) byRegion[(g.marketRegion ?? 'NONE') as RegionKey][w] += g._count._all;
  });
  const byWhereNow = emptyCounts();
  for (const r of REGION_KEYS) for (const w of SALES_WHERE_NOW) byWhereNow[w] += byRegion[r][w];
  const open = SALES_WHERE_NOW.filter(isOpenForSales).reduce((n, w) => n + byWhereNow[w], 0);

  // Sent to the Technical Office per working day, for the trend.
  const trendCounts = new Map(trendDays.map((d) => [d, new Set<string>()]));
  for (const s of sends) trendCounts.get(cairoYmd(s.createdAt))?.add(s.inquiryId);
  const trend = trendDays.map((day) => ({ day, total: trendCounts.get(day)?.size ?? 0 }));

  // Turnaround: from the first send to the Technical Office to Costing's price, working days.
  const keys = [...new Set(completed.map((c) => c.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const lone = completed.filter((c) => !c.inquiryGroupKey).map((c) => c.inquiryId);
  const select = { inquiryId: true, inquiryGroupKey: true, action: true, toStage: true, toStatus: true, createdAt: true } as const;
  const steps = [
    ...(keys.length ? await prisma.quotationFlowEvent.findMany({ where: { inquiryGroupKey: { in: keys } }, select }) : []),
    ...(lone.length ? await prisma.quotationFlowEvent.findMany({ where: { inquiryId: { in: lone }, inquiryGroupKey: null }, select }) : []),
  ];
  const grouped = new Map<string, typeof steps>();
  for (const e of steps) {
    const k = e.inquiryGroupKey ? `g:${e.inquiryGroupKey}` : `i:${e.inquiryId}`;
    const list = grouped.get(k);
    if (list) list.push(e);
    else grouped.set(k, [e]);
  }
  const turnarounds: number[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const first = list.find((e) => e.action === 'send_to_technical_office');
    const priced = [...list].reverse().find((e) => e.action === 'costing_complete');
    if (!first || !priced || priced.createdAt < first.createdAt) continue;
    const c = computeFlowCounters({ createdAt: first.createdAt, events: list.filter((e) => e.createdAt >= first.createdAt && e.createdAt <= priced.createdAt), now: priced.createdAt });
    turnarounds.push(c.totalWorkingDays);
  }
  const avgTurnaroundDays = turnarounds.length ? Math.round((turnarounds.reduce((n, v) => n + v, 0) / turnarounds.length) * 10) / 10 : null;

  // A row per rep for the manager.
  const repCount = (w: SalesWhereNow, id: string) => perRep[REP_GROUPS.indexOf(w)]?.find((g) => g.salesUserId === id)?._count._all ?? 0;
  const repIds = [...new Set(perRep.flat().map((g) => g.salesUserId).filter((v): v is string => Boolean(v)))];
  const [names, repSent] = await Promise.all([
    userNames(repIds),
    team && repIds.length
      ? prisma.quotationFlow.groupBy({ by: ['salesUserId'], where: { salesUserId: { in: repIds }, inquiry: listWhere({ sentFrom: monthStartYmd }) }, _count: { _all: true } })
      : Promise.resolve([] as Array<{ salesUserId: string | null; _count: { _all: number } }>),
  ]);
  const reps = repIds
    .map((id) => ({
      id,
      name: names.get(id) ?? 'Sales user',
      open: REP_GROUPS.filter(isOpenForSales).reduce((n, w) => n + repCount(w, id), 0),
      waitingOnSales: repCount('RETURNED', id),
      priced: repCount('PRICED', id),
      sentMonth: repSent.find((g) => g.salesUserId === id)?._count._all ?? 0,
    }))
    .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));

  // Priced offers that have waited too long for Sales: the rows the "Priced, offer to approve" list marks Late.
  const pricedLate = byWhereNow.PRICED ? (await lateAmong(listWhere({ whereNow: 'PRICED' }), now)).length : 0;

  // The mark on an oldest row follows the Late card's own rule, so the two never disagree.
  const lateOldest = new Set(oldest.length ? await lateIds({ id: { in: oldest.map((o) => o.inquiryId) } }, now) : []);

  return {
    generatedAt: now.toISOString(),
    scope: team ? 'team' : 'mine',
    /** D8: a Sales manager with no team/region membership and no Head of Sales flag — nothing to show. */
    noRegionAssigned: team && !isHeadOfSales && managedRegions.length === 0,
    /** R13-5: an administrator is warned about a region without an active Sales Manager (null for everyone else). */
    regionCoverageWarning: flowActorRoles(actor).admin ? (await regionCoverage()).warning : null,
    totals: {
      open,
      drafts: byWhereNow.DRAFT,
      waitingOnSales: byWhereNow.RETURNED,
      /** R13-4: priced drafts with an approval-required pricing alarm that this manager may approve and has not (the "Waiting for my approval" chip; the list is counter=approval). */
      // The list applies the manager's regions, so the number does too (their own quotation of another region is not in it).
      waitingForMyApproval: team ? await prisma.commercialInquiry.count({ where: { AND: [{ id: { in: await approvalWaitingInquiryIds(actor) } }, ...(isHeadOfSales ? [] : [regionFilter])] } }) : 0,
      priced: byWhereNow.PRICED,
      pricedLate,
      atTechnicalOffice: byWhereNow.TECHNICAL_OFFICE,
      atCosting: byWhereNow.COSTING,
      sentMonth,
      sentMonthFrom: monthStartYmd,
      avgTurnaroundDays,
      turnaroundMeasured: turnarounds.length,
    },
    byWhereNow: SALES_WHERE_NOW.map((w) => ({ key: w, label: SALES_WHERE_NOW_LABEL[w], count: byWhereNow[w] })),
    byRegion: REGION_KEYS.filter((r) => r !== 'NONE' || SALES_WHERE_NOW.some((w) => byRegion.NONE[w] > 0)).map((r) => ({
      region: r,
      label: r === 'NONE' ? 'No region' : REGION_LABEL[r],
      counts: byRegion[r],
      open: SALES_WHERE_NOW.filter(isOpenForSales).reduce((n, w) => n + byRegion[r][w], 0),
    })),
    trend,
    oldest: oldest.map((o) => ({
      inquiryId: o.inquiryId,
      number: displayInquiryNumber(o.inquiry),
      customerName: o.inquiry.customerName,
      late: lateOldest.has(o.inquiryId),
      whereNow: SALES_WHERE_NOW_LABEL[salesWhereNow(o) ?? 'TECHNICAL_OFFICE'],
      days: Math.round(workingDaysBetween(o.sentToTechnicalOfficeAt as Date, now) * 10) / 10,
      /** Clock time since it was sent, for the new look (formatElapsed). */
      ageMs: Math.max(0, now.getTime() - (o.sentToTechnicalOfficeAt as Date).getTime()),
    })),
    customers: leaders.map((l) => ({ name: l.customerName, quotations: l._count._all })),
    /** The first day the top customers count from (the list a bar opens starts there too). */
    customersFrom: leadersFrom,
    reps,
    attention: [
      { key: 'RETURNED', label: 'Returned to Sales', detail: 'Change and send again', count: byWhereNow.RETURNED, tone: 'warning' as const },
      { key: 'PRICED', label: 'Priced, offer to approve', detail: pricedLate ? `Send the offer · ${pricedLate} late` : 'Send the offer', count: byWhereNow.PRICED, tone: pricedLate ? ('warning' as const) : ('info' as const) },
      { key: 'DRAFT', label: 'Drafts not sent', detail: 'Finish and send to the Technical Office', count: byWhereNow.DRAFT, tone: 'info' as const },
    ].filter((a) => a.count > 0),
  };
}
