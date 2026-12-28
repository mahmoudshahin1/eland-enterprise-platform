/**
 * Client for the dashboards of WP-F: the Technical Office manager's Assign screen (Sales quotations
 * and VIP custom cable requests together), the manager's insights, the team follow-up pages, the
 * Sales dashboard and the read-only company overview.
 */
import { httpClient } from '../api/httpClient';
import type { MarketRegion, QuotationPriority } from './quotationFlowApiService';
import type { EngineerOverviewRow, OverviewPeriod, RegionProgress, TeamOverviewRow } from '../domain/technicalOfficeManagerOverview';

export type { EngineerOverviewRow, OverviewPeriod, RegionProgress, RegionProgressRow, TeamOverviewRow } from '../domain/technicalOfficeManagerOverview';

/** The manager's Dashboard page: regions and engineers for the period (GET technical-office/manager-overview). */
export interface ManagerOverview {
  generatedAt: string;
  period: OverviewPeriod;
  /** YYYY-MM-DD: the Sunday of the week or the 1st of the month. */
  periodStart: string;
  limited: boolean;
  regions: RegionProgress;
  engineers: EngineerOverviewRow[];
  teams: TeamOverviewRow[];
  total: TeamOverviewRow;
}

const BASE = '/api/quotation-flow';

function qs(query: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

// --- Assign screen ---------------------------------------------------------------------------

export type AssignView = 'open' | 'unassigned' | 'in_progress' | 'on_hold' | 'at_procurement' | 'near_limit' | 'late' | 'done_today' | 'released_week' | 'released_month';
/** The Incoming page's Due filter on top of the view. */
export type AssignDue = 'near_limit' | 'late';
export type AssignSource = 'SALES' | 'VIP';
export type AssignTimerTone = 'ON_TIME' | 'NEAR' | 'LATE' | 'PAUSED' | 'DONE' | 'DONE_LATE';
export type AssignRowStatus = 'unassigned' | 'in_progress' | 'on_hold' | 'at_procurement' | 'waiting_approval' | 'returned' | 'done';

export interface AssignRow {
  kind: AssignSource;
  key: string;
  /** R13 step 6L: late now in the department that has it (Sales quotations only; the server decides). */
  late?: boolean;
  lateDepartment?: string | null;
  number: string;
  versionNo: number | null;
  requestNumbers: string[];
  requestIds: string[];
  /** VIP: the requests Assign can move now (waiting, returned or in design; not a built cable). */
  assignableRequestIds: string[];
  inquiryId: string | null;
  /** VIP: the build page's group (the inquiry id, or request:<id>). */
  vipGroupKey: string | null;
  customerName: string;
  projectName: string | null;
  cableCount: number;
  cables: string[];
  sentByName: string | null;
  sentAt: string | null;
  marketRegion: MarketRegion | null;
  priority: QuotationPriority;
  status: AssignRowStatus;
  statusLabel: string;
  assigneeId: string | null;
  assigneeName: string | null;
  timer: { tone: AssignTimerTone; label: string };
  attachmentCount: number;
  lastActionAt: string | null;
  sortAt?: string | null;
  sortKey?: string;
  isUpdate: boolean;
  flow: { stage: string; toStatus: string; holderUserId: string | null } | null;
}

export interface AssignPage {
  /** The page served (the server stops at maxPage). */
  page: number;
  pageSize: number;
  total: number;
  /** The deepest page the server serves; past it, narrow the filter. */
  maxPage?: number;
  view: AssignView;
  rows: AssignRow[];
  lateScanLimited?: boolean;
  /** The finished VIP requests of the period were more than one read holds: the oldest are not listed (the card's count is exact). */
  vipLimited?: boolean;
}

/** The Dashboard's "Received today" rings on the Incoming page: every Sales version sent today, or those still open. */
export type AssignReceived = 'today' | 'today_open';

export interface AssignQuery {
  view?: AssignView;
  source?: AssignSource | '';
  page?: number;
  pageSize?: number;
  search?: string;
  region?: MarketRegion | '';
  priority?: QuotationPriority | '';
  customer?: string;
  refNo?: string;
  dateFrom?: string;
  dateTo?: string;
  salesUserId?: string;
  engineerId?: string;
  hasAttachments?: boolean;
  /** Held by anyone ('any') or by one team's engineers ('team:<REGION>'). */
  holder?: string;
  /** Sent to the office before this day (YYYY-MM-DD). */
  sentBefore?: string;
  due?: AssignDue | '';
  received?: AssignReceived | '';
}

export interface AssignSummary {
  generatedAt: string;
  cards: Record<AssignView, { sales: number; vip: number; total: number }>;
  engineers: Array<{
    id: string;
    name: string;
    teamName: string | null;
    marketRegion: MarketRegion | null;
    /** A Technical Office manager: still selectable, never suggested. */
    isManager?: boolean;
    open: number;
    late: number;
  }>;
}

// --- Manager insights ------------------------------------------------------------------------

export type LiveCard = 'late' | 'atProcurement' | 'returnedToSales' | 'inBox';
export type AttentionTarget = { screen: 'live'; card: LiveCard } | { screen: 'assign'; view: AssignView; source?: AssignSource; sentBefore?: string } | { screen: 'cables' };
export type AttentionTone = 'critical' | 'warning' | 'info';

export interface AttentionItem {
  key: string;
  label: string;
  detail: string;
  count: number;
  tone: AttentionTone;
  target?: AttentionTarget;
}

export interface TodayForecast {
  workingDay: boolean;
  hoursElapsed: number;
  hoursLeft: number;
  pacePerHour: number | null;
  receivedToday: number;
  finishedOfReceivedToday: number;
  projectedOfReceivedToday: number;
  projectedFinishedToday: number;
  projectedLeftOpen: number;
}

export interface BottleneckRow {
  department: 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING';
  label: string;
  waitingNow: number;
  avgWaitNowDays: number | null;
  maxWaitNowDays: number | null;
  avgDaysPerQuotation: number | null;
}

/** Average working days per finished quotation at the Technical Office, by what it was doing there. */
export interface OfficeTimeSplit {
  inBoxDays: number;
  engineerDays: number;
  onHoldDays: number;
}

export interface ManagerInsights {
  generatedAt: string;
  attention: AttentionItem[];
  forecast: TodayForecast;
  bottleneck: { days: number; measured: number; departments: BottleneckRow[]; slowest: BottleneckRow['department'] | null; officeTime?: OfficeTimeSplit | null };
  vip: { open: number; cables: number; unassigned: number; late: number; doneToday: number };
}

// --- Team follow-up --------------------------------------------------------------------------

export type FollowUpScope = 'engineer' | 'team' | 'office';
export interface OutputCounts {
  released: number;
  returned: number;
  rejected: number;
  total: number;
}

export interface FollowUpLoadRow {
  id: string;
  name: string;
  teamName: string | null;
  marketRegion: MarketRegion | null;
  open: number;
  late: number;
  nearLimit: number;
  finishedWeek: number;
  finishedMonth: number;
  avgWorkingDays: number | null;
  onTimePct: number | null;
  rightFirstTimePct: number | null;
  state: 'overloaded' | 'room' | 'balanced';
}

export interface FollowUpPage {
  scope: FollowUpScope;
  id: string | null;
  /** For a Section Head: the regions of the own team, the only team pages they open. */
  ownRegions?: MarketRegion[];
  label: string;
  generatedAt: string;
  today: string;
  weekStart: string;
  monthStart: string;
  limited: boolean;
  people: Array<{ id: string; name: string; teamName: string | null; marketRegion: MarketRegion | null }>;
  now: {
    open: number;
    inProgress: number;
    onHold: number;
    atProcurement: number;
    inBox: number;
    late: number;
    nearLimit: number;
    vipOpen: number;
    oldest: Array<{ inquiryId: string; number: string; customerName: string; days: number; late: boolean; statusLabel: string; holderName: string | null }>;
  };
  output: { today: OutputCounts; week: OutputCounts; month: OutputCounts; trend: Array<{ day: string; total: number }> };
  time: { avgHoursToTake: number | null; avgWorkingDaysPerQuotation: number | null; avgWorkingHoursPerCable: number | null; holdHoursThisWeek: number };
  quality: { rightFirstTimePct: number | null; releasedMonth: number; cameBack: number; returnedToSales: number; rejected: number; versionsPerQuotation: number | null };
  sla: { onTimePct: number | null; latePct: number | null; finishedMonth: number; lateNow: number; nearLimitNow: number };
  reuse: { cables: number; matched: number; built: number; reusePct: number | null };
  load: { averageOpen: number; rows: FollowUpLoadRow[]; next: { id: string; name: string; open: number } | null };
  teams: Array<{
    region: MarketRegion;
    label: string;
    engineers: number;
    open: number;
    late: number;
    finishedMonth: number;
    onTimePct: number | null;
    avgWorkingDays: number | null;
    rightFirstTimePct: number | null;
  }>;
}

// --- Sales dashboard and company overview ----------------------------------------------------

export type SalesWhereNow = 'DRAFT' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'RETURNED' | 'PRICED' | 'REJECTED';

export interface SalesDashboard {
  generatedAt: string;
  scope: 'mine' | 'team';
  /** D8: a Sales manager with no team/region membership and no Head of Sales flag — nothing to show. */
  noRegionAssigned: boolean;
  /** R13-5: set for an administrator when a region has no active Sales Manager; null otherwise. */
  regionCoverageWarning?: string | null;
  totals: {
    open: number;
    drafts: number;
    waitingOnSales: number;
    /** Sales manager: priced drafts whose approval-required pricing alarms wait for this reader's approval (0 for a rep). */
    waitingForMyApproval: number;
    priced: number;
    /** Of those, late: waiting for Sales past the department's limit. */
    pricedLate?: number;
    atTechnicalOffice: number;
    atCosting: number;
    sentMonth: number;
    /** The first day "Sent this month" counts from (YYYY-MM-DD). */
    sentMonthFrom: string;
    avgTurnaroundDays: number | null;
    turnaroundMeasured: number;
  };
  byWhereNow: Array<{ key: SalesWhereNow; label: string; count: number }>;
  byRegion: Array<{ region: MarketRegion | 'NONE'; label: string; counts: Record<SalesWhereNow, number>; open: number }>;
  trend: Array<{ day: string; total: number }>;
  oldest: Array<{ inquiryId: string; number: string; customerName: string; whereNow: string; days: number; ageMs?: number; late?: boolean }>;
  customers: Array<{ name: string; quotations: number }>;
  /** The first day the top customers count from (YYYY-MM-DD). */
  customersFrom: string;
  reps: Array<{ id: string; name: string; open: number; waitingOnSales: number; priced: number; sentMonth: number }>;
  attention: Array<{ key: SalesWhereNow; label: string; detail: string; count: number; tone: AttentionTone }>;
}

export interface CompanyOverview {
  generatedAt: string;
  sections: Array<{ key: string; label: string; cards: Array<{ key: string; label: string; value: number; tone?: 'critical' }> }>;
  /** Needs attention: each item opens the list of the overview card it names. */
  attention: Array<{ key: string; label: string; detail: string; count: number; tone: AttentionTone; section: string; card: string }>;
  /** One bar per department; `groups` are the Sales list's "where now" groups it counts. */
  flow: Array<{ key: string; label: string; value: number; groups: SalesWhereNow[] }>;
}

/** R13-1: one caller's own department section, from /dashboard/my-department — never another department's. */
export interface MyDepartmentOverview {
  generatedAt: string;
  section: CompanyOverview['sections'][number] | null;
  attention: CompanyOverview['attention'];
}

export const technicalOfficeDashboardApi = {
  assignList: (token: string, query: AssignQuery) => httpClient.get<AssignPage>(`${BASE}/technical-office/assign${qs(query)}`, { token }),
  managerOverview: (token: string, period: OverviewPeriod) => httpClient.get<ManagerOverview>(`${BASE}/technical-office/manager-overview${qs({ period })}`, { token }),
  assignSummary: (token: string) => httpClient.get<AssignSummary>(`${BASE}/technical-office/assign/summary`, { token }),
  managerInsights: (token: string) => httpClient.get<ManagerInsights>(`${BASE}/technical-office/manager-insights`, { token }),
  followUp: (token: string, scope: FollowUpScope, id?: string | null) =>
    httpClient.get<FollowUpPage>(`${BASE}/technical-office/follow-up${qs({ scope, id: id || '' })}`, { token }),
  salesDashboard: (token: string) => httpClient.get<SalesDashboard>(`${BASE}/sales/dashboard`, { token }),
  companyOverview: (token: string) =>
    httpClient.get<{ overview: CompanyOverview }>('/api/admin/platform/dashboard/overview', { token }).then((r) => r.overview),
  myDepartmentOverview: (token: string) => httpClient.get<MyDepartmentOverview>('/api/admin/platform/dashboard/my-department', { token }),
};
