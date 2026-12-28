/**
 * The three state cards of the Sales dashboards and the state filter of the Sales list (R13-15). The caller passes the condition of the
 * reader's own Sales list (own quotations, own regions, or all: salesListWhere with salesRegionScope), so no scope is decided here.
 *
 *  - Finished: the current offer was issued to the customer this month.
 *  - Open: not yet priced and not rejected (SALES_OPEN_WHERE_NOW), so Pending plus Late is the "Open quotations" card.
 *  - Late: open, and past the limit in the department that has it now (lateState), not on hold.
 *  - Pending: open and not late; drafts are pending and never late.
 */
import type { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { SALES_OPEN_WHERE_NOW } from '../../domain/salesDashboard';
import { dashboardStateOf, stateOf, type DashboardState } from '../../domain/dashboardStates';
import { cairoMonthStartYmd } from '../../domain/technicalOfficeMetrics';
import { LATE_CANDIDATE_WHERE, readLateStates, stayWallPrefilter } from '../quotationLate/lateReader';
import { QuotationFlowError, cairoDayStart, prismaOrThrow, requireActor, salesListWhere } from '../quotationFlowService';
import { salesRegionScopeOf } from '../salesRegionScope';

type Where = Prisma.CommercialInquiryWhereInput;

/** Open as everywhere in Sales: not yet priced and not rejected (the "Open quotations" card and its list). */
const OPEN_GROUPS = SALES_OPEN_WHERE_NOW.join(',');
const ISSUED: Where = { quotations: { some: { isCurrent: true, issuedAt: { not: null } } } };

function openWhere(list: Where): Where {
  return { AND: [list, salesListWhere({ whereNow: OPEN_GROUPS }, null), { status: { not: 'QUOTED' } }, { NOT: ISSUED }] };
}

function finishedWhere(list: Where, now: Date): Where {
  const since = cairoDayStart(cairoMonthStartYmd(now));
  return { AND: [list, { quotations: { some: { isCurrent: true, issuedAt: { gte: since ?? now } } } }] };
}

/** The quotations of a list that are late: the one rule behind the Late card, its list and a row's mark. */
export async function lateIds(list: Where, now: Date): Promise<string[]> {
  return lateAmong(openWhere(list), now);
}

/** Late by the same rule (lateState) among any quotations: a priced offer that waits for Sales is late too, though it is not "open". */
export async function lateAmong(inquiry: Where, now: Date): Promise<string[]> {
  const rows = await prismaOrThrow().quotationFlow.findMany({
    where: { AND: [LATE_CANDIDATE_WHERE, stayWallPrefilter(now), { inquiry }] },
    select: { inquiryId: true, inquiryGroupKey: true, toStatus: true, inquiry: { select: { createdAt: true } } },
  });
  const states = await readLateStates(rows.map((r) => ({ inquiryId: r.inquiryId, inquiryGroupKey: r.inquiryGroupKey, createdAt: r.inquiry.createdAt, issued: false })), now);
  return rows.filter((r) => stateOf({ finished: false, onHold: r.toStatus === 'ON_HOLD', late: Boolean(states.get(r.inquiryId)?.late) }) === 'late').map((r) => r.inquiryId);
}

/** The Sales list narrowed to a state (`?state=`); the list as it is when the request names none. */
export async function withSalesState(list: Where, state: unknown, now = new Date()): Promise<Where> {
  const asked: DashboardState | null = dashboardStateOf(state);
  if (!asked) return list;
  if (asked === 'finished') return finishedWhere(list, now);
  const late = await lateIds(list, now);
  return { AND: [openWhere(list), { id: asked === 'late' ? { in: late } : { notIn: late } }] };
}

/** The three cards over the reader's own Sales list: a representative's own, a manager's regions, everything for the Head of Sales. */
export async function getSalesStates(actor: RequestActor, now = new Date()) {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales sees the Sales dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const region = await salesRegionScopeOf(prisma, actor, who.id);
  const base = salesListWhere({ scope: region.team ? 'all' : 'mine' }, { actor, userId: who.id });
  const list: Where = region.team && !region.isHeadOfSales ? { AND: [base, region.regionFilter] } : base;
  const [late, open, finished, onHold] = await Promise.all([
    lateIds(list, now),
    prisma.commercialInquiry.count({ where: openWhere(list) }),
    prisma.commercialInquiry.count({ where: finishedWhere(list, now) }),
    prisma.commercialInquiry.count({ where: { AND: [openWhere(list), { quotationFlow: { is: { stage: 'TECHNICAL_OFFICE', toStatus: 'ON_HOLD' } } }] } }),
  ]);
  return {
    generatedAt: now.toISOString(),
    scope: region.team ? ('team' as const) : ('mine' as const),
    noRegionAssigned: region.noRegionAssigned,
    states: { finished, pending: open - late.length, late: late.length, open, onHold },
  };
}
