/**
 * Data hooks of the dashboards: one generic loader (load once, refresh on a timer while the tab is
 * visible, keep the last good answer on an error) and one hook per screen on top of it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { flowErrorMessage, quotationFlowApi, type EngineerDashboard, type FlowPage, type ManagerDashboard } from '../../services/quotationFlowApiService';
import {
  technicalOfficeDashboardApi,
  type AssignSummary,
  type CompanyOverview,
  type FollowUpPage,
  type FollowUpScope,
  type ManagerInsights,
  type ManagerOverview,
  type MyDepartmentOverview,
  type OverviewPeriod,
  type SalesDashboard,
} from '../../services/technicalOfficeDashboardApiService';
import { dashboardStatesApi, type OfficeEngineerFigures, type OfficeManagerFigures, type SalesStates } from '../../services/dashboardStatesApiService';
import type { StatePeriod } from '../../domain/dashboardStates';
import { useVisibleInterval } from '../quotation-flow/ToFlowParts';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';

export const DASHBOARD_REFRESH_MS = 30_000;
const DASHBOARD_TOPICS = [liveTopics.quotations, liveTopics.requests, liveTopics.orders];

export interface DashboardData<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** For "updated … ago": moves on every 5 seconds. */
  nowMs: number;
  refresh: () => Promise<void>;
}

export function useDashboardData<T>(load: (token: string) => Promise<T>, deps: unknown[], refreshMs = DASHBOARD_REFRESH_MS, fallback = 'The dashboard could not be loaded.'): DashboardData<T> {
  const { jwtToken } = useAuth();
  const token = jwtToken || '';
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loadRef = useRef(load);
  loadRef.current = load;
  const ticket = useRef(0);

  const refresh = useCallback(async () => {
    if (!token) return;
    const mine = ++ticket.current;
    setLoading(true);
    try {
      const next = await loadRef.current(token);
      if (mine === ticket.current) {
        setData(next);
        setError(null);
      }
    } catch (e) {
      if (mine === ticket.current) setError(flowErrorMessage(e, fallback));
    } finally {
      if (mine === ticket.current) {
        setLoading(false);
        setNowMs(Date.now());
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, ...deps]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  // Live refresh (item 8): reload when a quotation, request or order changes; poll at refreshMs only while the stream is down.
  useLiveRefresh(DASHBOARD_TOPICS, () => void refresh(), { fallbackMs: refreshMs, enabled: Boolean(token) && refreshMs > 0, debounceMs: 1_000 });
  useVisibleInterval(() => setNowMs(Date.now()), 5_000);
  return { data, error, loading, nowMs, refresh };
}

/**
 * The Technical Office manager's Dashboard page (R3): the cards (the Incoming page's counts), today's
 * live counts (received per region, worked on, finished), the regions and engineers of the chosen
 * period, and the insights (needs attention, the forecast, where quotations wait).
 */
export function useTechnicalOfficeManagerHome(period: OverviewPeriod) {
  return useDashboardData<{ summary: AssignSummary; today: ManagerDashboard; overview: ManagerOverview; insights: ManagerInsights }>(
    async (token) => {
      const [summary, today, overview, insights] = await Promise.all([
        technicalOfficeDashboardApi.assignSummary(token),
        quotationFlowApi.managerDashboard(token),
        technicalOfficeDashboardApi.managerOverview(token, period),
        technicalOfficeDashboardApi.managerInsights(token),
      ]);
      return { summary, today, overview, insights };
    },
    [period],
    DASHBOARD_REFRESH_MS,
    'The dashboard could not be loaded.'
  );
}

export function useEngineerDashboard() {
  return useDashboardData<EngineerDashboard>((token) => quotationFlowApi.engineerDashboard(token), [], DASHBOARD_REFRESH_MS, 'The counts could not be loaded.');
}

export function useAssignSummary() {
  return useDashboardData<AssignSummary>((token) => technicalOfficeDashboardApi.assignSummary(token), [], DASHBOARD_REFRESH_MS, 'The counts could not be loaded.');
}

export function useTeamFollowUp(scope: FollowUpScope, id: string | null) {
  return useDashboardData<FollowUpPage>((token) => technicalOfficeDashboardApi.followUp(token, scope, id), [scope, id], 60_000, 'The follow-up page could not be loaded.');
}

export function useSalesDashboard() {
  return useDashboardData<SalesDashboard>((token) => technicalOfficeDashboardApi.salesDashboard(token), [], 60_000);
}

export function useCompanyOverview() {
  return useDashboardData<CompanyOverview>((token) => technicalOfficeDashboardApi.companyOverview(token), [], 60_000, 'The overview could not be loaded.');
}

/**
 * A department's home page (R5): the caller's own department section (R13-1: /dashboard/my-department, never the
 * whole-company view) and, for a box department, the first quotations waiting in its box (the box's own list, first
 * page).
 */
export function useDepartmentHome(department: 'costing' | 'procurement' | 'planning' | null, rows: number) {
  return useDashboardData<{ overview: MyDepartmentOverview; waiting: FlowPage | null }>(
    async (token) => {
      const [overview, waiting] = await Promise.all([
        technicalOfficeDashboardApi.myDepartmentOverview(token),
        department ? quotationFlowApi.departmentList(token, department, { page: 1, pageSize: rows }) : Promise.resolve(null),
      ]);
      return { overview, waiting };
    },
    [department, rows],
    60_000,
    'Your work could not be loaded.'
  );
}

/** R13-15: the figures of the new dashboards. */
export function useOfficeManagerFigures(period: StatePeriod) {
  return useDashboardData<OfficeManagerFigures>((token) => dashboardStatesApi.officeManager(token, period), [period], DASHBOARD_REFRESH_MS, 'The new counts could not be loaded.');
}

export function useOfficeEngineerFigures() {
  return useDashboardData<OfficeEngineerFigures>((token) => dashboardStatesApi.officeEngineer(token), [], DASHBOARD_REFRESH_MS, 'The new counts could not be loaded.');
}

export function useSalesStates() {
  return useDashboardData<SalesStates>((token) => dashboardStatesApi.sales(token), [], 60_000, 'The new counts could not be loaded.');
}
