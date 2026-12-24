/**
 * The Sales quotations list's filters (pure): what the screen holds, the query it sends to the server, and the page
 * address that keeps them (B1: a link, a reload and Back reopen the list as it was filtered).
 */
import type { FlowStage, MarketRegion } from '../../services/quotationFlowApiService';
import { parseSalesWhereNow, salesWhereNowText } from '../../domain/salesDashboard';
import { SALES_LIST_PAGE_SIZES, isSalesListPageSize, isTransactionType } from '../../domain/salesQuotationListFilters';
import type { DashboardState } from '../../domain/dashboardStates';
import type { SalesLinkFilters } from '../dashboard/dashboardLinks';
import { SALES_LIST_FILTER_PARAMS } from '../../app/salesWorkspaceRoute';

/**
 * The Created column's day: the Cairo day the version was made on, the day the Created from / to filter reads
 * (a version made at 00:30 Cairo time shows the Cairo day, wherever the browser is).
 */
export function salesCreatedDay(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '—';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'Africa/Cairo' });
}

export const SALES_PATH_PAGE_SIZE = 25;
export { SALES_LIST_PAGE_SIZES };

export const SALES_STAGE_FILTERS: Array<{ value: FlowStage | ''; label: string }> = [
  { value: '', label: 'Every stage' },
  { value: 'SALES', label: 'With Sales' },
  { value: 'TECHNICAL_OFFICE', label: 'At Technical Office' },
  { value: 'PROCUREMENT', label: 'At Procurement' },
  { value: 'COSTING', label: 'At Costing' },
  { value: 'COSTING_QUESTION', label: 'Costing question' },
  { value: 'CLOSED', label: 'Closed' },
];

export type SalesPathScope = 'mine' | 'all';

export interface SalesPathFilters {
  scope: SalesPathScope;
  status: FlowStage | '';
  /** A region, NONE for quotations without one, or '' for every region. */
  region: MarketRegion | 'NONE' | '';
  search: string;
  /** Filters only a dashboard link sets (shown as one removable line over the list). */
  whereNow?: string;
  sentFrom?: string;
  /** The customer's exact name (the customer picker, or a dashboard link). */
  customer?: string;
  /** Created From / To: this version made between these days (YYYY-MM-DD). */
  dateFrom?: string;
  dateTo?: string;
  /** A Sales manager's filter: the quotations of this Sales user (id). */
  owner?: string;
  transactionType?: string;
  hasAttachments?: boolean;
  /** Only the quotations whose pricing waits for the reader's approval (a link from the Sales manager's dashboard sets it). */
  approval?: boolean;
  /** A dashboard's state card: Finished, Pending or Late. */
  state?: DashboardState;
  /** Rows per page (25, 50 or 100); the default when not set. */
  pageSize?: number;
}

/** The query sent to the server for one page of the Sales list (the newer filters only when set). */
export function salesListQuery(filters: SalesPathFilters, page: number) {
  return {
    page,
    pageSize: filters.pageSize && isSalesListPageSize(filters.pageSize) ? filters.pageSize : SALES_PATH_PAGE_SIZE,
    scope: filters.scope === 'mine' ? 'mine' : undefined,
    status: filters.status || undefined,
    region: filters.region || undefined,
    search: filters.search.trim() || undefined,
    whereNow: filters.whereNow || undefined,
    customer: filters.customer || undefined,
    dateFrom: filters.dateFrom || undefined,
    sentFrom: filters.sentFrom || undefined,
    ...(filters.dateTo ? { dateTo: filters.dateTo } : {}),
    ...(filters.owner ? { owner: filters.owner } : {}),
    ...(filters.transactionType ? { transactionType: filters.transactionType } : {}),
    ...(filters.hasAttachments ? { hasAttachments: true } : {}),
    ...(filters.approval ? { counter: 'approval' as const } : {}),
    ...(filters.state ? { state: filters.state } : {}),
  };
}

const SALES_STATE_TEXT: Record<DashboardState, string> = { finished: 'Finished (issued this month)', pending: 'Pending (open, not late)', late: 'Late' };

/** The dashboard-link filters in plain words, for the line over the list; empty when there are none. */
export function salesLinkFilterText(filters: Pick<SalesPathFilters, 'whereNow' | 'customer' | 'dateFrom' | 'sentFrom'> & { approval?: boolean; state?: DashboardState }): string {
  const parts: string[] = [];
  if (filters.state) parts.push(SALES_STATE_TEXT[filters.state]);
  if (filters.approval) parts.push('waiting for your approval');
  const groups = parseSalesWhereNow(filters.whereNow);
  if (groups) parts.push(salesWhereNowText(groups));
  if (filters.customer) parts.push(`customer ${filters.customer}`);
  if (filters.dateFrom) parts.push(`made since ${filters.dateFrom}`);
  if (filters.sentFrom) parts.push(`sent to the Technical Office since ${filters.sentFrom}`);
  return parts.join(' · ');
}

/**
 * The list's filters for a link's starting filters (anything not carried keeps its default). The list opens on
 * "Mine" for a Sales representative and on "All" for a Sales manager, who owns few quotations himself.
 */
export function salesPathFiltersFrom(start: SalesLinkFilters | undefined, defaultScope: SalesPathScope = 'mine'): SalesPathFilters {
  return {
    scope: start?.scope ?? defaultScope,
    status: (start?.status ?? '') as FlowStage | '',
    region: (start?.region ?? '') as MarketRegion | 'NONE' | '',
    search: start?.search ?? '',
    whereNow: start?.whereNow,
    customer: start?.customer,
    dateFrom: start?.dateFrom,
    sentFrom: start?.sentFrom,
    dateTo: start?.dateTo,
    owner: start?.owner,
    transactionType: start?.transactionType,
    hasAttachments: start?.hasAttachments,
    approval: start?.approval,
    pageSize: start?.pageSize,
    ...(start?.state ? { state: start.state } : {}),
  };
}

/** The page-address parameters the list writes (and reads back with salesFiltersFromSearch). */
export const SALES_LIST_ADDRESS_PARAMS = SALES_LIST_FILTER_PARAMS;

/**
 * The page address for the list as filtered now: the other parameters (tab, selected) stay, the filters are written
 * as a link would carry them. The scope is written only when it is not the reader's default, so a manager's list
 * still opens on All. The page is written from page 2 on.
 */
export function salesListAddress(search: string, filters: SalesPathFilters, page: number, defaultScope: SalesPathScope): string {
  const p = new URLSearchParams(search);
  for (const key of SALES_LIST_ADDRESS_PARAMS) p.delete(key);
  const set = (key: string, value: string | undefined | null) => {
    if (value) p.set(key, value);
  };
  set('status', filters.status);
  set('whereNow', filters.whereNow);
  set('region', filters.region);
  if (filters.scope !== defaultScope) p.set('scope', filters.scope);
  set('customer', filters.customer);
  set('dateFrom', filters.dateFrom);
  set('dateTo', filters.dateTo);
  set('sentFrom', filters.sentFrom);
  set('owner', filters.owner);
  if (filters.transactionType && isTransactionType(filters.transactionType)) p.set('type', filters.transactionType);
  if (filters.hasAttachments) p.set('attachments', '1');
  if (filters.approval) p.set('approval', '1');
  set('state', filters.state);
  set('q', filters.search.trim());
  if (filters.pageSize && filters.pageSize !== SALES_PATH_PAGE_SIZE && isSalesListPageSize(filters.pageSize)) p.set('pageSize', String(filters.pageSize));
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Created From / To that cannot both hold (From after To): the screen says so and sends neither. */
export function salesDateRangeProblem(filters: Pick<SalesPathFilters, 'dateFrom' | 'dateTo'>): string | null {
  return filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo ? 'Created from must be on or before Created to.' : null;
}
