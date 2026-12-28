/**
 * What the Technical Office manager's dashboard adds over the live counts (item 36): the "needs
 * attention" strip, today's forecast and the bottleneck view (where quotations wait longest), plus the
 * VIP request counts so the one dashboard covers both kinds of work.
 */
import type { RequestActor } from './auth';
import {
  COUNTER_DEPARTMENT_LABEL,
  computeFlowCounters,
  workingDaysBetween,
  workingMsBetween,
  type CounterDepartment,
} from '../domain/quotationFlow';
import { todayForecast, DAY_MS, cairoYmd } from '../domain/technicalOfficeMetrics';
import type { AssignView } from '../domain/technicalOfficeAssign';
import { LIVE_INQUIRY, QuotationFlowError, cairoStartOfToday, prismaOrThrow, getTechnicalOfficeManagerDashboard, requireActor } from './quotationFlowService';
import { officeRegionScope, type OfficeRegionScope } from './technicalOfficeRegion';
import { countCablesToDecide } from './cableLibrary/quotationCablesWaiting';
import { readVipAssignRows } from './technicalOfficeAssignService';

/** Where a click on an attention item goes: a card of the live dashboard or of the Assign screen. */
export type AttentionTarget =
  | { screen: 'live'; card: 'late' | 'atProcurement' | 'returnedToSales' | 'inBox' }
  | { screen: 'assign'; view: AssignView; source?: 'SALES' | 'VIP'; sentBefore?: string }
  /** The one approval queue of cables (Technical Office, Cable import). */
  | { screen: 'cables' };

export interface AttentionItem {
  key: string;
  label: string;
  detail: string;
  count: number;
  tone: 'critical' | 'warning' | 'info';
  target: AttentionTarget;
}

const BOTTLENECK_DAYS = 30;
const BOTTLENECK_LIMIT = 1500;
const BOTTLENECK_CACHE_MS = 60_000;
// One answer per reader's regions.
const bottleneckCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof buildBottleneck>> }>();

export function resetTechnicalOfficeInsightsCache() {
  bottleneckCache.clear();
}

const DEPARTMENTS: CounterDepartment[] = ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING'];

function departmentOfStage(stage: string, toStatus: string): CounterDepartment | null {
  if (stage === 'SALES') return toStatus === 'RETURNED_TO_SALES' ? 'SALES' : null;
  if (stage === 'TECHNICAL_OFFICE') return 'TECHNICAL_OFFICE';
  if (stage === 'PROCUREMENT') return 'PROCUREMENT';
  if (stage === 'COSTING' || stage === 'COSTING_QUESTION') return 'COSTING';
  return null;
}

/**
 * Where quotations wait: per department, what waits there now and for how long (working days since it
 * arrived), and over the quotations Costing finished in the last 30 days, the average working days each
 * spent in that department, from the step timestamps.
 */
async function buildBottleneck(now: Date, region: OfficeRegionScope) {
  const prisma = prismaOrThrow();
  const since = new Date(now.getTime() - BOTTLENECK_DAYS * DAY_MS);
  const [openRows, allCompleted] = await Promise.all([
    prisma.quotationFlow.findMany({
      where: {
        AND: [region.flow],
        inquiry: LIVE_INQUIRY,
        OR: [{ stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION'] } }, { stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }],
      },
      select: { stage: true, toStatus: true, stageEnteredAt: true },
    }),
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: since }, action: 'costing_complete' },
      orderBy: { createdAt: 'desc' },
      take: BOTTLENECK_LIMIT,
      select: { inquiryId: true, inquiryGroupKey: true },
    }),
  ]);
  const completed = await region.keep(allCompleted);
  const keys = [...new Set(completed.map((c) => c.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const lone = [...new Set(completed.filter((c) => !c.inquiryGroupKey).map((c) => c.inquiryId))];
  const select = { inquiryId: true, inquiryGroupKey: true, action: true, toStage: true, toStatus: true, createdAt: true } as const;
  const steps = [
    ...(keys.length ? await prisma.quotationFlowEvent.findMany({ where: { inquiryGroupKey: { in: keys } }, select }) : []),
    ...(lone.length ? await prisma.quotationFlowEvent.findMany({ where: { inquiryId: { in: lone }, inquiryGroupKey: null }, select }) : []),
  ];
  const byKey = new Map<string, typeof steps>();
  for (const e of steps) {
    const k = e.inquiryGroupKey ? `g:${e.inquiryGroupKey}` : `i:${e.inquiryId}`;
    const list = byKey.get(k);
    if (list) list.push(e);
    else byKey.set(k, [e]);
  }
  const totals: Record<CounterDepartment, number> = { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 };
  let measured = 0;
  /** The Technical Office's own time, by what the quotation was doing there; time on hold is not counted in its average. */
  const office = { IN_BOX: 0, ENGINEER: 0, ON_HOLD: 0 };
  for (const list of byKey.values()) {
    list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const end = [...list].reverse().find((e) => e.action === 'costing_complete');
    if (!end) continue;
    // From the first send to Costing's last answer: Sales draft time before the first send is not waiting.
    const upTo = list.filter((e) => e.createdAt <= end.createdAt);
    const c = computeFlowCounters({ createdAt: upTo[0].createdAt, events: upTo, now: end.createdAt });
    for (const d of DEPARTMENTS) totals[d] += c.departmentWorkingDays[d];
    upTo.forEach((step, i) => {
      const next = upTo[i + 1];
      if (!next || step.toStage !== 'TECHNICAL_OFFICE') return;
      office[step.toStatus === 'IN_BOX' || step.toStatus === 'ON_HOLD' ? step.toStatus : 'ENGINEER'] += workingMsBetween(step.createdAt, next.createdAt);
    });
    measured += 1;
  }
  const rows = DEPARTMENTS.map((d) => {
    const waiting = openRows.filter((r) => departmentOfStage(r.stage, r.toStatus) === d);
    const waits = waiting.map((r) => workingDaysBetween(r.stageEnteredAt, now));
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      department: d,
      label: COUNTER_DEPARTMENT_LABEL[d],
      waitingNow: waiting.length,
      avgWaitNowDays: waits.length ? round(waits.reduce((n, v) => n + v, 0) / waits.length) : null,
      maxWaitNowDays: waits.length ? round(Math.max(...waits)) : null,
      avgDaysPerQuotation: measured ? round(totals[d] / measured) : null,
    };
  });
  const perQuotation = (ms: number) => Math.round((ms / DAY_MS / measured) * 100) / 100;
  const officeTime = measured ? { inBoxDays: perQuotation(office.IN_BOX), engineerDays: perQuotation(office.ENGINEER), onHoldDays: perQuotation(office.ON_HOLD) } : null;
  return { days: BOTTLENECK_DAYS, measured, departments: rows, slowest: slowestDepartment(rows, measured), officeTime };
}

/**
 * The department the bars show as slowest. The bars plot the measured average only, so with nothing
 * measured there is no slowest (the text then says nothing is measured, matching the empty bars).
 */
export function slowestDepartment(rows: Array<{ department: CounterDepartment; avgDaysPerQuotation: number | null }>, measured: number): CounterDepartment | null {
  if (!measured) return null;
  const top = rows.filter((r) => (r.avgDaysPerQuotation ?? 0) > 0).sort((a, b) => (b.avgDaysPerQuotation ?? 0) - (a.avgDaysPerQuotation ?? 0))[0];
  return top?.department ?? null;
}

async function bottleneck(now: Date, region: OfficeRegionScope) {
  const hit = bottleneckCache.get(region.key);
  if (hit && now.getTime() - hit.at < BOTTLENECK_CACHE_MS) return hit.value;
  const value = await buildBottleneck(now, region);
  bottleneckCache.set(region.key, { at: now.getTime(), value });
  return value;
}

/** The manager's attention strip, forecast, bottleneck view and VIP counts. */
export async function getTechnicalOfficeManagerInsights(actor: RequestActor, now = new Date()) {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager sees this dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const region = await officeRegionScope(who);
  const [cablesWaiting, dashboard, vip, waitingSinceYesterday, neck] = await Promise.all([
    countCablesToDecide(actor),
    getTechnicalOfficeManagerDashboard(actor),
    readVipAssignRows(now),
    prisma.quotationFlow.count({
      where: { AND: [region.flow], stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', inquiry: LIVE_INQUIRY, sentToTechnicalOfficeAt: { lt: cairoStartOfToday(now) } },
    }),
    bottleneck(now, region),
  ]);
  const vipOpen = vip.filter((r) => r.status !== 'done');
  const vipCounts = {
    open: vipOpen.length,
    cables: vipOpen.reduce((n, r) => n + r.requestIds.length, 0),
    unassigned: vipOpen.filter((r) => r.status === 'unassigned').length,
    late: vipOpen.filter((r) => r.timer.tone === 'LATE').length,
    doneToday: vip.filter((r) => r.status === 'done').length,
  };
  const s = dashboard.status;
  const vipCountsNear = vipOpen.filter((r) => r.timer.tone === 'NEAR').length;
  const items: AttentionItem[] = [
    { key: 'late', label: 'Late quotations', detail: 'Over 3 working days at the office', count: s.late, tone: 'critical', target: { screen: 'live', card: 'late' } },
    { key: 'vipLate', label: 'VIP requests past their SLA', detail: 'Over 24 hours with the office', count: vipCounts.late, tone: 'critical', target: { screen: 'assign', view: 'late', source: 'VIP' } },
    { key: 'near', label: 'Close to the limit', detail: 'Within a working day of 3 days, or VIP at risk', count: s.nearLimit + vipCountsNear, tone: 'warning', target: { screen: 'assign', view: 'near_limit' } },
    { key: 'waitingBox', label: 'In the box since yesterday', detail: 'Nobody took them yet', count: waitingSinceYesterday, tone: 'warning', target: { screen: 'assign', view: 'unassigned', source: 'SALES', sentBefore: cairoYmd(now) } },
    { key: 'vipUnassigned', label: 'VIP requests without an engineer', detail: 'Assign them from the Assign screen', count: vipCounts.unassigned, tone: 'warning', target: { screen: 'assign', view: 'unassigned', source: 'VIP' } },
    { key: 'cables', label: 'Cables waiting for approval', detail: 'To be added to the Cable Master', count: cablesWaiting, tone: 'warning', target: { screen: 'cables' } },
    { key: 'procurement', label: 'Waiting on Procurement', detail: 'Material availability asked', count: s.atProcurement, tone: 'info', target: { screen: 'live', card: 'atProcurement' } },
    { key: 'sales', label: 'Waiting on Sales', detail: 'Returned to Sales for changes', count: s.returnedToSales, tone: 'info', target: { screen: 'live', card: 'returnedToSales' } },
  ];
  return {
    generatedAt: now.toISOString(),
    attention: items.filter((i) => i.count > 0),
    forecast: todayForecast({
      now,
      receivedToday: dashboard.receivedToday,
      finishedOfReceivedToday: dashboard.finishedOfReceivedToday,
      finishedToday: dashboard.finishedToday,
    }),
    bottleneck: neck,
    vip: vipCounts,
  };
}
