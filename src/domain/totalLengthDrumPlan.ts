/**
 * "Total Length First" drum planning helpers (pure, no UI).
 *
 * The customer enters the total required cable length; automatic optimization
 * (optimizeDrumPlan with the total and no requestedDrumCount) splits it across drums.
 * Switching to manual keeps the generated rows; the manual schedule must still add up
 * to the entered total. Drum tolerance stays per row (per cut), as stored today.
 */

export interface TotalLengthScheduleRow {
  id: string;
  drumCode: string;
  noOfDrums: number | string;
  cuttingLengthM: number | string;
  drumTolerancePercent: number | string;
  drumTolerancePositivePercent?: number | string;
  drumToleranceNegativePercent?: number | string;
}

export interface TotalLengthPlanLine {
  drumCode: string;
  numberOfDrums: number;
  cuttingLengthM: number;
}

/** Positive finite length in metres, or null for empty / zero / invalid input. */
export function parsePositiveLengthM(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim().replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Sum of drums × cutting length across rows (invalid cells count as 0). */
export function scheduleTotalLengthM(rows: Array<Pick<TotalLengthScheduleRow, 'noOfDrums' | 'cuttingLengthM'>>): number {
  return rows.reduce((acc, row) => {
    const drums = Number(row.noOfDrums);
    const cut = Number(row.cuttingLengthM);
    if (!Number.isFinite(drums) || !Number.isFinite(cut) || drums <= 0 || cut <= 0) return acc;
    return acc + drums * cut;
  }, 0);
}

export type TotalLengthCheck =
  | { status: 'NO_TARGET' }
  | { status: 'MATCH'; targetM: number; allocatedM: number }
  | { status: 'SHORT' | 'OVER'; targetM: number; allocatedM: number; differenceM: number };

/** Compares the schedule against the entered total (only when a total was entered). */
export function checkScheduleAgainstTotal(
  rows: Array<Pick<TotalLengthScheduleRow, 'noOfDrums' | 'cuttingLengthM'>>,
  targetM: number | null
): TotalLengthCheck {
  if (targetM == null) return { status: 'NO_TARGET' };
  const allocatedM = scheduleTotalLengthM(rows);
  const diff = Math.round((allocatedM - targetM) * 1000) / 1000;
  if (Math.abs(diff) < 0.001) return { status: 'MATCH', targetM, allocatedM };
  return { status: diff < 0 ? 'SHORT' : 'OVER', targetM, allocatedM, differenceM: Math.abs(diff) };
}

/** Metres still to allocate: positive = short, negative = over, 0 = matches (rounded to 1 mm like checkScheduleAgainstTotal). */
export function remainingLengthM(
  rows: Array<Pick<TotalLengthScheduleRow, 'noOfDrums' | 'cuttingLengthM'>>,
  requiredM: number | null
): number | null {
  if (requiredM == null) return null;
  const diff = Math.round((requiredM - scheduleTotalLengthM(rows)) * 1000) / 1000;
  return Math.abs(diff) < 0.001 ? 0 : diff;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The last row that carries a real cut (drums > 0 and cutting > 0), or -1. */
function lastCutRowIndex(rows: TotalLengthScheduleRow[]): number {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (Number(rows[i].noOfDrums) > 0 && Number(rows[i].cuttingLengthM) > 0) return i;
  }
  return -1;
}

/** Capacity limits the reconcile action must respect (all optional; unknown means no limit). */
export interface ReconcileLimits {
  /** Longest single-drum cut the cable allows over all drums (the "Cable Engineering Limit"). */
  maxSingleDrumM?: number | null;
  /** Longest cut a specific drum can carry. */
  drumMaxUsableM?: (drumCode: string) => number | null;
}

/**
 * Closes the gap between the schedule and the required total:
 * - short: the last single-drum row is extended only when the new cut stays within the cable limit and that
 *   drum's capacity; otherwise one-drum rows with NO drum selected take the rest (split evenly so each stays
 *   within the cable limit; the user then picks a drum that fits);
 * - over: the last single-drum row is shortened (only if it stays above 0).
 * Returns null when nothing can be done (no target, already matching, or no safe row to change).
 */
export function applyRemainingToLastRow(
  rows: TotalLengthScheduleRow[],
  requiredM: number | null,
  makeId: () => string,
  limits: ReconcileLimits = {}
): TotalLengthScheduleRow[] | null {
  const remaining = remainingLengthM(rows, requiredM);
  if (remaining == null || remaining === 0) return null;
  const index = lastCutRowIndex(rows);
  if (index < 0) return null;
  const last = rows[index];
  const drums = Number(last.noOfDrums);
  const cut = Number(last.cuttingLengthM);
  if (remaining < 0) {
    if (drums === 1 && cut + remaining > 0) {
      return rows.map((row, i) => (i === index ? { ...row, cuttingLengthM: round3(cut + remaining) } : row));
    }
    return null;
  }
  const cable = limits.maxSingleDrumM != null && limits.maxSingleDrumM > 0 ? limits.maxSingleDrumM : Infinity;
  const drumMax = last.drumCode ? limits.drumMaxUsableM?.(last.drumCode) ?? null : null;
  const rowCap = Math.min(cable, drumMax != null && drumMax > 0 ? drumMax : Infinity);
  if (drums === 1 && cut + remaining <= rowCap) {
    return rows.map((row, i) => (i === index ? { ...row, cuttingLengthM: round3(cut + remaining) } : row));
  }
  const count = Number.isFinite(cable) ? Math.max(1, Math.ceil(remaining / cable)) : 1;
  const each = round3(remaining / count);
  const added: TotalLengthScheduleRow[] = Array.from({ length: count }, (_, i) => ({
    ...last,
    id: makeId(),
    drumCode: '',
    noOfDrums: 1,
    cuttingLengthM: i === count - 1 ? round3(remaining - each * (count - 1)) : each,
  }));
  return [...rows.slice(0, index + 1), ...added, ...rows.slice(index + 1)];
}

/**
 * Turns an automatic plan into editable manual rows (one row per plan line).
 * Tolerance starts at 0 per row; the user can adjust it per cut afterwards.
 */
export function scheduleRowsFromPlanLines(
  lines: TotalLengthPlanLine[],
  makeId: (index: number) => string
): TotalLengthScheduleRow[] {
  return lines
    .filter((line) => line.numberOfDrums > 0 && line.cuttingLengthM > 0)
    .map((line, index) => ({
      id: makeId(index),
      drumCode: line.drumCode,
      noOfDrums: line.numberOfDrums,
      cuttingLengthM: line.cuttingLengthM,
      drumTolerancePercent: 0,
      drumTolerancePositivePercent: 0,
      drumToleranceNegativePercent: 0,
    }));
}

export interface DrumDimensionFilter {
  flange?: string;
  barrel?: string;
  innerWidth?: string;
  outerWidth?: string;
}

export interface DrumWithDimensions {
  flange: number;
  barrel: number;
  innerWidth: number;
  outerWidth?: number | null;
}

/** True when no dimension filter value is entered. */
export function isDrumDimensionFilterEmpty(filter: DrumDimensionFilter): boolean {
  return !Object.values(filter).some((v) => parsePositiveLengthM(v) != null);
}

/** Exact match (mm) on every entered dimension; empty fields are ignored. */
export function drumMatchesDimensions(drum: DrumWithDimensions, filter: DrumDimensionFilter): boolean {
  const checks: Array<[number | null | undefined, string | undefined]> = [
    [drum.flange, filter.flange],
    [drum.barrel, filter.barrel],
    [drum.innerWidth, filter.innerWidth],
    [drum.outerWidth, filter.outerWidth],
  ];
  return checks.every(([actual, wanted]) => {
    const target = parsePositiveLengthM(wanted);
    if (target == null) return true;
    return actual != null && Math.abs(Number(actual) - target) < 0.5;
  });
}
