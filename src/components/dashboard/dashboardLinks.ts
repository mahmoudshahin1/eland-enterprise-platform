/**
 * Where a click on a dashboard card, chart part or attention item goes (item 31): every number opens
 * the list it counts, already filtered. Pure functions, one place for every dashboard's links.
 *
 * Contracts with the list pages:
 * - Technical Office Assign screen: /internal/technical-office?tab=quotations&view=<AssignView>&source=<SALES|VIP>&engineer=<id>&region=<REGION>
 * - Technical Office engineer box: /internal/technical-office?tab=quotations&card=<EngineerCard>
 * - Technical Office live dashboard: /internal/technical-office?tab=quotations-live&card=<LiveCardKey>
 * - Team follow-up: /internal/technical-office?tab=quotations-live&follow=<office|team:REGION|engineer:id>
 * - Sales list: /internal/quotations?tab=technical_path&status=<FlowStage>&region=<REGION>&scope=<mine|all>
 */
import type { AssignView, AttentionTarget, FollowUpScope, SalesWhereNow } from '../../services/technicalOfficeDashboardApiService';
import type { EngineerCard, LiveCardKey } from '../quotation-flow/ToFlowModel';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { isInternalTabAllowed } from '../../domain/internalNavPolicy';
import { flowActorRoles } from '../../domain/quotationFlow';
import type { ModulePermissions } from '../../types';

const TO = '/internal/technical-office';

function withParams(path: string, params: Record<string, string | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

export function assignLink(view: AssignView, opts: { source?: 'SALES' | 'VIP' | null; engineer?: string | null; region?: string | null } = {}): string {
  return withParams(TO, { tab: 'quotations', view, source: opts.source ?? null, engineer: opts.engineer ?? null, region: opts.region ?? null });
}

export function engineerBoxLink(card: EngineerCard): string {
  return withParams(TO, { tab: 'quotations', card });
}

export function liveCardLink(card: LiveCardKey): string {
  return withParams(TO, { tab: 'quotations-live', card });
}

export function followUpLink(scope: FollowUpScope, id?: string | null): string {
  const follow = scope === 'office' ? 'office' : `${scope}:${id ?? ''}`;
  return withParams(TO, { tab: 'quotations-live', follow });
}

/** `?follow=` back into a scope and id; anything else is no follow-up page. */
export function parseFollow(value: string | null): { scope: FollowUpScope; id: string | null } | null {
  if (!value) return null;
  if (value === 'office') return { scope: 'office', id: null };
  const [scope, id] = value.split(':');
  if ((scope === 'team' || scope === 'engineer') && id) return { scope, id };
  return null;
}

/** An attention item of the manager's dashboard: a live card or an Assign card. */
export function attentionLink(target: AttentionTarget): string {
  return target.screen === 'live' ? liveCardLink(target.card) : assignLink(target.view, { source: target.source ?? null });
}

export type FollowNowCard = 'open' | 'inProgress' | 'onHold' | 'atProcurement' | 'inBox' | 'late' | 'nearLimit' | 'vipOpen';

/**
 * A "Now" card of a follow-up page. The engineer reading their own page goes to their box; the
 * manager to the Assign screen filtered to that engineer or team.
 */
export function followNowLink(card: FollowNowCard, scope: FollowUpScope, id: string | null, ownPage: boolean): string {
  if (ownPage) {
    const map: Record<FollowNowCard, EngineerCard> = {
      open: 'myWork',
      inProgress: 'myWork',
      onHold: 'myWork',
      atProcurement: 'myWork',
      inBox: 'inBox',
      late: 'late',
      nearLimit: 'nearLimit',
      vipOpen: 'myWork',
    };
    if (card === 'vipOpen') return VIP_CABLES_PATH;
    return engineerBoxLink(map[card]);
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
  };
  const source = card === 'vipOpen' ? 'VIP' : card === 'inBox' ? 'SALES' : null;
  return assignLink(views[card], {
    source,
    engineer: scope === 'engineer' && card !== 'inBox' ? id : null,
    region: scope === 'team' ? id : null,
  });
}

/** The Sales list's Status filter (a stage) for each "where now" group. */
const SALES_STAGE_OF: Record<SalesWhereNow, string> = {
  DRAFT: 'SALES',
  TECHNICAL_OFFICE: 'TECHNICAL_OFFICE',
  PROCUREMENT: 'PROCUREMENT',
  COSTING: 'COSTING',
  RETURNED: 'SALES',
  PRICED: 'SALES',
  REJECTED: 'CLOSED',
};

export function salesListLink(opts: { whereNow?: SalesWhereNow | null; region?: string | null; team?: boolean } = {}): string {
  return withParams('/internal/quotations', {
    tab: 'technical_path',
    status: opts.whereNow ? SALES_STAGE_OF[opts.whereNow] : null,
    region: opts.region && opts.region !== 'NONE' ? opts.region : null,
    scope: opts.team ? 'all' : null,
  });
}

/** The filters a Sales list link carries (read once when the Sales list opens). */
export function salesFiltersFromSearch(search: string): { status?: string; region?: string; scope?: 'mine' | 'all' } {
  const p = new URLSearchParams(search);
  const out: { status?: string; region?: string; scope?: 'mine' | 'all' } = {};
  const status = p.get('status');
  if (status && ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION', 'CLOSED'].includes(status)) out.status = status;
  const region = p.get('region');
  if (region && ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA'].includes(region)) out.region = region;
  const scope = p.get('scope');
  if (scope === 'all' || scope === 'mine') out.scope = scope;
  return out;
}

/** What the reader of the company overview may open (each flag: the page is in their menu). */
export interface OverviewLinkAccess {
  technicalOffice: boolean;
  /** The Technical Office manager (or an admin): his lists are the Assign screen, not the engineer box. */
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

/** The Technical Office list behind an overview card: the manager's Assign screen, or the engineer's own lists. */
function technicalOfficeCardLink(card: string, manager: boolean): string {
  if (manager) {
    switch (card) {
      case 'inBox':
        return assignLink('unassigned', { source: 'SALES' });
      case 'inProgress':
        return assignLink('in_progress');
      case 'late':
        return assignLink('late');
      case 'vip':
        return assignLink('open', { source: 'VIP' });
      case 'releasedToday':
        return assignLink('done_today');
      default:
        return assignLink('open');
    }
  }
  switch (card) {
    case 'inBox':
      return engineerBoxLink('inBox');
    case 'late':
      return engineerBoxLink('late');
    case 'releasedToday':
      return engineerBoxLink('doneToday');
    case 'vip':
      return VIP_CABLES_PATH;
    default:
      return engineerBoxLink('myWork');
  }
}

/** Company overview: the list behind each card, when the reader's role can open it (else no link). */
export function overviewCardLink(section: string, card: string, can: OverviewLinkAccess): string | null {
  switch (section) {
    case 'sales':
      if (!can.sales) return null;
      return salesListLink({ whereNow: card === 'drafts' ? 'DRAFT' : card === 'returned' ? 'RETURNED' : card === 'priced' ? 'PRICED' : null });
    case 'technicalOffice':
      if (!can.technicalOffice) return null;
      return technicalOfficeCardLink(card, Boolean(can.technicalOfficeManager));
    case 'procurement':
      return can.procurement ? '/internal/procurement' : null;
    case 'planning':
      return can.planning ? '/internal/planning' : null;
    case 'costing':
      return can.costing ? withParams('/internal/costing', { tab: 'quotation_box' }) : null;
    case 'orders':
      return can.orders ? withParams('/internal/order-release', { stage: ORDER_STAGE_OF[card] ?? null }) : null;
    case 'masterData':
      return can.masterData ? '/internal/master-data' : null;
    default:
      return null;
  }
}

/** Order Release opens on the stage an Orders card counts. */
const ORDER_STAGE_OF: Record<string, string> = {
  poValidation: 'PO_VALIDATION',
  financialRelease: 'FINANCIAL_RELEASE',
  technicalRelease: 'TECHNICAL_RELEASE',
  released: 'RELEASED',
};
