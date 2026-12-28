/**
 * The Technical Office manager's Assign screen (items 1, 19, 34): Sales quotations sent to the office
 * and VIP custom cable requests (TCRs) in one list and one order, with the cards that filter it.
 *
 * The Sales part is the Technical Office list itself (same filters, same "late" rule). The VIP part is
 * read once (the requests with the office now, a few hundred at most) and grouped per inquiry. A page
 * of the merged list needs at most `skip + take` rows of each part, so the Sales part is read as one
 * window of that size and the two are merged in memory.
 */
import type { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import {
  VIP_AFTER_TO_STATES,
  VIP_TO_STATES,
  assignDueForView,
  isDoneView,
  assignReceivedOf,
  assignSourceOf,
  compareAssignRows,
  isAssignView,
  salesListArgsForReceived,
  salesListArgsForView,
  salesTimer,
  vipAssignRows,
  vipRowMatchesDue,
  vipRowMatchesFilter,
  vipRowMatchesView,
  type AssignListFilter,
  type AssignRow,
  type AssignView,
  type VipRequestRef,
} from '../domain/technicalOfficeAssign';
import { cairoMonthStartYmd, cairoWeekStartYmd, shiftYmd } from '../domain/technicalOfficeMetrics';
import { isMarketRegion, isPriority, type QuotationMarketRegion, type QuotationPriority } from '../domain/quotationFlow';
import {
  QuotationFlowError,
  cairoDayStart,
  cairoStartOfToday,
  getTechnicalOfficeManagerDashboard,
  listTechnicalOfficeEngineers,
  prismaOrThrow,
  requireActor,
  technicalOfficeListWindow,
  type FlowListFilter,
} from './quotationFlowService';
import { officeRegionScope, type OfficeRegionScope } from './technicalOfficeRegion';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
/** Deepest row a page may start at; past this, narrow the list with a filter. */
const MAX_OFFSET = 500;
/** Most VIP requests read for the screen (the office holds far fewer at any time). */
const VIP_READ_LIMIT = 1000;
/** The VIP workflow step that sends a request from the office to Costing (customCableWorkflow 'approve'). */
const VIP_SENT_ON_ACTION = 'approve';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export interface AssignListRequest extends FlowListFilter {
  /** The selected card. */
  view?: unknown;
  /** SALES, VIP, or empty for both. */
  source?: unknown;
  /** Held by someone ('any') or by an engineer of one team ('team:<REGION>'), as a follow-up page counts. */
  holder?: unknown;
  /** The Incoming page's Due filter on top of the view: near_limit or late (ignored on finished views). */
  due?: unknown;
  /** The Dashboard's "Received today" rings: today or today_open (Sales only; view and Due do not apply). */
  received?: unknown;
}

/** Where a finished view starts: today, the Sunday of this week, or the 1st of this month (Cairo days). */
export function doneSinceOf(view: AssignView, now: Date): Date {
  const ymd = view === 'released_week' ? cairoWeekStartYmd(now) : view === 'released_month' ? cairoMonthStartYmd(now) : null;
  return (ymd && cairoDayStart(ymd)) || cairoStartOfToday(now);
}

/** The engineers a `holder` filter means: 'any', the ids of one team's engineers, or no filter. */
async function holderIdsOf(holder: unknown, actor: RequestActor): Promise<string[] | 'any' | undefined> {
  if (holder === 'any') return 'any';
  const region = typeof holder === 'string' && holder.startsWith('team:') ? holder.slice(5) : '';
  if (!isMarketRegion(region)) return undefined;
  return (await listTechnicalOfficeEngineers(actor)).filter((e) => e.marketRegion === region).map((e) => e.id);
}

const VIP_SELECT = {
  id: true,
  requestNumber: true,
  customCableState: true,
  inquiryId: true,
  customer: true,
  requesterName: true,
  freeTextSpecification: true,
  reason: true,
  createdAt: true,
  updatedAt: true,
  assignedToUserId: true,
  assignedTo: { select: { fullName: true, email: true } },
  customerRef: { select: { name: true } },
  inquiry: { select: { inquiryNumber: true, commercialMetadata: true, versionNo: true, projectName: true, marketRegion: true, priority: true, customerName: true } },
  inquiryLine: { select: { cableDescription: true } },
} satisfies Prisma.TechnicalOfficeRequestSelect;

type VipRecord = Prisma.TechnicalOfficeRequestGetPayload<{ select: typeof VIP_SELECT }>;

function vipRef(r: VipRecord): VipRequestRef {
  return {
    id: r.id,
    requestNumber: r.requestNumber,
    state: r.customCableState || '',
    inquiryId: r.inquiryId,
    inquiryNumber: r.inquiry ? displayInquiryNumber(r.inquiry) : null,
    versionNo: r.inquiry?.versionNo ?? null,
    customerName: r.customerRef?.name || r.inquiry?.customerName || r.customer || 'Customer',
    projectName: r.inquiry?.projectName ?? null,
    marketRegion: (r.inquiry?.marketRegion as QuotationMarketRegion | null) ?? null,
    priority: (r.inquiry?.priority as QuotationPriority | null) ?? null,
    description: r.inquiryLine?.cableDescription || r.freeTextSpecification || r.reason || null,
    sentByName: r.requesterName,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    assignedToUserId: r.assignedToUserId,
    assignedToName: r.assignedTo?.fullName || r.assignedTo?.email || null,
  };
}

/** VIP rows with the office now. */
async function readVipOpenRows(now: Date): Promise<AssignRow[]> {
  const open = await prismaOrThrow().technicalOfficeRequest.findMany({
    where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null },
    select: VIP_SELECT,
    orderBy: { createdAt: 'asc' },
    take: VIP_READ_LIMIT,
  });
  return vipAssignRows(open.map(vipRef), now);
}

/**
 * VIP rows with the office now, and (for the Done today card) those the office sent on to Costing
 * today: the time is the office's approve step in the request's history, not the request's last change
 * (Costing working on it later the same day must not count it again or move it). `since` moves the
 * start of "sent on" (Released this week or this month).
 */
export async function readVipAssignRows(now = new Date(), since = cairoStartOfToday(now)): Promise<AssignRow[]> {
  return (await readVipAssignRowsLimited(now, since)).rows;
}

/** readVipAssignRows, saying whether the finished rows were cut at the read limit. */
async function readVipAssignRowsLimited(now: Date, since: Date): Promise<{ rows: AssignRow[]; limited: boolean }> {
  const [open, done] = await Promise.all([readVipOpenRows(now), readVipDoneRows(now, since)]);
  return { rows: [...open, ...done.rows], limited: done.limited };
}

const vipSentOnSince = (since: Date) => ({ createdAt: { gte: since }, metadata: { path: ['action'], equals: VIP_SENT_ON_ACTION } }) satisfies Prisma.TechnicalOfficeRequestEventWhereInput;

/** Ids per database call when a list of ids goes into one query. */
const ID_CHUNK = 5000;

/**
 * How many VIP rows the office sent on to Costing since `since` and are still past the office, exactly:
 * the requests are read grouped (one row a request, no read limit), then counted per inquiry, as the
 * list groups them (vipAssignRows: one row an inquiry, a request with no inquiry a row of its own).
 */
export async function countVipDoneRows(since: Date): Promise<number> {
  const prisma = prismaOrThrow();
  const sentOn = await prisma.technicalOfficeRequestEvent.groupBy({ by: ['requestId'], where: vipSentOnSince(since) });
  const ids = sentOn.map((g) => g.requestId);
  const keys = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const rows = await prisma.technicalOfficeRequest.findMany({
      where: { id: { in: ids.slice(i, i + ID_CHUNK) }, customCableState: { in: [...VIP_AFTER_TO_STATES] }, cancelledAt: null },
      select: { id: true, inquiryId: true },
    });
    for (const r of rows) keys.add(r.inquiryId || r.id);
  }
  return keys.size;
}

/** VIP rows the office sent on to Costing since `since`, still past the office (the newest VIP_READ_LIMIT steps). */
async function readVipDoneRows(now: Date, since: Date): Promise<{ rows: AssignRow[]; limited: boolean }> {
  const prisma = prismaOrThrow();
  const read = await prisma.technicalOfficeRequestEvent.findMany({
    where: vipSentOnSince(since),
    orderBy: { createdAt: 'desc' },
    take: VIP_READ_LIMIT + 1,
    select: { requestId: true, createdAt: true },
  });
  const limited = read.length > VIP_READ_LIMIT;
  const sentOnSteps = read.slice(0, VIP_READ_LIMIT);
  const sentOnAt = new Map<string, Date>();
  for (const e of sentOnSteps) if (!sentOnAt.has(e.requestId)) sentOnAt.set(e.requestId, e.createdAt);
  const doneToday = sentOnAt.size
    ? await prisma.technicalOfficeRequest.findMany({
        // Still past the office (a request sent back to the office is open again, in the first read).
        where: { id: { in: [...sentOnAt.keys()] }, customCableState: { in: [...VIP_AFTER_TO_STATES] }, cancelledAt: null },
        select: VIP_SELECT,
      })
    : [];
  const done = doneToday.map((r) => ({ ...vipRef(r), updatedAt: sentOnAt.get(r.id) ?? r.updatedAt }));
  // A VIP inquiry partly sent on stays one open row; the requests sent on in the period count as done.
  return { rows: vipAssignRows(done, now).map((r) => ({ ...r, key: `${r.key}:done`, sortKey: `${r.sortKey}:done` })), limited };
}

type DecoratedSalesRow = Awaited<ReturnType<typeof technicalOfficeListWindow>>['rows'][number];

function salesAssignRow(r: DecoratedSalesRow): AssignRow {
  const toStatus = r.toStatus;
  const status: AssignRow['status'] =
    toStatus === 'IN_BOX'
      ? 'unassigned'
      : toStatus === 'ON_HOLD'
        ? 'on_hold'
        : toStatus === 'AT_PROCUREMENT'
          ? 'at_procurement'
          : toStatus === 'IN_PROGRESS'
            ? 'in_progress'
            : 'done';
  const sent = r.sentToTechnicalOfficeAt ?? r.stageEnteredAt;
  return {
    kind: 'SALES',
    key: `S:${r.inquiryId}`,
    number: r.inquiryNumber,
    versionNo: r.versionNo,
    requestNumbers: [],
    requestIds: [],
    assignableRequestIds: [],
    vipGroupKey: null,
    inquiryId: r.inquiryId,
    customerName: r.customerName,
    projectName: r.projectName,
    cableCount: r.lineCount,
    cables: [],
    sentByName: r.salesUserName,
    sentAt: sent ? new Date(sent).toISOString() : null,
    marketRegion: r.marketRegion,
    priority: r.priority,
    status,
    statusLabel: r.toStatusLabel,
    assigneeId: r.holderUserId,
    assigneeName: r.engineerName,
    assigneeIds: r.holderUserId ? [r.holderUserId] : [],
    timer: salesTimer(r.counters, r.toStatus, { late: r.late, nearLimit: r.nearLimit, workingDays: r.timeInStage.workingDays }),
    late: r.late,
    lateDepartment: r.lateDepartment,
    attachmentCount: r.attachmentCount,
    lastActionAt: r.lastActionAt ? new Date(r.lastActionAt).toISOString() : null,
    // The Technical Office list's database order: stage entry time, then the path row id.
    sortAt: new Date(r.stageEnteredAt).toISOString(),
    sortKey: r.flowId,
    isUpdate: r.isUpdate,
    flow: { stage: r.stage, toStatus: r.toStatus, holderUserId: r.holderUserId },
  };
}

function vipFilterOf(filter: FlowListFilter): AssignListFilter {
  const from = cairoDayStart(filter.dateFrom);
  const to = cairoDayStart(filter.dateTo) ? cairoDayStart(shiftYmd(text(filter.dateTo), 1)) : null;
  return {
    search: text(filter.search),
    customer: text(filter.customer),
    region: isMarketRegion(filter.region) ? filter.region : '',
    priority: isPriority(filter.priority) ? filter.priority : '',
    engineerId: text(filter.engineerId),
    dateFrom: from,
    dateToExclusive: to,
    sentBefore: cairoDayStart(filter.sentBefore),
    // Who sent it from Sales, a reference number or files only exist on a Sales quotation.
    salesOnly: Boolean(text(filter.salesUserId) || text(filter.refNo) || filter.hasAttachments === true || filter.hasAttachments === 'true'),
  };
}

/** Versions released since `since` (each version once), as the done_since list picks them. */
async function releasedVersionsSince(since: Date, region: OfficeRegionScope): Promise<number> {
  const rows = await prismaOrThrow().quotationFlowEvent.findMany({ where: { createdAt: { gte: since }, action: 'release' }, distinct: ['inquiryId'], select: { inquiryId: true } });
  return (await region.keep(rows)).length;
}

/** The Assign screen list: one page of Sales quotations and VIP requests together. */
export async function listTechnicalOfficeAssignQueue(filter: AssignListRequest, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager assigns work.', 'FORBIDDEN');
  const view: AssignView = isAssignView(filter.view) ? filter.view : 'open';
  const source = assignSourceOf(filter.source);
  // Finished views ignore Due (finished work has no due time left), for Sales and VIP rows alike.
  const due = assignDueForView(view, filter.due);
  const received = assignReceivedOf(filter.received);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(filter.pageSize) || DEFAULT_PAGE_SIZE));
  // The deepest page served; the answer says so (maxPage), and the screen asks to narrow the filter past it.
  const maxPage = Math.floor(MAX_OFFSET / pageSize) + 1;
  const page = Math.max(1, Math.min(Number(filter.page) || 1, maxPage));
  const skip = (page - 1) * pageSize;
  const now = new Date();

  const holderIds = await holderIdsOf(filter.holder, actor);
  const vipFilter = { ...vipFilterOf(filter), holderIds };
  // "Received today" counts Sales sends only, so it lists no VIP request.
  const vipRead = source === 'SALES' || received ? null : await readVipAssignRowsLimited(now, doneSinceOf(view, now));
  const vip = (vipRead?.rows ?? []).filter((r) => vipRowMatchesView(r, view) && vipRowMatchesDue(r, due) && vipRowMatchesFilter(r, vipFilter));

  let salesTotal = 0;
  let salesRows: AssignRow[] = [];
  let lateScanLimited = false;
  // VIP requests are never on hold or at Procurement, and a Sales-only filter keeps them out.
  if (source !== 'VIP') {
    const args: { scope: string; status?: string; lateOnly?: boolean; nearOnly?: boolean } = received ? salesListArgsForReceived(received) : salesListArgsForView(view, due);
    // `state` is a dashboard card's list (R13-15): the Assign screen keeps its own.
    const window = await technicalOfficeListWindow(
      { ...filter, scope: args.scope, status: args.status ?? '', lateOnly: args.lateOnly ?? false, nearOnly: args.nearOnly ?? false, holderIds, doneSince: doneSinceOf(view, now), state: undefined, period: undefined },
      who,
      0,
      skip + pageSize
    );
    salesRows = window.rows.map(salesAssignRow);
    salesTotal = window.total;
    lateScanLimited = Boolean((window as { lateScanLimited?: boolean }).lateScanLimited);
  }
  const merged = [...salesRows, ...vip].sort(compareAssignRows(view));
  return {
    page,
    pageSize,
    total: salesTotal + vip.length,
    maxPage,
    view,
    rows: merged.slice(skip, skip + pageSize),
    ...(lateScanLimited ? { lateScanLimited: true } : {}),
    // The finished VIP requests of the period were more than one read holds: the oldest are left out of the list.
    ...(vipRead?.limited && isDoneView(view) ? { vipLimited: true } : {}),
  };
}

/**
 * The cards over the Assign list: each card's count, split into Sales quotations and VIP requests.
 * Sales numbers come from the manager dashboard (one cached build); VIP numbers from one read.
 */
export async function getTechnicalOfficeAssignSummary(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager assigns work.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const now = new Date();
  const weekStart = doneSinceOf('released_week', now);
  const monthStart = doneSinceOf('released_month', now);
  const region = await officeRegionScope(who);
  const [dashboard, vipOpen, vipToday, vipWeek, vipMonth, releasedWeek, releasedMonth, vipByEngineer] = await Promise.all([
    getTechnicalOfficeManagerDashboard(actor),
    readVipOpenRows(now),
    countVipDoneRows(cairoStartOfToday(now)),
    countVipDoneRows(weekStart),
    countVipDoneRows(monthStart),
    releasedVersionsSince(weekStart, region),
    releasedVersionsSince(monthStart, region),
    prisma.technicalOfficeRequest.groupBy({
      by: ['assignedToUserId'],
      where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null, assignedToUserId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const vipOf = new Map(vipByEngineer.map((g) => [g.assignedToUserId, g._count._all]));
  // Finished views count the VIP rows sent on in their period exactly (a grouped count, no read limit); the others the open rows.
  const vipDone: Partial<Record<AssignView, number>> = { done_today: vipToday, released_week: vipWeek, released_month: vipMonth };
  const vipCount = (view: AssignView) => vipDone[view] ?? vipOpen.filter((r) => vipRowMatchesView(r, view)).length;
  const s = dashboard.status;
  const sales: Record<AssignView, number> = {
    open: dashboard.openTotal,
    unassigned: s.inBox,
    in_progress: s.inProgress,
    on_hold: s.onHold,
    at_procurement: s.atProcurement,
    near_limit: s.nearLimit,
    late: s.late,
    done_today: dashboard.finishedToday,
    released_week: releasedWeek,
    released_month: releasedMonth,
  };
  const views = Object.keys(sales) as AssignView[];
  const cards = Object.fromEntries(views.map((v) => [v, { sales: sales[v], vip: vipCount(v), total: sales[v] + vipCount(v) }])) as Record<
    AssignView,
    { sales: number; vip: number; total: number }
  >;
  return {
    generatedAt: new Date().toISOString(),
    cards,
    /** Who can take more work now: each engineer's open load (Sales quotations + VIP requests). */
    engineers: dashboard.engineers.map((e) => ({
      id: e.userId,
      name: e.name,
      teamName: e.teamName,
      marketRegion: e.marketRegion,
      isManager: e.isManager,
      open: e.open + (vipOf.get(e.userId) ?? 0),
      late: e.late,
    })),
  };
}
