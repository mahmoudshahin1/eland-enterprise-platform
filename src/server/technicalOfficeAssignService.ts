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
import { getPrisma } from './db';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import {
  VIP_AFTER_TO_STATES,
  VIP_TO_STATES,
  assignSourceOf,
  compareAssignRows,
  isAssignView,
  salesListArgsForView,
  salesTimer,
  vipAssignRows,
  vipRowMatchesFilter,
  vipRowMatchesView,
  type AssignListFilter,
  type AssignRow,
  type AssignView,
  type VipRequestRef,
} from '../domain/technicalOfficeAssign';
import { isMarketRegion, isPriority, type QuotationMarketRegion, type QuotationPriority } from '../domain/quotationFlow';
import {
  QuotationFlowError,
  cairoDayStart,
  cairoStartOfToday,
  getTechnicalOfficeManagerDashboard,
  requireActor,
  technicalOfficeListWindow,
  type FlowListFilter,
} from './quotationFlowService';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
/** Deepest row a page may start at; past this, narrow the list with a filter. */
const MAX_OFFSET = 500;
/** Most VIP requests read for the screen (the office holds far fewer at any time). */
const VIP_READ_LIMIT = 1000;
/** Most open Sales rows read to find those near the limit. */
const NEAR_SCAN = 500;

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('The database is not available.', 'DB_UNAVAILABLE');
  return prisma;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function nextYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export interface AssignListRequest extends FlowListFilter {
  /** The selected card. */
  view?: unknown;
  /** SALES, VIP, or empty for both. */
  source?: unknown;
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

/** VIP rows with the office now, and (for the Done today card) those the office sent on today. */
export async function readVipAssignRows(now = new Date()): Promise<AssignRow[]> {
  const prisma = prismaOrThrow();
  const since = cairoStartOfToday(now);
  const [open, doneToday] = await Promise.all([
    prisma.technicalOfficeRequest.findMany({
      where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null },
      select: VIP_SELECT,
      orderBy: { createdAt: 'asc' },
      take: VIP_READ_LIMIT,
    }),
    prisma.technicalOfficeRequest.findMany({
      where: { customCableState: { in: [...VIP_AFTER_TO_STATES] }, updatedAt: { gte: since }, cancelledAt: null },
      select: VIP_SELECT,
      orderBy: { updatedAt: 'desc' },
      take: VIP_READ_LIMIT,
    }),
  ]);
  // A VIP inquiry partly sent on stays one open row; the requests sent on today count as done.
  return [...vipAssignRows(open.map(vipRef), now), ...vipAssignRows(doneToday.map(vipRef), now).map((r) => ({ ...r, key: `${r.key}:done` }))];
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
    timer: salesTimer(r.counters),
    attachmentCount: r.attachmentCount,
    lastActionAt: r.lastActionAt ? new Date(r.lastActionAt).toISOString() : null,
    isUpdate: r.isUpdate,
    flow: { stage: r.stage, toStatus: r.toStatus, holderUserId: r.holderUserId },
  };
}

function vipFilterOf(filter: FlowListFilter): AssignListFilter {
  const from = cairoDayStart(filter.dateFrom);
  const to = cairoDayStart(filter.dateTo) ? cairoDayStart(nextYmd(text(filter.dateTo))) : null;
  return {
    search: text(filter.search),
    customer: text(filter.customer),
    region: isMarketRegion(filter.region) ? filter.region : '',
    priority: isPriority(filter.priority) ? filter.priority : '',
    engineerId: text(filter.engineerId),
    dateFrom: from,
    dateToExclusive: to,
    // Who sent it from Sales, a reference number or files only exist on a Sales quotation.
    salesOnly: Boolean(text(filter.salesUserId) || text(filter.refNo) || filter.hasAttachments === true || filter.hasAttachments === 'true'),
  };
}

/** The Assign screen list: one page of Sales quotations and VIP requests together. */
export async function listTechnicalOfficeAssignQueue(filter: AssignListRequest, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager assigns work.', 'FORBIDDEN');
  const view: AssignView = isAssignView(filter.view) ? filter.view : 'open';
  const source = assignSourceOf(filter.source);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(filter.pageSize) || DEFAULT_PAGE_SIZE));
  const page = Math.max(1, Math.min(Number(filter.page) || 1, Math.floor(MAX_OFFSET / pageSize) + 1));
  const skip = (page - 1) * pageSize;
  const now = new Date();

  const vipFilter = vipFilterOf(filter);
  const vip =
    source === 'SALES'
      ? []
      : (await readVipAssignRows(now)).filter((r) => vipRowMatchesView(r, view) && vipRowMatchesFilter(r, vipFilter));

  let salesTotal = 0;
  let salesRows: AssignRow[] = [];
  let lateScanLimited = false;
  // VIP requests are never on hold or at Procurement, and a Sales-only filter keeps them out.
  if (source !== 'VIP') {
    const args = salesListArgsForView(view);
    const window = await technicalOfficeListWindow(
      { ...filter, scope: args.scope, status: args.status ?? '', lateOnly: args.lateOnly ?? false },
      who,
      0,
      view === 'near_limit' ? NEAR_SCAN : skip + pageSize
    );
    salesRows = window.rows.map(salesAssignRow);
    salesTotal = window.total;
    if (view === 'near_limit') {
      // Near the limit is read from each open row's timer: the open list is small (at most NEAR_SCAN rows read).
      salesRows = salesRows.filter((r) => r.timer.tone === 'NEAR');
      salesTotal = salesRows.length;
    }
    lateScanLimited = Boolean((window as { lateScanLimited?: boolean }).lateScanLimited);
  }
  const merged = [...salesRows, ...vip].sort(compareAssignRows(view));
  return {
    page,
    pageSize,
    total: salesTotal + vip.length,
    view,
    rows: merged.slice(skip, skip + pageSize),
    ...(lateScanLimited ? { lateScanLimited: true } : {}),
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
  const [dashboard, vipRows, vipByEngineer] = await Promise.all([
    getTechnicalOfficeManagerDashboard(actor),
    readVipAssignRows(),
    prisma.technicalOfficeRequest.groupBy({
      by: ['assignedToUserId'],
      where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null, assignedToUserId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const vipOf = new Map(vipByEngineer.map((g) => [g.assignedToUserId, g._count._all]));
  const vipCount = (view: AssignView) => vipRows.filter((r) => vipRowMatchesView(r, view)).length;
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
      open: e.open + (vipOf.get(e.userId) ?? 0),
      late: e.late,
    })),
  };
}
