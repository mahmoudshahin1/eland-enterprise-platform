/**
 * Team follow-up pages for the Technical Office manager (item 32): one engineer, one team (Local,
 * Export Europe, Export Africa) or the whole office. Also the engineer's own "at a glance" view
 * (item 17): an engineer may read their own page only.
 *
 * Reads are bounded and indexed: open work comes from the open path rows (stage index); finished work
 * from this month's finishing steps (createdAt index) and the steps of those quotations only (group
 * index), read in chunks, with at most FINISH_LIMIT finishing steps.
 */
import { sectionHeadTeamOf } from './technicalOfficeSectionHead';
import { SECTION_HEAD_NEEDS_TEAM } from '../domain/technicalOfficeSectionHead';
import type { RequestActor } from './auth';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { REGION_LABEL, TECHNICAL_OFFICE_DUE_WORKING_DAYS, TO_STATUS_LABEL, isMarketRegion, type FlowToStatus, type QuotationMarketRegion } from '../domain/quotationFlow';
import { VIP_TO_STATES } from '../domain/technicalOfficeAssign';
import {
  FINISH_ACTIONS,
  HOUR_MS,
  cairoMonthStartYmd,
  cairoWeekStartYmd,
  cairoYmd,
  dailyTrend,
  finishedRounds,
  holdMsBetween,
  lastWorkingDays,
  loadBalance,
  outputCounts,
  percent,
  summarizeRounds,
  type FinishedRound,
  type MetricEvent,
} from '../domain/technicalOfficeMetrics';
import {
  LIVE_INQUIRY,
  OPEN_STAGES,
  QuotationFlowError,
  cairoDayStart,
  listTechnicalOfficeEngineers,
  prismaOrThrow,
  requireActor,
} from './quotationFlowService';
import { LATE_MIN_WALL_MS, technicalOfficeCounters } from './quotationLate/lateReader';
import { officeRegionScope } from './technicalOfficeRegion';

export type FollowUpScope = 'engineer' | 'team' | 'office';
/** Most finishing steps read for one page (the office finishes about 120 a day). */
const FINISH_LIMIT = 6000;
const CHUNK = 500;
const TREND_DAYS = 20;
const OLDEST_LISTED = 8;

export function isFollowUpScope(value: unknown): value is FollowUpScope {
  return value === 'engineer' || value === 'team' || value === 'office';
}

const EVENT_SELECT = {
  inquiryId: true,
  inquiryGroupKey: true,
  versionNo: true,
  action: true,
  toStage: true,
  toStatus: true,
  actorUserId: true,
  targetUserId: true,
  createdAt: true,
} as const;

/** Every step of these quotations (whole groups), chunked so each query stays on the group index. */
export async function stepsOfQuotations(refs: Array<{ inquiryId: string; inquiryGroupKey: string | null }>, since?: Date) {
  const prisma = prismaOrThrow();
  const keys = [...new Set(refs.map((r) => r.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const loneIds = [...new Set(refs.filter((r) => !r.inquiryGroupKey).map((r) => r.inquiryId))];
  const out = new Map<string, MetricEvent[]>();
  const add = (rows: Array<{ inquiryGroupKey: string | null } & MetricEvent>) => {
    for (const e of rows) {
      const key = e.inquiryGroupKey ? `g:${e.inquiryGroupKey}` : `i:${e.inquiryId}`;
      const list = out.get(key);
      if (list) list.push(e);
      else out.set(key, [e]);
    }
  };
  const created = since ? { createdAt: { gte: since } } : {};
  for (let i = 0; i < keys.length; i += CHUNK) {
    add(await prisma.quotationFlowEvent.findMany({ where: { inquiryGroupKey: { in: keys.slice(i, i + CHUNK) }, ...created }, select: EVENT_SELECT }));
  }
  for (let i = 0; i < loneIds.length; i += CHUNK) {
    add(await prisma.quotationFlowEvent.findMany({ where: { inquiryId: { in: loneIds.slice(i, i + CHUNK) }, inquiryGroupKey: null, ...created }, select: EVENT_SELECT }));
  }
  return out;
}

async function cableCounts(inquiryIds: string[]) {
  const prisma = prismaOrThrow();
  const ids = [...new Set(inquiryIds)];
  const total = new Map<string, number>();
  let matched = 0;
  let all = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const [groups, withMaterial] = await Promise.all([
      prisma.commercialInquiryLine.groupBy({ by: ['inquiryId'], where: { inquiryId: { in: chunk } }, _count: { _all: true } }),
      prisma.commercialInquiryLine.count({ where: { inquiryId: { in: chunk }, materialNumber: { not: null } } }),
    ]);
    for (const g of groups) {
      total.set(g.inquiryId, g._count._all);
      all += g._count._all;
    }
    matched += withMaterial;
  }
  return { perInquiry: total, matched, all };
}

function startOfYmd(ymd: string): Date {
  return cairoDayStart(ymd) ?? new Date(`${ymd}T00:00:00+02:00`);
}

export interface FollowUpRequest {
  scope?: unknown;
  /** The engineer's id (scope engineer) or the team's region (scope team). */
  id?: unknown;
}

/** The page of a Section Head's own team: its people only, on ordinary quotations (the VIP requests stay with the manager). */
interface OwnTeam {
  key: string;
  memberUserIds: ReadonlySet<string>;
  regions: readonly QuotationMarketRegion[];
}

/** Who may read which page: the manager any engineer, team or the office; a Section Head the own team and its engineers; an engineer only their own. */
async function followUpTarget(request: FollowUpRequest, actor: RequestActor): Promise<{ scope: FollowUpScope; id: string; team: OwnTeam | null }> {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees team follow-up.', 'FORBIDDEN');
  const scope: FollowUpScope = isFollowUpScope(request.scope) ? request.scope : 'office';
  const id = typeof request.id === 'string' ? request.id : '';
  if (!who.roles.technicalOfficeManager && !(scope === 'engineer' && id === who.id)) {
    const team = await sectionHeadTeamOf(actor);
    if (team === undefined) throw new QuotationFlowError('An engineer sees only their own follow-up page.', 'FORBIDDEN');
    if (team === null) throw new QuotationFlowError(SECTION_HEAD_NEEDS_TEAM, 'FORBIDDEN');
    const own: OwnTeam = { key: team.teamIds.join(','), memberUserIds: new Set(team.memberUserIds), regions: team.regions };
    if (scope === 'engineer' && team.memberUserIds.includes(id)) return { scope, id, team: own };
    // Without a region named, the Section Head's own.
    const region = id || team.regions[0] || '';
    if (scope === 'team' && !team.regions.length) throw new QuotationFlowError('Your team has no market region. An administrator has to set it.', 'FORBIDDEN');
    if (scope === 'team' && (team.regions as readonly string[]).includes(region)) return { scope, id: region, team: own };
    throw new QuotationFlowError('A Section Head follows the own team only.', 'FORBIDDEN');
  }
  if (scope === 'team' && !isMarketRegion(id)) throw new QuotationFlowError('Choose Local, Export Europe or Export Africa.', 'VALIDATION_FAILED');
  return { scope, id, team: null };
}

/** A page is built from a month of steps; it is kept this long per scope and id (like the bottleneck view). */
const FOLLOW_UP_CACHE_MS = 45_000;
/** At most this many pages are kept (one per engineer, team and the office is far fewer). */
const FOLLOW_UP_CACHE_MAX = 200;
const followUpCache = new Map<string, { at: number; value: Promise<Awaited<ReturnType<typeof buildFollowUp>>> }>();

export function resetTechnicalOfficeFollowUpCache() {
  followUpCache.clear();
}

/** For tests: how many pages are kept, and a way to age them. */
export const followUpCacheForTests = {
  size: () => followUpCache.size,
  age(ms: number) {
    for (const entry of followUpCache.values()) entry.at -= ms;
  },
};

/** One key per page: the office page has no id, whatever the request sent. */
function followUpCacheKey(scope: FollowUpScope, id: string): string {
  return scope === 'office' ? 'office:' : `${scope}:${id}`;
}

/** Keeps a page, first dropping the expired ones and, past the bound, the oldest. */
function rememberFollowUp(key: string, at: number, value: Promise<Awaited<ReturnType<typeof buildFollowUp>>>) {
  for (const [k, entry] of followUpCache) if (at - entry.at >= FOLLOW_UP_CACHE_MS) followUpCache.delete(k);
  followUpCache.delete(key);
  while (followUpCache.size >= FOLLOW_UP_CACHE_MAX) {
    const oldest = followUpCache.keys().next().value;
    if (oldest === undefined) break;
    followUpCache.delete(oldest);
  }
  followUpCache.set(key, { at, value });
}

/**
 * The follow-up page. The manager reads any engineer, team or the office; an engineer reads only their
 * own page. The access check runs on every call; the page itself is cached for FOLLOW_UP_CACHE_MS per
 * scope and id. A caller passing its own `now` (a test, a report for another time) always gets a fresh build.
 */
export async function getTechnicalOfficeFollowUp(request: FollowUpRequest, actor: RequestActor, now?: Date) {
  const { team, ...target } = await followUpTarget(request, actor);
  const scope = target.scope;
  const id = scope === 'office' ? '' : target.id;
  if (now) return buildFollowUp(scope, id, actor, now, team);
  const region = await officeRegionScope(requireActor(actor));
  const at = Date.now();
  // A page built for a regional reader is not the whole office's: it is kept under their own key.
  const page = region.limited ? `${followUpCacheKey(scope, id)}:in:${region.key}` : followUpCacheKey(scope, id);
  const key = team ? `${page}:of:${team.key}` : page;
  const hit = followUpCache.get(key);
  if (hit && at - hit.at < FOLLOW_UP_CACHE_MS) return hit.value;
  const value = buildFollowUp(scope, id, actor, new Date(at), team);
  rememberFollowUp(key, at, value);
  // A failed build is not kept.
  value.catch(() => {
    if (followUpCache.get(key)?.value === value) followUpCache.delete(key);
  });
  return value;
}

async function buildFollowUp(scope: FollowUpScope, id: string, actor: RequestActor, now: Date, team: OwnTeam | null = null) {

  const engineers = await listTechnicalOfficeEngineers(actor);
  const people =
    scope === 'office' ? engineers : scope === 'team' ? engineers.filter((e) => (team ? team.memberUserIds.has(e.id) : e.marketRegion === id)) : engineers.filter((e) => e.id === id);
  const ofVip = team ? [] : people.map((p) => p.id);
  if (scope === 'engineer' && people.length === 0) throw new QuotationFlowError('That engineer is not in the Technical Office.', 'NOT_FOUND');
  const peopleIds = new Set(people.map((p) => p.id));
  const region: QuotationMarketRegion | null = scope === 'team' ? (id as QuotationMarketRegion) : null;
  const label = scope === 'office' ? 'Whole office' : scope === 'team' ? REGION_LABEL[region as QuotationMarketRegion] : people[0].name;

  const prisma = prismaOrThrow();
  const today = cairoYmd(now);
  const weekStart = startOfYmd(cairoWeekStartYmd(now));
  const monthStart = startOfYmd(cairoMonthStartYmd(now));
  const todayStart = startOfYmd(today);
  const trendDays = lastWorkingDays(now, TREND_DAYS);
  const windowStart = new Date(Math.min(monthStart.getTime(), startOfYmd(trendDays[0]).getTime()));
  const actorFilter = scope === 'office' ? {} : { actorUserId: { in: [...peopleIds] } };

  const office = await officeRegionScope(requireActor(actor));

  // --- Now: work held by these people, the box (of the team's region), and VIP requests.
  const [held, box, allFinishSteps, vipOpen, vipHeld] = await Promise.all([
    prisma.quotationFlow.findMany({
      where: { AND: [office.flow], inquiry: LIVE_INQUIRY, stage: { in: OPEN_STAGES }, holderUserId: scope === 'office' ? { not: null } : { in: [...peopleIds] } },
      select: {
        id: true,
        inquiryId: true,
        inquiryGroupKey: true,
        sentToTechnicalOfficeAt: true,
        holderUserId: true,
        stage: true,
        toStatus: true,
        inquiry: { select: { inquiryNumber: true, commercialMetadata: true, customerName: true } },
      },
    }),
    scope === 'engineer'
      ? Promise.resolve(0)
      : prisma.quotationFlow.count({ where: { AND: [office.flow], stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', inquiry: { ...LIVE_INQUIRY, ...(region ? { marketRegion: region } : {}) } } }),
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: windowStart }, action: { in: [...FINISH_ACTIONS] }, ...actorFilter },
      orderBy: { createdAt: 'desc' },
      take: FINISH_LIMIT + 1,
      select: { inquiryId: true, inquiryGroupKey: true },
    }),
    prisma.technicalOfficeRequest.groupBy({
      by: ['assignedToUserId'],
      where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null, assignedToUserId: { in: ofVip } },
      _count: { _all: true },
    }),
    // The VIP rows these people hold, one per inquiry, as the Assign screen lists them (held by anyone for the office).
    prisma.technicalOfficeRequest.findMany({
      where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null, assignedToUserId: scope === 'office' ? { not: null } : { in: ofVip } },
      select: { id: true, inquiryId: true },
    }),
  ]);
  const limited = allFinishSteps.length > FINISH_LIMIT;
  const finishSteps = await office.keep(allFinishSteps);
  const counters = await technicalOfficeCounters(held, now);
  // R13 step 6L (LR11): on the office page a late quotation nobody has yet (still in the box) counts under Late, once, so
  // this page, the overview card and the Incoming "Late" list give one number. The box card stays the whole box.
  const unheldBox =
    scope === 'office'
      ? await prisma.quotationFlow.findMany({
          where: {
            AND: [office.flow],
            inquiry: LIVE_INQUIRY,
            stage: 'TECHNICAL_OFFICE',
            toStatus: 'IN_BOX',
            holderUserId: null,
            sentToTechnicalOfficeAt: { lte: new Date(now.getTime() - LATE_MIN_WALL_MS) },
          },
          select: { id: true, inquiryId: true, inquiryGroupKey: true, toStatus: true },
        })
      : [];
  const boxCounters = await technicalOfficeCounters(unheldBox, now);
  const lateInBox = unheldBox.filter((r) => boxCounters.get(r.id)?.late).length;

  // --- Finished rounds this month and in the trend window, from the whole history of those quotations.
  const [steps, heldSteps] = await Promise.all([
    stepsOfQuotations(finishSteps.slice(0, FINISH_LIMIT)),
    stepsOfQuotations(held, new Date(weekStart.getTime() - 60 * 24 * HOUR_MS)),
  ]);
  const rounds: FinishedRound[] = [];
  for (const list of steps.values()) {
    for (const r of finishedRounds(list)) {
      if (r.finishedAt < windowStart) continue;
      if (scope !== 'office' && (!r.engineerId || !peopleIds.has(r.engineerId))) continue;
      rounds.push(r);
    }
  }
  const monthRounds = rounds.filter((r) => r.finishedAt >= monthStart);
  const cables = await cableCounts(monthRounds.map((r) => r.inquiryId));
  const cablesOf = (inquiryId: string) => cables.perInquiry.get(inquiryId) ?? 1;

  // Hours held this week, by holds these people put, on the quotations they hold or finished.
  let holdMs = 0;
  const seen = new Set<string>();
  for (const [key, list] of [...heldSteps.entries(), ...steps.entries()]) {
    if (seen.has(key)) continue;
    seen.add(key);
    holdMs += holdMsBetween(list, weekStart, now, scope === 'office' ? null : peopleIds);
  }

  const held2 = held.map((r) => ({ ...r, counter: counters.get(r.id) ?? { days: 0, workingMs: 0, tone: 'NOT_STARTED' as const, late: false, closeToLimit: false } }));
  const nameOf = new Map(engineers.map((e) => [e.id, e.name]));
  const vipOf = (userId: string) => vipOpen.find((g) => g.assignedToUserId === userId)?._count._all ?? 0;

  const now0 = {
    open: held2.length,
    inProgress: held2.filter((r) => r.stage === 'TECHNICAL_OFFICE' && r.toStatus === 'IN_PROGRESS').length,
    onHold: held2.filter((r) => r.stage === 'TECHNICAL_OFFICE' && r.toStatus === 'ON_HOLD').length,
    atProcurement: held2.filter((r) => r.stage === 'PROCUREMENT').length,
    inBox: box,
    late: held2.filter((r) => r.counter.late).length + lateInBox,
    nearLimit: held2.filter((r) => r.counter.closeToLimit).length,
    vipOpen: new Set(vipHeld.map((r) => r.inquiryId ?? `request:${r.id}`)).size,
    oldest: [...held2]
      .sort((a, b) => b.counter.days - a.counter.days)
      .slice(0, OLDEST_LISTED)
      .map((r) => ({
        inquiryId: r.inquiryId,
        number: displayInquiryNumber(r.inquiry),
        customerName: r.inquiry.customerName,
        days: r.counter.days,
        late: r.counter.late,
        statusLabel: r.stage === 'PROCUREMENT' ? 'At Procurement' : TO_STATUS_LABEL[r.toStatus as FlowToStatus] ?? r.toStatus,
        holderName: r.holderUserId ? nameOf.get(r.holderUserId) ?? null : null,
      })),
  };

  const summary = summarizeRounds(monthRounds, cablesOf);
  const perEngineer = people.map((p) => {
    const mine = monthRounds.filter((r) => r.engineerId === p.id);
    const s = summarizeRounds(mine, cablesOf);
    const theirs = held2.filter((r) => r.holderUserId === p.id);
    return {
      id: p.id,
      name: p.name,
      teamName: p.teamName,
      marketRegion: p.marketRegion,
      open: theirs.length + vipOf(p.id),
      late: theirs.filter((r) => r.counter.late).length,
      nearLimit: theirs.filter((r) => r.counter.closeToLimit).length,
      finishedWeek: rounds.filter((r) => r.engineerId === p.id && r.finishedAt >= weekStart).length,
      finishedMonth: s.output.total,
      avgWorkingDays: s.avgWorkingDaysPerQuotation,
      onTimePct: s.onTimePct,
      rightFirstTimePct: s.rightFirstTimePct,
    };
  });
  const balance = loadBalance(perEngineer);

  const teams =
    scope === 'office'
      ? (['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA'] as QuotationMarketRegion[]).map((r) => {
          const ids = new Set(people.filter((p) => p.marketRegion === r).map((p) => p.id));
          const s = summarizeRounds(
            monthRounds.filter((x) => x.engineerId && ids.has(x.engineerId)),
            cablesOf
          );
          const theirs = held2.filter((x) => x.holderUserId && ids.has(x.holderUserId));
          return {
            region: r,
            label: REGION_LABEL[r],
            engineers: ids.size,
            open: theirs.length,
            late: theirs.filter((x) => x.counter.late).length,
            finishedMonth: s.output.total,
            onTimePct: s.onTimePct,
            avgWorkingDays: s.avgWorkingDaysPerQuotation,
            rightFirstTimePct: s.rightFirstTimePct,
          };
        })
      : [];

  return {
    scope,
    id: scope === 'office' ? null : id,
    /** For a Section Head: the regions of the own team, the only team pages they open. */
    ...(team ? { ownRegions: [...team.regions] } : {}),
    label,
    generatedAt: now.toISOString(),
    today,
    weekStart: cairoWeekStartYmd(now),
    monthStart: cairoMonthStartYmd(now),
    limited,
    people: people.map((p) => ({ id: p.id, name: p.name, teamName: p.teamName, marketRegion: p.marketRegion })),
    now: now0,
    output: {
      today: outputCounts(rounds.filter((r) => r.finishedAt >= todayStart)),
      week: outputCounts(rounds.filter((r) => r.finishedAt >= weekStart)),
      month: summary.output,
      trend: dailyTrend(rounds, trendDays),
    },
    time: {
      avgHoursToTake: summary.avgHoursToTake,
      avgWorkingDaysPerQuotation: summary.avgWorkingDaysPerQuotation,
      avgWorkingHoursPerCable: summary.avgWorkingHoursPerCable,
      holdHoursThisWeek: Math.round((holdMs / HOUR_MS) * 10) / 10,
    },
    quality: {
      rightFirstTimePct: summary.rightFirstTimePct,
      releasedMonth: summary.output.released,
      cameBack: summary.cameBack,
      returnedToSales: summary.output.returned,
      rejected: summary.output.rejected,
      versionsPerQuotation: summary.versionsPerQuotation,
    },
    sla: {
      onTimePct: summary.onTimePct,
      latePct: summary.latePct,
      finishedMonth: summary.output.total,
      lateNow: now0.late,
      nearLimitNow: now0.nearLimit,
    },
    reuse: { cables: cables.all, matched: cables.matched, built: cables.all - cables.matched, reusePct: percent(cables.matched, cables.all) },
    load: { averageOpen: balance.averageOpen, rows: balance.rows, next: scope === 'engineer' ? null : balance.next ? { id: balance.next.id, name: balance.next.name, open: balance.next.open } : null },
    teams,
  };
}
