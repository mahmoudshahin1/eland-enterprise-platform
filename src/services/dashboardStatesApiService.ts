/** The read-only figures of the new dashboards (R13-15). Each count is worked out on the server and is the size of the list it opens. */
import { httpClient } from '../api/httpClient';
import type { DayColumn, EngineerToday, OfficeListKey, OfficeMovesDay, OfficeMovesOut, StatePeriod } from '../domain/dashboardStates';

const BASE = '/api/quotation-flow';

export interface StateCounts {
  finished: number;
  pending: number;
  late: number;
  /** Pending and Late together. */
  open: number;
  /** Inside Pending. */
  onHold: number;
}

/** One quotation on a dashboard; ages are milliseconds. */
export interface DashboardWorkRow {
  inquiryId: string;
  number: string;
  versionNo: number;
  customerName: string;
  toStatus: string;
  statusLabel: string;
  holderUserId: string | null;
  holderName: string | null;
  marketRegion: string | null;
  urgent: boolean;
  ageMs: number;
  workingDays: number;
  dueWorkingDays: number;
  late: boolean;
}

export interface WorkColumn {
  key: DayColumn;
  label: string;
  count: number;
  rows: DashboardWorkRow[];
}

export interface OfficeManagerFigures {
  generatedAt: string;
  period: StatePeriod;
  states: StateCounts & { onHoldPastLimit: number };
  left: { atProcurement: number; released: number; returned: number };
  needs: Array<{ key: OfficeListKey; label: string; detail: string; count: number; rows: DashboardWorkRow[] }>;
  days: WorkColumn[];
  engineers: Array<EngineerToday & { id: string; name: string; teamName: string | null }>;
  nobodyYet: number;
  office: EngineerToday;
  moves: { days: OfficeMovesDay[]; cameIn: number; wentOut: number; out: OfficeMovesOut };
  withTheOffice: number;
}

export interface OfficeEngineerFigures {
  generatedAt: string;
  states: StateCounts & { onHoldPastLimit: number };
  finishedThisWeek: number;
  inBox: number;
  boxLate: number;
  mine: DashboardWorkRow[];
  days: WorkColumn[];
}

export interface SalesStates {
  generatedAt: string;
  scope: 'mine' | 'team';
  noRegionAssigned: boolean;
  states: StateCounts;
}

export const dashboardStatesApi = {
  officeManager: (token: string, period: StatePeriod) => httpClient.get<OfficeManagerFigures>(`${BASE}/technical-office/manager-states?period=${period}`, { token }),
  officeEngineer: (token: string) => httpClient.get<OfficeEngineerFigures>(`${BASE}/technical-office/engineer-states`, { token }),
  sales: (token: string) => httpClient.get<SalesStates>(`${BASE}/sales/states`, { token }),
};
