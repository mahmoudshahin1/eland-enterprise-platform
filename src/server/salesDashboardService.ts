/**
 * The Sales dashboard (item 18), read from Sales data only. A Sales rep sees their own quotations; the
 * Sales manager (or an admin) sees the whole team with a row per rep. Grouped counts and small bounded
 * reads only: the current versions are counted in the database, never loaded.
 */
import type { Prisma, QuotationMarketRegion } from '@prisma/client';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { MARKET_REGIONS, REGION_LABEL, computeFlowCounters, workingDaysBetween } from '../domain/quotationFlow';
import { SALES_WHERE_NOW, SALES_WHERE_NOW_LABEL, isOpenForSales, salesWhereNow, type SalesWhereNow } from '../domain/salesDashboard';
import { cairoMonthStartYmd, cairoYmd, lastWorkingDays } from '../domain/technicalOfficeMetrics';
import { QuotationFlowError, SALES_NEVER_SENT, cairoDayStart, requireActor, salesOwnerWhere, userNames } from './quotationFlowService';

const TREND_DAYS = 20;
const TURNAROUND_DAYS = 30;
const TURNAROUND_LIMIT = 500;
const LEADERBOARD_DAYS = 90;
const OLDEST_LISTED = 6;

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('The database is not available.', 'DB_UNAVAILABLE');
  return prisma;
}

function isSalesManager(actor: RequestActor): boolean {
  const roles = [...(actor.roles || []), actor.role || ''].map((r) => String(r).toUpperCase());
  return roles.includes('SALES_MANAGER') || roles.includes('SYSTEM_ADMINISTRATOR');
}

type RegionKey = QuotationMarketRegion | 'NONE';
const REGION_KEYS: RegionKey[] = [...MARKET_REGIONS, 'NONE'];

function emptyCounts(): Record<SalesWhereNow, number> {
  return Object.fromEntries(SALES_WHERE_NOW.map((w) => [w, 0])) as Record<SalesWhereNow, number>;
}

export async function getSalesDashboard(actor: RequestActor, now = new Date()) {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales sees the Sales dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const team = isSalesManager(actor);
  const mine: Prisma.CommercialInquiryWhereInput = team ? {} : salesOwnerWhere(actor, who.id);
  const current: Prisma.CommercialInquiryWhereInput = { AND: [{ isCurrent: true }, mine] };
  const flowOwner: Prisma.QuotationFlowWhereInput = team ? {} : { salesUserId: who.id };
  const monthStart = cairoDayStart(cairoMonthStartYmd(now)) ?? now;
  const trendDays = lastWorkingDays(now, TREND_DAYS);
  const trendStart = cairoDayStart(trendDays[0]) ?? now;

  // By region and where now: one grouped count per region on the path, one for versions never sent.
  const regionWhere = (r: RegionKey): Prisma.CommercialInquiryWhereInput => ({ marketRegion: r === 'NONE' ? null : r });
  const [onPath, neverSent, sends, completed, oldest, leaders, perRep] = await Promise.all([
    Promise.all(
      REGION_KEYS.map((r) =>
        prisma.quotationFlow.groupBy({ by: ['stage', 'toStatus'], where: { inquiry: { AND: [current, regionWhere(r)] } }, _count: { _all: true } })
      )
    ),
    prisma.commercialInquiry.groupBy({ by: ['marketRegion'], where: { AND: [current, SALES_NEVER_SENT] }, _count: { _all: true } }),
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: new Date(Math.min(monthStart.getTime(), trendStart.getTime())) }, action: 'send_to_technical_office', ...(team ? {} : { actorUserId: who.id }) },
      select: { inquiryId: true, createdAt: true, actorUserId: true },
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
        inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } },
        OR: [{ stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION'] } }, { stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }],
        sentToTechnicalOfficeAt: { not: null },
      },
      orderBy: { sentToTechnicalOfficeAt: 'asc' },
      take: OLDEST_LISTED,
      select: { inquiryId: true, stage: true, toStatus: true, sentToTechnicalOfficeAt: true, inquiry: { select: { inquiryNumber: true, commercialMetadata: true, customerName: true } } },
    }),
    prisma.commercialInquiry.groupBy({
      by: ['customerName'],
      where: { AND: [current, { createdAt: { gte: new Date(now.getTime() - LEADERBOARD_DAYS * 86_400_000) } }, { OR: [{ quotationFlow: { isNot: null } }, SALES_NEVER_SENT] }] },
      _count: { _all: true },
      orderBy: { _count: { customerName: 'desc' } },
      take: 5,
    }),
    team
      ? prisma.quotationFlow.groupBy({ by: ['salesUserId', 'stage', 'toStatus'], where: { salesUserId: { not: null }, inquiry: { isCurrent: true } }, _count: { _all: true } })
      : Promise.resolve([] as Array<{ salesUserId: string | null; stage: string; toStatus: string; _count: { _all: number } }>),
  ]);

  // Region x where-now matrix.
  const byRegion = Object.fromEntries(REGION_KEYS.map((r) => [r, emptyCounts()])) as Record<RegionKey, Record<SalesWhereNow, number>>;
  REGION_KEYS.forEach((r, i) => {
    for (const g of onPath[i]) {
      const w = salesWhereNow(g);
      if (w) byRegion[r][w] += g._count._all;
    }
  });
  for (const g of neverSent) byRegion[(g.marketRegion ?? 'NONE') as RegionKey].DRAFT += g._count._all;
  const byWhereNow = emptyCounts();
  for (const r of REGION_KEYS) for (const w of SALES_WHERE_NOW) byWhereNow[w] += byRegion[r][w];
  const open = SALES_WHERE_NOW.filter(isOpenForSales).reduce((n, w) => n + byWhereNow[w], 0);

  // Sent to the Technical Office: this month, and per working day for the trend.
  const sentMonth = new Set(sends.filter((s) => s.createdAt >= monthStart).map((s) => s.inquiryId)).size;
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
  const repIds = [...new Set(perRep.map((g) => g.salesUserId).filter((v): v is string => Boolean(v)))];
  const names = await userNames(repIds);
  const reps = repIds
    .map((id) => {
      const counts = emptyCounts();
      for (const g of perRep.filter((x) => x.salesUserId === id)) {
        const w = salesWhereNow(g);
        if (w) counts[w] += g._count._all;
      }
      return {
        id,
        name: names.get(id) ?? 'Sales user',
        open: SALES_WHERE_NOW.filter((w) => w !== 'DRAFT' && isOpenForSales(w)).reduce((n, w) => n + counts[w], 0),
        waitingOnSales: counts.RETURNED,
        priced: counts.PRICED,
        sentMonth: new Set(sends.filter((s) => s.actorUserId === id && s.createdAt >= monthStart).map((s) => s.inquiryId)).size,
      };
    })
    .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));

  return {
    generatedAt: now.toISOString(),
    scope: team ? 'team' : 'mine',
    totals: {
      open,
      drafts: byWhereNow.DRAFT,
      waitingOnSales: byWhereNow.RETURNED,
      priced: byWhereNow.PRICED,
      atTechnicalOffice: byWhereNow.TECHNICAL_OFFICE,
      atCosting: byWhereNow.COSTING,
      sentMonth,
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
      whereNow: SALES_WHERE_NOW_LABEL[salesWhereNow(o) ?? 'TECHNICAL_OFFICE'],
      days: Math.round(workingDaysBetween(o.sentToTechnicalOfficeAt as Date, now) * 10) / 10,
    })),
    customers: leaders.map((l) => ({ name: l.customerName, quotations: l._count._all })),
    reps,
    attention: [
      { key: 'RETURNED', label: 'Returned to Sales', detail: 'Change and send again', count: byWhereNow.RETURNED, tone: 'warning' as const },
      { key: 'PRICED', label: 'Priced, ready for the customer', detail: 'Send the offer', count: byWhereNow.PRICED, tone: 'info' as const },
      { key: 'DRAFT', label: 'Drafts not sent', detail: 'Finish and send to the Technical Office', count: byWhereNow.DRAFT, tone: 'info' as const },
    ].filter((a) => a.count > 0),
  };
}
