/**
 * Where a click on a dashboard card, chart part or attention item goes (item 31): every number opens
 * the list it counts, already filtered. Pure functions, one place for every dashboard's links.
 *
 * Contracts with the list pages:
 * - Technical Office manager's Incoming page: /internal/technical-office?tab=incoming&view=<AssignView>&due=<near_limit|late>&source=<SALES|VIP>&engineer=<id>&region=<REGION>&priority=<URGENT|NORMAL>&holder=<any|team:REGION>&sentBefore=<YYYY-MM-DD>&received=<today|today_open>
 * - Technical Office manager's Dashboard: /internal/technical-office?tab=manager-dashboard[&follow=office|team:<REGION>|engineer:<id>]
 * - Technical Office engineer box: /internal/technical-office?tab=quotations&card=<EngineerCard>
 * - Old manager links (the Assign tab, the Live dashboard and its follow-up pages) redirect: managerLegacyLink.
 * - Sales list: /internal/quotations?tab=technical_path&whereNow=<groups|OPEN>&region=<REGION|NONE>&scope=<mine|all>&customer=&dateFrom=&sentFrom=
 *   The list writes its own filters there too (B1): &status=&dateTo=&owner=<userId>&type=<transaction type>&attachments=1&q=<search>&pageSize=<50|100>&page=<n>
 * - Costing box: /internal/costing?tab=quotation_box&scope=<released|questions>&inquiry=<id>
 * - Procurement and Planning boxes: /internal/procurement?inquiry=<id>, /internal/planning?inquiry=<id>
 */
import type { AssignDue, AssignReceived, AssignView, AttentionTarget, FollowUpScope, SalesWhereNow } from '../../services/technicalOfficeDashboardApiService';
import type { EngineerCard, LiveCardKey } from '../quotation-flow/ToFlowModel';
import type { EngineerAttentionTarget } from './attentionModels';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { isInternalTabAllowed } from '../../domain/internalNavPolicy';
import { flowActorRoles } from '../../domain/quotationFlow';
import type { ModulePermissions } from '../../types';
import { parseSalesWhereNow, salesWhereNowParam } from '../../domain/salesDashboard';
import { cairoYmd } from '../../domain/technicalOfficeMetrics';
import { isSalesListPageSize, isTransactionType } from '../../domain/salesQuotationListFilters';
import { OFFICE_FINISHED_LISTS, dashboardStateOf, type DashboardState, type OfficeListKey, type StatePeriod } from '../../domain/dashboardStates';

const TO = '/internal/technical-office';

function withParams(path: string, params: Record<string, string | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

export interface IncomingLinkOptions {
  source?: 'SALES' | 'VIP' | null;
  /** Late, or close to the limit, on top of the view. */
  due?: AssignDue | null;
  /** Held (or, on the finished views, finished) by this engineer. */
  engineer?: string | null;
  /** The quotation's region (the box of a team). */
  region?: string | null;
  priority?: 'URGENT' | 'NORMAL' | null;
  /** Held by anyone ('any') or by one team's engineers ('team:<REGION>'). */
  holder?: string | null;
  /** Sent to the office before this day (YYYY-MM-DD): "in the box since yesterday". */
  sentBefore?: string | null;
  /** The Dashboard's "Received today" rings: every Sales version sent today, or those still open. */
  received?: AssignReceived | null;
}

/**
 * The manager's Incoming page, filtered. The views "late" and "near_limit" are written as all open
 * work with the Due filter, as the page shows them.
 */
export function incomingLink(view: AssignView, opts: IncomingLinkOptions = {}): string {
  const dueView = view === 'late' || view === 'near_limit' ? view : null;
  return withParams(TO, {
    tab: 'incoming',
    view: dueView ? 'open' : view,
    due: opts.due ?? dueView,
    source: opts.source ?? null,
    engineer: opts.engineer ?? null,
    region: opts.region ?? null,
    priority: opts.priority ?? null,
    holder: opts.holder ?? null,
    sentBefore: opts.sentBefore ?? null,
    received: opts.received ?? null,
  });
}

/** The Incoming list behind a "Received today" figure: one region's or all (Sales; done and not done, or not done yet). */
export function receivedTodayLink(region: string | null, openOnly = false): string {
  return incomingLink('open', { source: 'SALES', region, received: openOnly ? 'today_open' : 'today' });
}

/** The Technical Office list a figure of the new dashboards counted (R13-15): Tracking, filtered by its state. */
export function officeListLink(list: OfficeListKey, period?: StatePeriod | null): string {
  return withParams(TO, { tab: 'quotations', view: 'tracking', state: list, period: OFFICE_FINISHED_LISTS.includes(list) ? period ?? null : null });
}

/** The manager's Dashboard page. */
export const MANAGER_DASHBOARD_LINK = `${TO}?tab=manager-dashboard`;

/** The manager's Incoming page, unfiltered (all open work). */
export const MANAGER_INCOMING_LINK = `${TO}?tab=incoming`;

/** A YYYY-MM-DD day from a link, or null. */
export function parseYmd(value: string | null): string | null {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** The engineer box on a card; `status` and `engineer` preset its filter (the follow-up page's own links). */
export function engineerBoxLink(card: EngineerCard, opts: { status?: string | null; engineer?: string | null; due?: 'late' | 'near' | null } = {}): string {
  return withParams(TO, { tab: 'quotations', card, status: opts.status ?? null, engineer: opts.engineer ?? null, due: opts.due ?? null });
}

/** The one approval queue of new cables and changed designs. */
export const CABLE_QUEUE_LINK = `${TO}?tab=cable-import`;

/** The Incoming page's `holder` parameter: 'any', or 'team:<REGION>'. */
export function parseHolder(value: string | null): string | null {
  if (value === 'any') return value;
  return value && /^team:(LOCAL|EXPORT_EUROPE|EXPORT_AFRICA)$/.test(value) ? value : null;
}

/** `?follow=` back into a scope and id; anything else is no follow-up page. */
export function parseFollow(value: string | null): { scope: FollowUpScope; id: string | null } | null {
  if (!value) return null;
  if (value === 'office') return { scope: 'office', id: null };
  const [scope, id] = value.split(':');
  if ((scope === 'team' || scope === 'engineer') && id) return { scope, id };
  return null;
}

/** Where an old Live dashboard card's list is on the Incoming page; null where it has none (with Sales now: liveCardLink). */
const LIVE_CARD_INCOMING: Record<LiveCardKey, { view: AssignView; due?: AssignDue; priority?: 'URGENT' } | null> = {
  inBox: { view: 'unassigned' },
  inProgress: { view: 'in_progress' },
  onHold: { view: 'on_hold' },
  atProcurement: { view: 'at_procurement' },
  late: { view: 'open', due: 'late' },
  nearLimit: { view: 'open', due: 'near_limit' },
  urgent: { view: 'open', priority: 'URGENT' },
  doneToday: { view: 'done_today' },
  releasedToday: { view: 'done_today' },
  rejectedToday: { view: 'done_today' },
  open: { view: 'open' },
  returnedToSales: null,
};

/**
 * The Sales list of the quotations returned to Sales (waiting for Sales to change them), the whole
 * team's, as the company overview links it.
 */
export const RETURNED_TO_SALES_LINK = salesListLink({ whereNow: 'RETURNED', team: true });

/**
 * The list an old Live dashboard card counted: its Incoming list, or for "Returned to Sales" the Sales
 * list (when the reader may open it; else null).
 */
export function liveCardLink(card: LiveCardKey, canOpenSales: boolean): string | null {
  if (card === 'returnedToSales') return canOpenSales ? RETURNED_TO_SALES_LINK : null;
  const to = LIVE_CARD_INCOMING[card];
  return to ? incomingLink(to.view, { due: to.due ?? null, priority: to.priority ?? null }) : null;
}

/**
 * An attention item of the manager's Dashboard: the list it counts. "Waiting on Sales" opens the Sales
 * list of returned quotations when the reader may open the Sales list (an administrator), else no link.
 */
export function attentionLink(target: AttentionTarget, canOpenSales = false): string | null {
  if (target.screen === 'cables') return CABLE_QUEUE_LINK;
  if (target.screen === 'live') return liveCardLink(target.card, canOpenSales);
  return incomingLink(target.view, { source: target.source ?? null, sentBefore: target.sentBefore ?? null });
}

/** The manager Dashboard's follow-up page: `follow=office`, `team:<REGION>` or `engineer:<id>`. */
export function managerFollowLink(scope: FollowUpScope, id: string | null = null): string {
  const follow = scope === 'office' || !id ? 'office' : `${scope}:${id}`;
  return withParams(TO, { tab: 'manager-dashboard', follow });
}

// classification, status and owningDepartment are the Shared Box and Tracking filters (R13-3), kept for the manager's links.
const LEGACY_KEPT = ['state', 'period', 'view', 'source', 'engineer', 'region', 'holder', 'sentBefore', 'due', 'priority', 'classification', 'status', 'owningDepartment'];

/**
 * Old links of the manager's retired screens, opened by the manager: the Assign tab
 * (`?tab=quotations&…`) opens Incoming with the same filters; the Live dashboard (`?tab=quotations-live`)
 * opens the Dashboard, its cards (`&card=`) the list they counted, and its follow-up pages
 * (`&follow=`) the same follow-up page on the Dashboard. `canOpenSales`: the reader may open the
 * Sales list ("Returned to Sales"). Null: not an old link.
 */
export function managerLegacyLink(search: string, canOpenSales = false): string | null {
  const p = new URLSearchParams(search);
  const tab = p.get('tab');
  if (tab === 'quotations') {
    const kept: Record<string, string | null> = { tab: 'incoming' };
    for (const k of LEGACY_KEPT) kept[k] = p.get(k);
    const view = kept.view;
    if (view === 'late' || view === 'near_limit') {
      kept.view = 'open';
      kept.due = kept.due || view;
    }
    return withParams(TO, kept);
  }
  if (tab !== 'quotations-live') return null;
  const follow = parseFollow(p.get('follow'));
  if (follow) return managerFollowLink(follow.scope, follow.id);
  const card = p.get('card') as LiveCardKey | null;
  const link = card && card in LIVE_CARD_INCOMING ? liveCardLink(card, canOpenSales) : null;
  return link ?? MANAGER_DASHBOARD_LINK;
}

export type FollowNowCard = 'open' | 'inProgress' | 'onHold' | 'atProcurement' | 'inBox' | 'late' | 'nearLimit' | 'vipOpen' | 'doneToday';

/**
 * A card of a follow-up page, opening the list of exactly what it counts. The page counts the Sales
 * quotations its people hold (and, on the VIP card, the VIP rows they hold), so the list is filtered
 * by holder: the engineer, the team's engineers, or anyone for the office. The box of a team is the
 * box of quotations in the team's region. The engineer reading their own page goes to their box.
 */
export function followNowLink(card: FollowNowCard, scope: FollowUpScope, id: string | null, ownPage: boolean, me?: string | null, ownTeam = false): string {
  // A Section Head's list of the own team, in the engineer box (the Incoming page is the manager's).
  if (ownTeam && !ownPage) {
    const status: Partial<Record<FollowNowCard, string>> = { inProgress: 'IN_PROGRESS', onHold: 'ON_HOLD', atProcurement: 'AT_PROCUREMENT', inBox: 'IN_BOX' };
    return engineerBoxLink('team', { status: status[card] ?? null, engineer: scope === 'engineer' ? id : null, due: card === 'late' ? 'late' : card === 'nearLimit' ? 'near' : null });
  }
  if (card === 'vipOpen' && ownPage) return VIP_CABLES_PATH;
  if (ownPage) {
    switch (card) {
      case 'onHold':
        return engineerBoxLink('myWork', { status: 'ON_HOLD' });
      case 'atProcurement':
        return engineerBoxLink('myWork', { status: 'AT_PROCUREMENT' });
      case 'late':
        return engineerBoxLink('late', { engineer: me ?? id });
      case 'nearLimit':
        return engineerBoxLink('nearLimit');
      case 'inBox':
        return engineerBoxLink('inBox');
      case 'doneToday':
        return engineerBoxLink('doneToday');
      default:
        return engineerBoxLink('myWork');
    }
  }
  const views: Record<FollowNowCard, AssignView> = {
    open: 'open',
    inProgress: 'in_progress',
    onHold: 'on_hold',
    atProcurement: 'at_procurement',
    inBox: 'unassigned',
    late: 'late',
    nearLimit: 'near_limit',
    vipOpen: 'open',
    doneToday: 'done_today',
  };
  const source = card === 'vipOpen' ? 'VIP' : 'SALES';
  if (card === 'inBox') return incomingLink('unassigned', { source, region: scope === 'team' ? id : null });
  return incomingLink(views[card], {
    source,
    engineer: scope === 'engineer' ? id : null,
    // The office's Late card also counts late quotations nobody has taken yet, so its list is not limited to held ones.
    holder: scope === 'team' && id ? `team:${id}` : scope === 'office' && card !== 'late' ? 'any' : null,
  });
}

export interface SalesListLinkOptions {
  /** One "where now" group, several, or 'OPEN' (every group not yet priced). */
  whereNow?: SalesWhereNow | readonly SalesWhereNow[] | 'OPEN' | null;
  region?: string | null;
  /** The whole team's quotations (a Sales manager, or anyone reading the company overview). */
  team?: boolean;
  /** The exact customer name. */
  customer?: string | null;
  /** Versions made on or after this day (YYYY-MM-DD). */
  dateFrom?: string | null;
  /** Last sent to the Technical Office on or after this day (YYYY-MM-DD). */
  sentFrom?: string | null;
  /** The quotations whose pricing waits for the reader's approval (the Sales manager's "Waiting for my approval"). */
  approval?: boolean;
  /** A state card of the dashboard: Finished, Pending or Late (the server's withSalesState). */
  state?: DashboardState | null;
}

/** The Sales list, filtered with the same rule the dashboard counted with (the server's salesListWhere). */
export function salesListLink(opts: SalesListLinkOptions = {}): string {
  const w = opts.whereNow;
  const whereNow = !w ? null : w === 'OPEN' ? 'OPEN' : salesWhereNowParam(typeof w === 'string' ? [w as SalesWhereNow] : w);
  return withParams('/internal/quotations', {
    tab: 'technical_path',
    whereNow,
    region: opts.region || null,
    scope: opts.team ? 'all' : null,
    customer: opts.customer || null,
    dateFrom: opts.dateFrom || null,
    sentFrom: opts.sentFrom || null,
    approval: opts.approval ? '1' : null,
    state: opts.state ?? null,
  });
}

export interface SalesLinkFilters {
  status?: string;
  /** The "where now" parameter, normalised (one group, groups joined by commas, or OPEN). */
  whereNow?: string;
  region?: string;
  scope?: 'mine' | 'all';
  customer?: string;
  dateFrom?: string;
  sentFrom?: string;
  /** B1: the list's own filters, kept in its address (q is the search box). */
  dateTo?: string;
  owner?: string;
  transactionType?: string;
  hasAttachments?: boolean;
  /** Only the quotations whose pricing waits for the reader's approval. */
  approval?: boolean;
  /** A state card of the dashboard. */
  state?: DashboardState;
  search?: string;
  pageSize?: number;
  page?: number;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** The filters a Sales list link carries (read once when the Sales list opens). */
export function salesFiltersFromSearch(search: string): SalesLinkFilters {
  const p = new URLSearchParams(search);
  const out: SalesLinkFilters = {};
  const status = p.get('status');
  if (status && ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION', 'CLOSED'].includes(status)) out.status = status;
  const groups = parseSalesWhereNow(p.get('whereNow'));
  if (groups) out.whereNow = salesWhereNowParam(groups);
  const region = p.get('region');
  if (region && ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA', 'NONE'].includes(region)) out.region = region;
  const scope = p.get('scope');
  if (scope === 'all' || scope === 'mine') out.scope = scope;
  const customer = p.get('customer')?.trim();
  if (customer) out.customer = customer;
  for (const key of ['dateFrom', 'sentFrom', 'dateTo'] as const) {
    const v = p.get(key);
    if (v && YMD.test(v)) out[key] = v;
  }
  const owner = p.get('owner')?.trim();
  if (owner) out.owner = owner;
  const type = p.get('type');
  if (isTransactionType(type)) out.transactionType = type;
  if (p.get('attachments') === '1') out.hasAttachments = true;
  if (p.get('approval') === '1') out.approval = true;
  const state = dashboardStateOf(p.get('state'));
  if (state) out.state = state;
  const q = p.get('q')?.trim();
  if (q) out.search = q;
  const pageSize = Number(p.get('pageSize'));
  if (isSalesListPageSize(pageSize)) out.pageSize = pageSize;
  const page = Number(p.get('page'));
  if (Number.isInteger(page) && page > 1) out.page = page;
  return out;
}

/** What the reader of the company overview may open (each flag: the page is in their menu). */
export interface OverviewLinkAccess {
  technicalOffice: boolean;
  /** The Technical Office manager (or an admin): his lists are on the Incoming page, not the engineer box. */
  technicalOfficeManager?: boolean;
  sales: boolean;
  costing: boolean;
  procurement: boolean;
  planning?: boolean;
  orders: boolean;
  masterData: boolean;
}

/**
 * What a reader may open from the overview: a page in their role's menu that their permissions open
 * (the same rules as the sidebar), so no card links to a page that would send them back home.
 */
export function overviewLinkAccess(roles: readonly string[], has: (key: keyof ModulePermissions) => boolean): OverviewLinkAccess {
  const flow = flowActorRoles({ roles });
  const tab = (t: Parameters<typeof isInternalTabAllowed>[0]) => isInternalTabAllowed(t, roles);
  return {
    technicalOffice: tab('technical_office') && has('technicalOffice'),
    technicalOfficeManager: flow.technicalOfficeManager,
    sales: tab('sales_quotations') && has('salesQuotations'),
    costing: tab('costing_pricing') && has('costingPricing'),
    procurement: tab('procurement_box') && flow.procurement,
    planning: tab('planning_box') && flow.planning,
    orders: tab('order_release') && (has('salesQuotations') || has('financeCollections') || has('ordersProduction')),
    masterData: tab('master_data') && has('masterData'),
  };
}

/**
 * The Technical Office list behind an overview card. The overview counts the whole office's Sales
 * quotations, so only the manager's Incoming page (Sales source) lists the same rows; an engineer's own
 * lists are narrower, so for an engineer only the shared box has a link.
 */
function technicalOfficeCardLink(card: string, manager: boolean): string | null {
  if (!manager) return card === 'inBox' ? engineerBoxLink('inBox') : null;
  switch (card) {
    case 'inBox':
      return incomingLink('unassigned', { source: 'SALES' });
    case 'inProgress':
      return incomingLink('in_progress', { source: 'SALES' });
    case 'late':
      return incomingLink('late', { source: 'SALES' });
    case 'vip':
      return incomingLink('open', { source: 'VIP' });
    case 'vipUnassigned':
      return incomingLink('unassigned', { source: 'VIP' });
    case 'finishedToday':
      return incomingLink('done_today', { source: 'SALES' });
    default:
      return null;
  }
}

/** The overview's Sales cards: the Sales list's "where now" groups, or today's sends. */
const OVERVIEW_SALES_GROUP: Record<string, SalesWhereNow> = { drafts: 'DRAFT', returned: 'RETURNED', priced: 'PRICED' };

/**
 * Company overview: the list behind each card, when the reader's role can open it (else no link). A
 * card links only to a list that shows exactly what it counts; `today` is the Cairo day (YYYY-MM-DD).
 */
export function overviewCardLink(section: string, card: string, can: OverviewLinkAccess, today = cairoYmd(new Date())): string | null {
  switch (section) {
    case 'sales':
      if (!can.sales) return null;
      if (card === 'sentToday') return salesListLink({ team: true, sentFrom: today });
      return OVERVIEW_SALES_GROUP[card] ? salesListLink({ whereNow: OVERVIEW_SALES_GROUP[card], team: true }) : null;
    case 'technicalOffice':
      if (!can.technicalOffice) return null;
      return technicalOfficeCardLink(card, Boolean(can.technicalOfficeManager));
    case 'procurement':
      // Today's answers have no list of their own.
      if (!can.procurement) return null;
      // R13 step 6L: the late card opens the Procurement box on its "Late only" list.
      return card === 'late' ? withParams('/internal/procurement', { late: '1' }) : card === 'atProcurement' ? '/internal/procurement' : null;
    case 'planning':
      return can.planning ? '/internal/planning' : null;
    case 'costing':
      // "To price" opens the box's Technical Office releases, "Questions from Sales" its questions (R5).
      if (!can.costing || card === 'pricedToday') return null;
      if (card === 'late') return withParams('/internal/costing', { tab: 'quotation_box', late: '1' });
      return costingBoxLink(card === 'toPrice' ? 'released' : card === 'questions' ? 'questions' : null);
    case 'orders':
      return can.orders ? withParams('/internal/order-release', { stage: ORDER_STAGE_OF[card] ?? null }) : null;
    case 'masterData':
      return can.masterData ? '/internal/master-data' : null;
    default:
      return null;
  }
}

/** A bar of the overview's "Where the quotations are now": the Sales list of those groups, for Sales. */
export function overviewFlowLink(groups: readonly SalesWhereNow[], can: OverviewLinkAccess): string | null {
  return can.sales && groups.length ? salesListLink({ whereNow: groups, team: true }) : null;
}

/** Order Release opens on the stage an Orders card counts. */
const ORDER_STAGE_OF: Record<string, string> = {
  poValidation: 'PO_VALIDATION',
  financialRelease: 'FINANCIAL_RELEASE',
  technicalRelease: 'TECHNICAL_RELEASE',
  released: 'RELEASED',
};

/** The Costing box, on one of its parts (released by the Technical Office, questions from Sales) and one quotation. */
export function costingBoxLink(scope?: 'released' | 'questions' | null, inquiryId?: string | null): string {
  return withParams('/internal/costing', { tab: 'quotation_box', scope: scope ?? null, inquiry: inquiryId ?? null });
}

/** A department's box (Costing, Procurement, Planning), with one quotation open. */
export function departmentBoxLink(department: 'costing' | 'procurement' | 'planning', inquiryId?: string | null): string {
  if (department === 'costing') return costingBoxLink(null, inquiryId);
  return withParams(department === 'procurement' ? '/internal/procurement' : '/internal/planning', { inquiry: inquiryId ?? null });
}

/** An engineer box attention item, opened from outside the box (the home page): the box card, or VIP Custom Cables. */
export function engineerAttentionLink(target: EngineerAttentionTarget, me: string | null | undefined): string {
  if ('page' in target) return target.page === 'cables' ? CABLE_QUEUE_LINK : VIP_CABLES_PATH;
  return engineerBoxLink(target.card, { engineer: target.mine ? me ?? null : null });
}
