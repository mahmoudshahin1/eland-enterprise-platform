/**
 * Costing done on a Sales quotation that went through the Technical Office: how the engineer's Cutting & Drums
 * (the drum schedule saved on the line) becomes the V2 cutting-length requirements and the drum plan rows.
 * Pure: no database here. The server side is src/server/quotationFlowCostingDone.ts.
 */
import type { CuttingLengthToleranceMode } from './cuttingLengthTolerance';
import type { LineTolerancePercent } from './technicalOfficeLine';

/** One drum line the engineer saved in Cutting & Drums. */
export interface TechnicalDrumRow {
  drumCode: string;
  numberOfDrums: number;
  cuttingLengthM: number;
  /** The + tolerance of this drum (the line tolerance when the row carries none). */
  drumTolerancePercent: number;
}

/** One cutting length of the line: every drum the engineer cut to that length. */
export interface CuttingLengthGroup {
  /** 1 for the longest cutting length, then 2, … (the V2 requirement's sequence on the line). */
  sequenceNo: number;
  nominalLengthM: number;
  requestedDrumCount: number;
  rows: TechnicalDrumRow[];
}

const positive = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};

const percent = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

/**
 * The drum rows of a line's saved drum schedule. A row the engineer left half-filled is a problem, not a row
 * to skip: costing a line with a drum missing would under-cost it.
 */
export function technicalDrumRows(
  drumSchedule: unknown,
  tolerance: LineTolerancePercent
): { rows: TechnicalDrumRow[]; problem: string | null } {
  const schedule = drumSchedule && typeof drumSchedule === 'object' && !Array.isArray(drumSchedule) ? (drumSchedule as Record<string, unknown>) : null;
  const raw = Array.isArray(schedule?.rows) ? (schedule!.rows as unknown[]) : [];
  const rows: TechnicalDrumRow[] = [];
  for (const [i, entry] of raw.entries()) {
    const r = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    const drumCode = String(r.drumCode ?? '').trim();
    const count = positive(r.noOfDrums);
    const length = positive(r.cuttingLengthM);
    if (!drumCode && length === null && count === null) continue;
    if (!drumCode) return { rows: [], problem: `drum line ${i + 1} has no drum` };
    if (length === null) return { rows: [], problem: `drum line ${i + 1} (${drumCode}) has no cutting length` };
    if (count === null || !Number.isInteger(count)) return { rows: [], problem: `drum line ${i + 1} (${drumCode}) needs a whole number of drums` };
    rows.push({
      drumCode,
      numberOfDrums: count,
      cuttingLengthM: length,
      drumTolerancePercent: percent(r.drumTolerancePositivePercent) ?? percent(r.drumTolerancePercent) ?? tolerance.plusPercent,
    });
  }
  return { rows, problem: null };
}

/** The drum rows by cutting length, longest first: one V2 cutting-length requirement each. */
export function groupDrumRowsByCuttingLength(rows: TechnicalDrumRow[]): CuttingLengthGroup[] {
  const byLength = new Map<number, TechnicalDrumRow[]>();
  for (const row of rows) {
    const key = Math.round(row.cuttingLengthM * 1000) / 1000;
    // The row keeps the rounded length too, so the drum plan lines and the requirement they belong to agree.
    byLength.set(key, [...(byLength.get(key) ?? []), { ...row, cuttingLengthM: key }]);
  }
  return [...byLength.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([nominalLengthM, groupRows], i) => ({
      sequenceNo: i + 1,
      nominalLengthM,
      requestedDrumCount: groupRows.reduce((n, r) => n + r.numberOfDrums, 0),
      rows: groupRows,
    }));
}

/** The line tolerance as a V2 cutting-length tolerance: none when both sides are 0, else + / − around the length. */
export function cuttingToleranceOf(tolerance: LineTolerancePercent): {
  toleranceMode: CuttingLengthToleranceMode;
  positiveTolerancePercent: number;
  negativeTolerancePercent: number;
} {
  if (tolerance.plusPercent === 0 && tolerance.minusPercent === 0) {
    return { toleranceMode: 'NONE', positiveTolerancePercent: 0, negativeTolerancePercent: 0 };
  }
  return { toleranceMode: 'SYMMETRIC', positiveTolerancePercent: tolerance.plusPercent, negativeTolerancePercent: tolerance.minusPercent };
}

/** A refusal about the quotation as a whole rather than one of its lines (line number 0). */
export const NO_CABLES_TO_COST = 'This quotation has no cables to cost.';

/**
 * The refusal Costing done answers with: every line that cannot be costed, and why. A refusal with line number 0
 * is about the quotation itself (it has no cables) and is shown as it is, without a line number.
 */
export function costingDoneRefusalMessage(refusals: Array<{ lineNumber: number; reason: string }>): string {
  const whole = refusals.filter((r) => r.lineNumber <= 0).map((r) => r.reason);
  const lines = refusals.filter((r) => r.lineNumber > 0).sort((a, b) => a.lineNumber - b.lineNumber);
  if (lines.length === 0) return whole.join('\n');
  return [...whole, 'Costing done was not saved. These cables cannot be costed yet:', ...lines.map((r) => `Line ${r.lineNumber}: ${r.reason}`)].join('\n');
}
