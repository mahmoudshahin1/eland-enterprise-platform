/**
 * Rules of the Technical Office Cutting & Drums popup, which edits the drums with the Eland (VIP) drum
 * panel: the panel's rows from a saved line, the schedule saved back on the line, and whether the drums
 * are the ones the automatic choice made. No React here.
 */
import type { DrumScheduleRow } from '../common/DrumCuttingScheduleTable';
import type { DrumScheduleValue, TechnicalLine } from '../../services/quotationFlowApiService';
import type { LineTolerancePercent } from '../../domain/technicalOfficeLine';
import { approvedDrumRows, type ApprovedDrumSuggestion } from '../../domain/approvedCableDrum';

const num = (v: unknown): number => {
  if (v === null || v === undefined || v === '') return NaN;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
};

let rowSeq = 0;
const rowId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(rowSeq += 1)}`;

/** An empty drum line carrying the line tolerance. */
export function blankPanelRow(tolerance: LineTolerancePercent): DrumScheduleRow {
  return {
    id: rowId('tq-new'),
    drumCode: '',
    noOfDrums: 1,
    cuttingLengthM: '',
    drumTolerancePercent: String(tolerance.plusPercent),
    drumTolerancePositivePercent: String(tolerance.plusPercent),
    drumToleranceNegativePercent: String(tolerance.minusPercent),
  };
}

/** R13-14.6: the drum lines suggested from the cable's approved drum for the required length, with the line tolerance. */
export function approvedPanelRows(suggestion: ApprovedDrumSuggestion, requiredM: number | null, tolerance: LineTolerancePercent): DrumScheduleRow[] {
  return approvedDrumRows(suggestion, requiredM).map((r) => ({ ...blankPanelRow(tolerance), drumCode: r.drumCode, noOfDrums: r.noOfDrums, cuttingLengthM: r.cuttingLengthM }));
}

/** The saved drums of a line as the panel's rows; a line with no drums starts with none. */
export function panelRowsFromLine(line: Pick<TechnicalLine, 'id' | 'drumSchedule'>): DrumScheduleRow[] {
  return (line.drumSchedule?.rows ?? []).map((r, i) => ({
    id: `tq-${line.id}-${i + 1}`,
    drumCode: r.drumCode,
    noOfDrums: num(r.noOfDrums),
    cuttingLengthM: num(r.cuttingLengthM),
    drumTolerancePercent: r.drumTolerancePositivePercent ?? r.drumTolerancePercent,
    drumTolerancePositivePercent: r.drumTolerancePositivePercent ?? r.drumTolerancePercent,
    drumToleranceNegativePercent: r.drumToleranceNegativePercent ?? r.drumTolerancePercent,
  }));
}

/** What makes a drum line: the parts its completeness and its signature are read from. */
type DrumLineParts = Pick<DrumScheduleRow, 'drumCode' | 'noOfDrums' | 'cuttingLengthM'>;

const isBlank = (r: DrumScheduleRow) => !String(r.drumCode || '').trim() && !(num(r.cuttingLengthM) > 0);
const isComplete = (r: DrumLineParts) => Boolean(String(r.drumCode || '').trim()) && Number.isInteger(num(r.noOfDrums)) && num(r.noOfDrums) > 0 && num(r.cuttingLengthM) > 0;

/** True when at least one drum line has a drum, a whole number of drums and a cutting length. */
export function hasCompleteRow(rows: DrumScheduleRow[]): boolean {
  return rows.some(isComplete);
}

/** A line with something typed or chosen on it (a new line counts one drum) that is not yet a whole drum line. */
export function hasHalfFilledRow(rows: DrumScheduleRow[]): boolean {
  return rows.some((r) => !isComplete(r) && (Boolean(String(r.drumCode || '').trim()) || String(r.cuttingLengthM ?? '') !== '' || String(r.noOfDrums) !== '1'));
}

/** What stops Save: a half-filled drum line. Empty lines are left out. */
export function panelRowsProblem(rows: DrumScheduleRow[]): string | null {
  for (const [i, r] of rows.entries()) {
    if (isBlank(r) || isComplete(r)) continue;
    if (!String(r.drumCode || '').trim()) return `Drum line ${i + 1}: choose a drum.`;
    if (!(num(r.cuttingLengthM) > 0)) return `Drum line ${i + 1}: enter the cutting length.`;
    return `Drum line ${i + 1}: the number of drums must be a whole number above zero.`;
  }
  return null;
}

/** Drums, counts and lengths only: the same drums give the same signature whatever their tolerance. */
export function drumRowsSignature(rows: DrumLineParts[]): string {
  return rows
    .filter(isComplete)
    .map((r) => `${String(r.drumCode).trim()}x${num(r.noOfDrums)}@${num(r.cuttingLengthM)}`)
    .join('|');
}

/** The + and − tolerance of every drum line: what the drum signature leaves out, so that applying the line's tolerance counts as a change. */
export function drumToleranceSignature(rows: DrumScheduleRow[]): string {
  return rows
    .filter(isComplete)
    .map((r) => `${num(r.drumTolerancePositivePercent ?? r.drumTolerancePercent)}/${num(r.drumToleranceNegativePercent ?? r.drumTolerancePercent)}`)
    .join('|');
}

/**
 * The schedule saved on the line, every drum line with the line tolerance. AUTO when the drums are
 * exactly what the automatic choice made (Recalculate may then update them), else MANUAL. Null when no
 * drum line is complete.
 */
export function scheduleFromPanelRows(
  rows: DrumScheduleRow[],
  tolerance: LineTolerancePercent,
  automaticSignature: string | null
): DrumScheduleValue | null {
  const complete = rows.filter(isComplete);
  if (complete.length === 0) return null;
  const source = automaticSignature !== null && drumRowsSignature(rows) === automaticSignature ? 'AUTO' : 'MANUAL';
  return {
    cableTolerancePercent: tolerance.plusPercent,
    source,
    rows: complete.map((r) => ({
      drumCode: String(r.drumCode).trim(),
      noOfDrums: num(r.noOfDrums),
      cuttingLengthM: num(r.cuttingLengthM),
      drumTolerancePercent: tolerance.plusPercent,
      drumTolerancePositivePercent: tolerance.plusPercent,
      drumToleranceNegativePercent: tolerance.minusPercent,
    })),
  };
}

/** Diameter and weight the drum panel works with, and a note when they are estimated or missing. */
export function panelEngineering(line: Pick<TechnicalLine, 'diameterMm' | 'weightKgPerKm' | 'engineering'>): {
  diameterMm: number;
  weightKgPerKm: number;
  note: string | null;
} {
  const e = line.engineering;
  const diameterMm = num(e?.diameterMm ?? line.diameterMm);
  const weightKgPerKm = num(e?.weightKgPerKm ?? line.weightKgPerKm);
  const d = diameterMm > 0 ? diameterMm : 0;
  const w = weightKgPerKm > 0 ? weightKgPerKm : 0;
  let note: string | null = null;
  if (!d || !w) note = 'This cable has no diameter or weight yet, so drums cannot be chosen for it. Add them to the cable, or set the drums by hand.';
  else if (e?.source === 'ESTIMATE') note = 'Diameter and weight are estimated from the cable description. Check the drums before you save.';
  else if (e?.source === 'LINE') note = 'Diameter and weight come from this cable (it is not in the Cable Master).';
  return { diameterMm: d, weightKgPerKm: w, note };
}
