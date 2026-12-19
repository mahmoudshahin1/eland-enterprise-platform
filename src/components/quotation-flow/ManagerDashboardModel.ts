/**
 * Pure helpers of the Technical Office manager's Dashboard page (R3): the rows of the region table
 * (Local, Export with Europe and Africa under it, No region, Total), today's received rings and
 * forecast, the plain words of a figure, and where each click goes (the Incoming page filtered, a
 * follow-up page, or the quotation itself).
 */
import type { AssignSummary, RegionProgress, RegionProgressRow, TodayForecast } from '../../services/technicalOfficeDashboardApiService';
import { MARKET_REGIONS, type ManagerDashboard } from '../../services/quotationFlowApiService';
import type { OverviewPeriod } from '../../domain/technicalOfficeManagerOverview';
import { incomingLink, receivedTodayLink } from '../dashboard/dashboardLinks';
import { ASSIGN_CARDS, type AssignCardDef } from './AssignModel';
import { formatWorkingDaysShort } from '../../utils/plainCounts';

export interface RegionTableRow {
  key: string;
  row: RegionProgressRow;
  /** Europe and Africa sit under Export. */
  indent: boolean;
  /** Export and Total are sums. */
  sum: boolean;
  /** The Incoming page of the region's open work (a sum has none). */
  link: string | null;
}

/** Local, Export (sum) with Export Europe and Export Africa under it, No region when present, Total. */
export function regionTableRows(p: RegionProgress): RegionTableRow[] {
  const of = (r: RegionProgressRow, indent = false): RegionTableRow => ({
    key: r.region ?? 'NONE',
    row: r,
    indent,
    sum: false,
    // The table counts Sales quotations only, so the list it opens is the Sales list of the region.
    link: r.region ? incomingLink('open', { region: r.region, source: 'SALES' }) : null,
  });
  const local = p.rows.filter((r) => r.region === 'LOCAL').map((r) => of(r));
  const exportRows = p.rows.filter((r) => r.region === 'EXPORT_EUROPE' || r.region === 'EXPORT_AFRICA').map((r) => of(r, true));
  const none = p.rows.filter((r) => r.region === null).map((r) => of(r));
  return [
    ...local,
    { key: 'EXPORT', row: p.exportTotal, indent: false, sum: true, link: null },
    ...exportRows,
    ...none,
    { key: 'TOTAL', row: p.total, indent: false, sum: true, link: null },
  ];
}

export interface RegionMeter {
  key: 'LOCAL' | 'EXPORT';
  label: string;
  /** Finished in the period. */
  done: number;
  /** Finished in the period plus open now: what the office had to do. */
  total: number;
  /** The Incoming list (Sales) of the open work it counts (Export spans two regions, so it has none). */
  openLink: string | null;
}

/** Local against Export: finished in the period out of finished plus open now. */
export function regionMeters(p: RegionProgress): RegionMeter[] {
  const local = p.rows.find((r) => r.region === 'LOCAL');
  const meter = (key: RegionMeter['key'], row: RegionProgressRow | undefined, openLink: string | null): RegionMeter => ({
    key,
    label: key === 'LOCAL' ? 'Local' : 'Export',
    done: row?.finished ?? 0,
    total: (row?.finished ?? 0) + (row?.openNow ?? 0),
    openLink,
  });
  return [meter('LOCAL', local, incomingLink('open', { region: 'LOCAL', source: 'SALES' })), meter('EXPORT', p.exportTotal, null)];
}

export const PERIOD_WORDS: Record<OverviewPeriod, string> = { today: 'today', week: 'this week', month: 'this month' };

/** "75%", or a dash when nothing was finished. */
export function percentText(value: number | null): string {
  return value == null ? '—' : `${Math.round(value)}%`;
}

/** Average working days a quotation, or a dash. */
export function workingDaysText(value: number | null): string {
  return value == null ? '—' : formatWorkingDaysShort(value);
}

/** A Dashboard card: its count (Sales and VIP together), the Sales / VIP split, and the Incoming list it opens. */
export function managerCard(def: AssignCardDef, summary: AssignSummary | null): { count: number | null; split: string | null; link: string } {
  const c = summary?.cards[def.view];
  return { count: c ? c.total : null, split: c ? `${c.sales} Sales · ${c.vip} VIP` : null, link: incomingLink(def.view) };
}

export const MANAGER_CARDS = ASSIGN_CARDS;

/** Pressing an engineer opens the Incoming page on their open work. */
export function engineerIncomingLink(userId: string): string {
  return incomingLink('open', { engineer: userId });
}

/** One "Received today" ring: a region's (or all) Sales sends today, new and updates, done and not done. */
export interface ReceivedRing {
  key: string;
  label: string;
  newCount: number;
  updates: number;
  done: number;
  total: number;
  notDone: number;
  /** The Incoming list of those sends (done and not done). */
  link: string;
}

/** Local, Export Europe, Export Africa and Total, from the live counts (sends today, done or not). */
export function receivedRings(today: ManagerDashboard): ReceivedRing[] {
  const ring = (key: string, label: string, newCount: number, updates: number, done: number, region: string | null): ReceivedRing => {
    const total = newCount + updates;
    return { key, label, newCount, updates, done, total, notDone: Math.max(0, total - done), link: receivedTodayLink(region) };
  };
  return [
    ...MARKET_REGIONS.map((r) => {
      const v = today.receivedByRegion[r.value] || { new: 0, updates: 0, done: 0 };
      return ring(r.value, r.label, v.new, v.updates, v.done, r.value);
    }),
    ring('TOTAL', 'Total', today.newToday, today.updatesToday, today.finishedOfReceivedToday, null),
  ];
}

/** What the forecast to 17:00 can say now: not a working day, too early for a pace, or the projection. */
export type ForecastState =
  | { kind: 'off'; text: string }
  | { kind: 'early'; text: string }
  | { kind: 'pace'; pacePerHour: number; finished: number; received: number; leftOpen: number };

export function forecastState(f: TodayForecast): ForecastState {
  if (!f.workingDay) return { kind: 'off', text: 'Not a working day.' };
  if (f.pacePerHour == null) return { kind: 'early', text: 'The pace shows after the first working hour (from 09:00).' };
  return { kind: 'pace', pacePerHour: f.pacePerHour, finished: f.projectedFinishedToday, received: f.receivedToday, leftOpen: f.projectedLeftOpen };
}

/** The Today block's clicks: today's finished work, and today's sends still open. */
export const TODAY_LINKS = {
  doneToday: incomingLink('done_today', { source: 'SALES' }),
  receivedOpen: receivedTodayLink(null, true),
};
