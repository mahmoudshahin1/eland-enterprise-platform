/** Mocked answers for the tests of the four new dashboards (R13-15). Sample names only. */
import { regionProgress } from '../../../domain/technicalOfficeManagerOverview';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import type { FetchCall, TestUser } from '../domTestHarness';

export const NOW = new Date().toISOString();
const TODAY = NOW.slice(0, 10);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const PEOPLE: Record<'manager' | 'engineer' | 'rep' | 'salesManager', TestUser> = {
  manager: { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } },
  engineer: { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } },
  rep: { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } },
  salesManager: { id: 's2', fullName: 'Sami Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } },
};

const counts = (sales: number, vip = 0) => ({ sales, vip, total: sales + vip });
const summary = {
  generatedAt: NOW,
  cards: { open: counts(5, 2), unassigned: counts(2, 1), in_progress: counts(2, 1), on_hold: counts(1), at_procurement: counts(1), near_limit: counts(1), late: counts(1, 1), done_today: counts(1), released_week: counts(4), released_month: counts(9) },
  // Who the assign window offers.
  engineers: [{ id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, open: 0, late: 0 }],
};
const figures = (finished: number) => ({ finished, released: finished, avgWorkingDays: finished ? 1.5 : null, onTimePct: finished ? 50 : null });
const overview = {
  generatedAt: NOW,
  period: 'week',
  periodStart: TODAY,
  limited: false,
  regions: regionProgress({ arrivals: [{ region: 'LOCAL' }, { region: 'EXPORT_EUROPE' }], open: [{ region: 'LOCAL', inBox: true }, { region: 'EXPORT_AFRICA', inBox: false }], rounds: [{ region: 'LOCAL', finish: 'release', late: false }] }),
  engineers: [
    { id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, ...figures(2), open: 2, late: 1, vipOpen: 1, current: [{ inquiryId: 'inq-5', number: 'Q26-00005', versionNo: 2, holderUserId: 'e1', statusLabel: 'In progress', days: 3.5, late: true }] },
    { id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, ...figures(0), open: 0, late: 0, vipOpen: 0, current: [] },
  ],
  teams: [{ region: 'LOCAL', label: 'Local', engineers: 2, open: 2, late: 1, ...figures(2) }],
  total: { region: null, label: 'Whole office', engineers: 2, open: 2, late: 1, ...figures(2) },
};
const today = {
  generatedAt: NOW,
  receivedToday: 3,
  workedOnToday: 2,
  finishedToday: 4,
  finishedOfReceivedToday: 1,
  receivedByRegion: { LOCAL: { new: 2, updates: 1, done: 1 }, EXPORT_EUROPE: { new: 1, updates: 0, done: 1 }, EXPORT_AFRICA: { new: 0, updates: 0, done: 0 } },
  openTotal: 5,
  status: {},
  teams: [],
  engineers: [],
};
const insights = {
  generatedAt: NOW,
  attention: [{ key: 'vipLate', label: 'VIP requests over 24 hours', detail: 'Assign or chase them', count: 1, tone: 'critical', target: { screen: 'assign', view: 'late', source: 'VIP' } }],
  forecast: { workingDay: true, hoursElapsed: 3, hoursLeft: 5, pacePerHour: 0.3, receivedToday: 3, finishedOfReceivedToday: 1, projectedOfReceivedToday: 2, projectedFinishedToday: 2, projectedLeftOpen: 1 },
  bottleneck: { days: 30, measured: 4, departments: [{ department: 'COSTING', label: 'Costing', waitingNow: 4, avgWaitNowDays: 1, maxWaitNowDays: 3, avgDaysPerQuotation: 1.4 }], slowest: 'COSTING' },
  vip: { open: 2, cables: 3, unassigned: 1, late: 1, doneToday: 0 },
};
const open = (query: Record<string, string>) => ({ list: 'technical-office', query });
const pilotNumbers = {
  classifications: [{ key: 'LOCAL', label: 'Local', total: { count: 5, open: open({ scope: 'tracking', classification: 'LOCAL' }) }, byStatus: [{ key: 'IN_BOX', label: 'In the box', count: 2, open: open({ scope: 'tracking', classification: 'LOCAL', status: 'IN_BOX' }) }] }],
  owners: [{ key: 'COSTING', label: 'Costing', count: 2, open: open({ scope: 'tracking', owningDepartment: 'COSTING' }) }],
};
const counters = { audience: 'TECHNICAL_OFFICE', counters: [{ key: 'new', label: 'New inquiries', count: 2, open: open({ scope: 'box', counter: 'new' }) }] };

export const work = (n: number, over: Partial<DashboardWorkRow> = {}): DashboardWorkRow => ({
  inquiryId: `inq-${n}`,
  number: `Q26-0000${n}`,
  versionNo: 1,
  customerName: ['Nile Contracting', 'Delta Build', 'Cairo Metro', 'Aswan Power'][n % 4],
  toStatus: 'IN_PROGRESS',
  statusLabel: 'In progress',
  holderUserId: 'e1',
  holderName: 'Omar Engineer',
  marketRegion: 'LOCAL',
  urgent: false,
  ageMs: 30 * HOUR,
  workingDays: 1.2,
  dueWorkingDays: 3,
  late: false,
  ...over,
});
const lateRow = work(1, { late: true, ageMs: 5 * DAY + 3 * HOUR, workingDays: 3.6 });
const boxRow = work(2, { toStatus: 'IN_BOX', statusLabel: 'In the box', holderUserId: null, holderName: null, ageMs: 2 * HOUR, workingDays: 0.1 });
// Four days and twenty hours over a weekend: still on time.
const nearRow = work(3, { ageMs: 4 * DAY + 20 * HOUR, workingDays: 2.9 });
const heldRow = work(4, { toStatus: 'ON_HOLD', statusLabel: 'On hold' });
const day = (key: string, label: string, rows: DashboardWorkRow[], count = rows.length) => ({ key, label, count, rows });
const days = [day('day1', 'Day 1', [boxRow]), day('day2', 'Day 2', []), day('day3', 'Day 3', [nearRow]), day('late', 'Late', [lateRow], 6), day('on_hold', 'On hold', [heldRow])];

export const officeManager = {
  generatedAt: NOW,
  period: 'week',
  states: { finished: 11, pending: 7, late: 6, open: 13, onHold: 1, onHoldPastLimit: 1 },
  left: { atProcurement: 3, released: 8, returned: 2 },
  needs: [
    { key: 'late', label: 'Late', detail: 'Over 3 working days with the office', count: 6, rows: [lateRow] },
    { key: 'in_box', label: 'In the box', detail: 'Nobody has it yet', count: 1, rows: [boxRow] },
    { key: 'return_requests', label: 'Return requests open', detail: 'Someone asked for it back', count: 1, rows: [] },
    { key: 'close_to_limit', label: 'Close to the limit', detail: 'Within a working day of the limit', count: 1, rows: [nearRow] },
    { key: 'on_hold_long', label: 'On hold over 3 days', detail: 'Paused for more than 3 working days', count: 0, rows: [] },
    { key: 'urgent', label: 'Urgent', detail: 'Urgent quotations with the office', count: 0, rows: [] },
  ],
  days,
  engineers: [
    { id: 'e1', name: 'Omar Engineer', teamName: 'Local', assigned: 2, came: 3, finishedOfCame: 1, finishedEarlier: 2 },
    { id: 'e2', name: 'Hana Engineer', teamName: 'Local', assigned: 0, came: 0, finishedOfCame: 0, finishedEarlier: 0 },
  ],
  nobodyYet: 1,
  office: { assigned: 2, came: 4, finishedOfCame: 1, finishedEarlier: 2 },
  moves: { days: [{ day: '2026-12-20', cameIn: 4, wentOut: 2 }, { day: '2026-12-21', cameIn: 5, wentOut: 6 }], cameIn: 9, wentOut: 8, out: { procurement: 1, costing: 5, sales: 2, rejected: 0, replaced: 0 } },
  withTheOffice: 13,
};
export const officeEngineer = {
  generatedAt: NOW,
  states: { finished: 2, pending: 5, late: 1, open: 6, onHold: 1, onHoldPastLimit: 0 },
  finishedThisWeek: 7,
  inBox: 4,
  boxLate: 1,
  mine: [lateRow, nearRow, heldRow],
  days,
};
const engineerStats = {
  inBox: 4, urgentInBox: 1, myWork: 2, mineInProgress: 2, mineOnHold: 0, mineAtProcurement: 0, onHold: 1, late: 3, mineLate: 1,
  releasedToday: 1, returnedToday: 0, rejectedToday: 0, doneToday: 1, doneThisWeek: 5, mineNearLimit: 1,
  myOldest: { inquiryId: 'inq-1', number: 'Q26-00001', days: 3.6 }, myVipRequests: 2,
};

const where = (key: string, label: string, count: number) => ({ key, label, count });
export const salesDashboard = (scope: 'mine' | 'team') => ({
  generatedAt: NOW,
  scope,
  noRegionAssigned: false,
  totals: { open: 6, drafts: 1, waitingOnSales: 1, waitingForMyApproval: 2, priced: 2, atTechnicalOffice: 3, atCosting: 1, sentMonth: 7, sentMonthFrom: TODAY, avgTurnaroundDays: 2.1, turnaroundMeasured: 5 },
  byWhereNow: [where('TECHNICAL_OFFICE', 'Technical Office', 3), where('COSTING', 'Costing', 1), where('RETURNED', 'Returned to Sales', 1), where('PRICED', 'Priced', 2)],
  byRegion: [{ region: 'LOCAL', label: 'Local', counts: { DRAFT: 1, TECHNICAL_OFFICE: 3, PROCUREMENT: 1, COSTING: 1, RETURNED: 1, PRICED: 2, REJECTED: 0 }, open: 6 }],
  trend: [{ day: '2026-12-21', total: 2 }, { day: '2026-12-22', total: 5 }],
  oldest: [{ inquiryId: 'inq-3', number: 'Q26-00003', customerName: 'Delta Build', whereNow: 'Technical Office', days: 2.9, ageMs: 4 * DAY + 20 * HOUR }],
  customers: [{ name: 'Delta Build', quotations: 4 }],
  customersFrom: TODAY,
  reps: scope === 'team' ? [{ id: 's1', name: 'Sara Sales', open: 6, waitingOnSales: 1, priced: 2, sentMonth: 7 }] : [],
  attention: [{ key: 'RETURNED', label: 'Returned to Sales', detail: 'Change and send again', count: 1, tone: 'warning' }],
});
export const salesStates = (scope: 'mine' | 'team') => ({ generatedAt: NOW, scope, noRegionAssigned: false, states: { finished: 4, pending: 5, late: 2, open: 7, onHold: 1 } });

/** The server of one reader. `newLook`: the "New design" switch. */
export function server(scope: 'mine' | 'team', options: { newLook: boolean; figures?: boolean }) {
  const q = '/api/quotation-flow';
  const answers: Record<string, unknown> = {
    '/api/admin/platform/ui-pilot-r13': { enabled: options.newLook, mine: null, default: true },
    [`${q}/technical-office/assign/summary`]: summary,
    [`${q}/technical-office/manager-overview`]: overview,
    [`${q}/technical-office/manager-insights`]: insights,
    [`${q}/technical-office/manager-dashboard`]: today,
    [`${q}/technical-office/manager-pilot`]: pilotNumbers,
    [`${q}/technical-office/dashboard`]: engineerStats,
    [`${q}/counters`]: counters,
    [`${q}/engineers`]: { engineers: [{ id: 'e2', name: 'Hana Engineer', marketRegion: 'LOCAL', teamName: 'Local' }] },
    [`${q}/sales/dashboard`]: salesDashboard(scope),
    [`${q}/technical-office/quotations`]: { page: 1, pageSize: 20, total: 0, rows: [] },
    ...(options.figures === false ? {} : { [`${q}/technical-office/manager-states`]: officeManager, [`${q}/technical-office/engineer-states`]: officeEngineer, [`${q}/sales/states`]: salesStates(scope) }),
  };
  return (call: FetchCall) => {
    const path = new URL(call.url, 'http://localhost').pathname;
    if (call.method === 'POST' && /\/quotations\/[^/]+\/actions$/.test(path)) return { body: { ok: true } };
    return path in answers ? { body: answers[path] } : undefined;
  };
}
