/**
 * Pure helpers for the Technical Office quotation page: drum totals, the over/under difference against
 * the required length, the TDS (technical offer) count, and how the decision buttons are grouped.
 * No React here, so the rules can be tested on their own.
 */
import type {
  DrumScheduleValue,
  FlowAction,
  QuotationFlowDetail,
  TechnicalLine,
} from '../../services/quotationFlowApiService';

/** One editable row of the cutting-length dialog. Numbers stay strings while the engineer types. */
export interface TechQuoteCuttingRow {
  key: string;
  drumCode: string;
  noOfDrums: string;
  cuttingLengthM: string;
  drumTolerancePercent: string;
}

const toNumber = (v: unknown): number => {
  if (v === null || v === undefined || v === '') return NaN;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
};

/** Metres of cable on one row: drums × cutting length (0 when either is not a number yet). */
export function rowLengthM(row: { noOfDrums: unknown; cuttingLengthM: unknown }): number {
  const drums = toNumber(row.noOfDrums);
  const length = toNumber(row.cuttingLengthM);
  if (!Number.isFinite(drums) || !Number.isFinite(length)) return 0;
  return drums * length;
}

/** Σ drums × cutting length over every row. */
export function scheduleTotalM(rows: Array<{ noOfDrums: unknown; cuttingLengthM: unknown }>): number {
  return rows.reduce((sum, row) => sum + rowLengthM(row), 0);
}

/** Total number of drums over every row. */
export function scheduleDrumCount(rows: Array<{ noOfDrums: unknown }>): number {
  return rows.reduce((sum, row) => {
    const n = toNumber(row.noOfDrums);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

export type LengthDifferenceTone = 'over' | 'under' | 'exact' | 'unknown';

export interface LengthDifference {
  /** total − required, in metres (0 when the required length is unknown). */
  diffM: number;
  tone: LengthDifferenceTone;
  /** "+120 m", "−50 m", "0 m" or "—". */
  label: string;
}

const METRE_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export function formatMetres(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${METRE_FORMAT.format(value)} m`;
}

/**
 * How far the drums are from the required length. Over (+) means more cable than required,
 * under (−) means less. Tiny floating-point noise counts as exact.
 */
export function lengthDifference(totalM: number, requiredM: number | null | undefined): LengthDifference {
  const required = toNumber(requiredM);
  if (!Number.isFinite(required) || required <= 0) return { diffM: 0, tone: 'unknown', label: '—' };
  const raw = totalM - required;
  const diffM = Math.abs(raw) < 0.005 ? 0 : Math.round(raw * 100) / 100;
  if (diffM === 0) return { diffM: 0, tone: 'exact', label: '0 m' };
  if (diffM > 0) return { diffM, tone: 'over', label: `+${METRE_FORMAT.format(diffM)} m` };
  return { diffM, tone: 'under', label: `−${METRE_FORMAT.format(Math.abs(diffM))} m` };
}

export const DIFFERENCE_CLASS: Record<LengthDifferenceTone, string> = {
  over: 'text-[#0050a2]',
  under: 'text-[#f05335]',
  exact: 'text-green-700',
  unknown: 'text-slate-500',
};

export const DIFFERENCE_WORD: Record<LengthDifferenceTone, string> = {
  over: 'over',
  under: 'under',
  exact: 'exact',
  unknown: '',
};

let rowSeq = 0;
export function newCuttingRowKey(): string {
  rowSeq += 1;
  return `row-${Date.now().toString(36)}-${rowSeq}`;
}

const asText = (v: unknown): string => (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v));

/** The dialog's rows from a saved schedule (empty when there is none). */
export function rowsFromSchedule(schedule: DrumScheduleValue | null | undefined): TechQuoteCuttingRow[] {
  if (!schedule || !Array.isArray(schedule.rows)) return [];
  return schedule.rows.map((r) => ({
    key: newCuttingRowKey(),
    drumCode: asText(r.drumCode),
    noOfDrums: asText(r.noOfDrums),
    cuttingLengthM: asText(r.cuttingLengthM),
    drumTolerancePercent: asText(r.drumTolerancePercent ?? 0),
  }));
}

/** A blank row; the tolerance starts from the cable tolerance. */
export function blankCuttingRow(tolerancePercent: number | string = 0): TechQuoteCuttingRow {
  return { key: newCuttingRowKey(), drumCode: '', noOfDrums: '1', cuttingLengthM: '', drumTolerancePercent: asText(tolerancePercent) || '0' };
}

/** What is wrong with the rows, in one sentence, or null when they can be saved. */
export function cuttingRowsProblem(rows: TechQuoteCuttingRow[], cableTolerancePercent: string | number): string | null {
  const tol = toNumber(cableTolerancePercent);
  if (!Number.isFinite(tol) || tol < 0) return 'The cable tolerance must be zero or more.';
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const n = i + 1;
    if (!r.drumCode.trim()) return `Row ${n}: choose a drum code.`;
    const drums = toNumber(r.noOfDrums);
    if (!Number.isFinite(drums) || drums <= 0 || !Number.isInteger(drums)) return `Row ${n}: the number of drums must be a whole number above zero.`;
    const length = toNumber(r.cuttingLengthM);
    if (!Number.isFinite(length) || length <= 0) return `Row ${n}: the cutting length must be more than zero.`;
    const rowTol = toNumber(r.drumTolerancePercent);
    if (!Number.isFinite(rowTol) || rowTol < 0) return `Row ${n}: the tolerance must be zero or more.`;
  }
  return null;
}

/** The schedule written by Save: the manual rows, or null to clear the drums when there are none. */
export function manualScheduleFromRows(rows: TechQuoteCuttingRow[], cableTolerancePercent: string | number): DrumScheduleValue | null {
  if (!rows.length) return null;
  return {
    cableTolerancePercent: toNumber(cableTolerancePercent),
    rows: rows.map((r) => ({
      drumCode: r.drumCode.trim(),
      noOfDrums: toNumber(r.noOfDrums),
      cuttingLengthM: toNumber(r.cuttingLengthM),
      drumTolerancePercent: toNumber(r.drumTolerancePercent),
    })),
    source: 'MANUAL',
  };
}

/** Short text for the grid: "3 drums · 1,500 m" or "Not set". */
export function cuttingSummary(schedule: DrumScheduleValue | null | undefined): string {
  if (!schedule || !Array.isArray(schedule.rows) || schedule.rows.length === 0) return 'Not set';
  const drums = scheduleDrumCount(schedule.rows);
  return `${METRE_FORMAT.format(drums)} drum${drums === 1 ? '' : 's'} · ${formatMetres(scheduleTotalM(schedule.rows))}`;
}

export interface TdsProgress {
  done: number;
  total: number;
  complete: boolean;
}

/** Release needs a technical offer (TDS) on every cable, and at least one cable. */
export function tdsProgress(lines: Array<Pick<TechnicalLine, 'technicalOffer'>>): TdsProgress {
  const total = lines.length;
  const done = lines.filter((l) => Boolean(l.technicalOffer)).length;
  return { done, total, complete: total > 0 && done === total };
}

export function releaseBlockedReason(progress: TdsProgress): string | null {
  if (progress.total === 0) return 'Add at least one cable before you release.';
  if (!progress.complete) return `Upload the technical offer (TDS) for every cable first: ${progress.done} of ${progress.total} done.`;
  return null;
}

/** The decisions the Technical Office page shows, in the order they appear. */
export const TECH_QUOTE_ACTIONS: FlowAction[] = [
  'take',
  'resume',
  'release',
  'assign',
  'delegate',
  'return_to_box',
  'hold',
  'send_to_procurement',
  'return_to_sales',
  'reject',
];

/** These run with one click; everything else opens the action dialog (Return to box needs a reason). */
export const ONE_CLICK_ACTIONS: ReadonlySet<FlowAction> = new Set<FlowAction>(['take', 'resume']);

export interface DecisionGroups {
  primary: FlowAction | null;
  secondary: FlowAction[];
  reject: boolean;
}

/**
 * Groups the server's availableActions into the buttons: one primary (Take first, then Resume, then
 * Release), the rest secondary, and Reject on its own. Actions the page does not handle are left out.
 */
export function groupDecisions(available: FlowAction[]): DecisionGroups {
  const allowed = TECH_QUOTE_ACTIONS.filter((a) => available.includes(a));
  const primary = (['take', 'resume', 'release'] as FlowAction[]).find((a) => allowed.includes(a)) ?? null;
  return {
    primary,
    secondary: allowed.filter((a) => a !== primary && a !== 'reject'),
    reject: allowed.includes('reject'),
  };
}

/** The current version to point to from an earlier one, if the server lists it. */
export function currentVersionOf(detail: Pick<QuotationFlowDetail, 'inquiryId' | 'isCurrent' | 'versions'>) {
  if (detail.isCurrent) return null;
  return detail.versions.find((v) => v.isCurrent && v.id !== detail.inquiryId) ?? null;
}

export function displayValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  return String(v);
}
