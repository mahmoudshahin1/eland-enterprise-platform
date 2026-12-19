/**
 * The Technical Office manager's Dashboard page (R3): progress per region and each engineer's work and
 * performance over a chosen period (today, this week or this month). Pure functions over rounds and open rows,
 * no database, no React. Working time counts Sunday to Thursday (the rounds carry it already).
 */
import { REGION_LABEL, type QuotationMarketRegion } from './quotationFlow';
import { percent, summarizeRounds, type FinishAction, type FinishedRound } from './technicalOfficeMetrics';

export type OverviewPeriod = 'today' | 'week' | 'month';

export const OVERVIEW_PERIODS: ReadonlyArray<{ value: OverviewPeriod; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
];

export function isOverviewPeriod(value: unknown): value is OverviewPeriod {
  return value === 'today' || value === 'week' || value === 'month';
}

export const OVERVIEW_REGIONS: readonly QuotationMarketRegion[] = ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA'];

/** A finished round with the region of its quotation. */
export interface RegionRound {
  region: QuotationMarketRegion | null;
  finish: FinishAction;
  late: boolean;
}

/** A quotation with the office now: in the box (nobody took it) or being worked on. */
export interface RegionOpen {
  region: QuotationMarketRegion | null;
  inBox: boolean;
}

export interface RegionProgressRow {
  /** null: quotations sent with no region. */
  region: QuotationMarketRegion | null;
  label: string;
  /** Sent to the office in the period (each send counts, a resend too). */
  received: number;
  /** With the office now (in the box, in progress, on hold or at Procurement). */
  openNow: number;
  inBox: number;
  /** Taken by an engineer and not finished yet. */
  working: number;
  /** Rounds finished in the period. */
  finished: number;
  released: number;
  returned: number;
  rejected: number;
  /** Finished in the period within the due working days. */
  onTime: number;
  onTimePct: number | null;
}

export interface RegionProgress {
  rows: RegionProgressRow[];
  /** Export Europe and Export Africa together. */
  exportTotal: RegionProgressRow;
  total: RegionProgressRow;
}

function emptyRow(region: QuotationMarketRegion | null, label: string): RegionProgressRow {
  return { region, label, received: 0, openNow: 0, inBox: 0, working: 0, finished: 0, released: 0, returned: 0, rejected: 0, onTime: 0, onTimePct: null };
}

function sumRows(rows: RegionProgressRow[], label: string): RegionProgressRow {
  const out = emptyRow(null, label);
  for (const r of rows) {
    out.received += r.received;
    out.openNow += r.openNow;
    out.inBox += r.inBox;
    out.working += r.working;
    out.finished += r.finished;
    out.released += r.released;
    out.returned += r.returned;
    out.rejected += r.rejected;
    out.onTime += r.onTime;
  }
  out.onTimePct = percent(out.onTime, out.finished);
  return out;
}

/**
 * Received, open now and finished per region: Local, Export Europe, Export Africa (always listed),
 * then "No region" only when something has none. Export adds Europe and Africa; Total adds every row.
 */
export function regionProgress(input: { arrivals: Array<{ region: QuotationMarketRegion | null }>; open: RegionOpen[]; rounds: RegionRound[] }): RegionProgress {
  const rows = new Map<string, RegionProgressRow>(OVERVIEW_REGIONS.map((r) => [r, emptyRow(r, REGION_LABEL[r])]));
  const rowOf = (region: QuotationMarketRegion | null) => {
    const key = region ?? 'NONE';
    let row = rows.get(key);
    if (!row) {
      row = emptyRow(null, 'No region');
      rows.set(key, row);
    }
    return row;
  };
  for (const a of input.arrivals) rowOf(a.region).received += 1;
  for (const o of input.open) {
    const row = rowOf(o.region);
    row.openNow += 1;
    if (o.inBox) row.inBox += 1;
    else row.working += 1;
  }
  for (const r of input.rounds) {
    const row = rowOf(r.region);
    row.finished += 1;
    if (r.finish === 'release') row.released += 1;
    else if (r.finish === 'return_to_sales') row.returned += 1;
    else row.rejected += 1;
    if (!r.late) row.onTime += 1;
  }
  const list = [...rows.values()];
  for (const r of list) r.onTimePct = percent(r.onTime, r.finished);
  return {
    rows: list,
    exportTotal: sumRows(list.filter((r) => r.region === 'EXPORT_EUROPE' || r.region === 'EXPORT_AFRICA'), 'Export'),
    total: sumRows(list, 'Total'),
  };
}

/** One quotation an engineer holds now, as the Dashboard lists it. */
export interface HeldQuotation {
  inquiryId: string;
  number: string;
  versionNo: number;
  holderUserId: string;
  statusLabel: string;
  /** Technical Office working days of this round. */
  days: number;
  late: boolean;
}

export interface OverviewPerson {
  id: string;
  name: string;
  teamName: string | null;
  marketRegion: QuotationMarketRegion | null;
  isManager: boolean;
}

export interface PerformanceFigures {
  /** Rounds finished in the period (released, returned to Sales or rejected). */
  finished: number;
  released: number;
  /** Average Technical Office working days per quotation finished in the period (hold left out). */
  avgWorkingDays: number | null;
  /** Share of the rounds finished in the period that were finished within the due working days. */
  onTimePct: number | null;
}

export interface EngineerOverviewRow extends OverviewPerson, PerformanceFigures {
  /** Sales quotations held now plus VIP cable requests assigned now. */
  open: number;
  late: number;
  vipOpen: number;
  /** The Sales quotations held now, oldest round first. */
  current: HeldQuotation[];
}

export interface TeamOverviewRow extends PerformanceFigures {
  /** null: the people with no team. */
  region: QuotationMarketRegion | null;
  label: string;
  engineers: number;
  open: number;
  late: number;
}

function figures(rounds: FinishedRound[], cablesOf: (inquiryId: string) => number): PerformanceFigures {
  const s = summarizeRounds(rounds, cablesOf);
  return { finished: s.output.total, released: s.output.released, avgWorkingDays: s.avgWorkingDaysPerQuotation, onTimePct: s.onTimePct };
}

/**
 * One row per engineer: what they hold now and how they did in the period; one row per team and the
 * office total, over the same rounds. A round counts for the engineer who finished it. Managers are
 * listed only when they hold or finished something (they can take work too). The office total's
 * figures are over every round of the period, whoever finished it.
 */
export function engineerOverview(input: {
  people: OverviewPerson[];
  rounds: FinishedRound[];
  held: HeldQuotation[];
  vipOpenOf: (userId: string) => number;
  cablesOf?: (inquiryId: string) => number;
}): { engineers: EngineerOverviewRow[]; teams: TeamOverviewRow[]; total: TeamOverviewRow } {
  const cablesOf = input.cablesOf ?? (() => 1);
  const rows: EngineerOverviewRow[] = input.people.map((p) => {
    const current = input.held.filter((h) => h.holderUserId === p.id).sort((a, b) => b.days - a.days);
    const vipOpen = input.vipOpenOf(p.id);
    return {
      ...p,
      ...figures(
        input.rounds.filter((r) => r.engineerId === p.id),
        cablesOf
      ),
      open: current.length + vipOpen,
      late: current.filter((h) => h.late).length,
      vipOpen,
      current,
    };
  });
  const engineers = rows.filter((r) => !r.isManager || r.open > 0 || r.finished > 0);
  const team = (region: QuotationMarketRegion | null, label: string, members: EngineerOverviewRow[]): TeamOverviewRow => {
    const ids = new Set(members.map((m) => m.id));
    return {
      region,
      label,
      engineers: members.length,
      open: members.reduce((n, m) => n + m.open, 0),
      late: members.reduce((n, m) => n + m.late, 0),
      ...figures(
        input.rounds.filter((r) => r.engineerId && ids.has(r.engineerId)),
        cablesOf
      ),
    };
  };
  const teams = OVERVIEW_REGIONS.map((r) => team(r, REGION_LABEL[r], engineers.filter((e) => e.marketRegion === r)));
  const noTeam = engineers.filter((e) => !e.marketRegion);
  if (noTeam.length) teams.push(team(null, 'No team', noTeam));
  // The whole office counts every round finished in the period, also those finished by someone no
  // longer listed (an administrator, a deactivated engineer), so it matches the regions' Total.
  const total: TeamOverviewRow = {
    region: null,
    label: 'Whole office',
    engineers: engineers.length,
    open: engineers.reduce((n, m) => n + m.open, 0),
    late: engineers.reduce((n, m) => n + m.late, 0),
    ...figures(input.rounds, cablesOf),
  };
  return { engineers, teams, total };
}
