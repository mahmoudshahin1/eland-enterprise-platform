/**
 * Summary strip numbers of a drum cutting schedule (pure): scheduled length, drum count, cable net weight,
 * gross weight (cable + empty drums) and the quantity variance against the required length and its tolerance.
 */

export interface DrumScheduleSummaryRow {
  drumCode?: string | null;
  noOfDrums?: number | string | null;
  cuttingLengthM?: number | string | null;
}

export interface DrumScheduleSummaryDrum {
  drumCode: string;
  emptyDrumNetWeightKg?: number | null;
}

export interface LineTolerance {
  plusPercent: number | null;
  minusPercent: number | null;
}

export interface DrumScheduleSummary {
  scheduledM: number;
  totalDrums: number;
  /** Cable weight only (kg); null when the cable weight per km is unknown. */
  netWeightKg: number | null;
  /** Cable + empty drums (kg); null only when the cable weight per km is unknown. */
  grossWeightKg: number | null;
  /**
   * rc7: true when at least one drum had no empty weight in Drum Master and the container-study tare
   * (ENERGYA_DRUM_SPECS_LOOKUP / 0.15 kg per mm flange) was used instead — the same tare the container study loads.
   */
  grossWeightEstimated: boolean;
  requiredM: number | null;
  varianceM: number | null;
  variancePercent: number | null;
  /** True / false against the line tolerance; null when there is nothing to compare. */
  withinTolerance: boolean | null;
}

import { resolveDrumMasterPhysicalDimensions } from './energyaCertifiedContainerStudyEngine';

const positive = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function summarizeDrumSchedule(input: {
  rows: readonly DrumScheduleSummaryRow[];
  drums: readonly DrumScheduleSummaryDrum[];
  approxWeightKgKm: number;
  requiredM: number | null;
  tolerance?: LineTolerance | null;
}): DrumScheduleSummary {
  let scheduledM = 0;
  let totalDrums = 0;
  let emptyWeightKg = 0;
  let emptyWeightEstimated = false;
  for (const row of input.rows) {
    const count = positive(row.noOfDrums);
    const cut = positive(row.cuttingLengthM);
    if (!count || !cut) continue;
    scheduledM += count * cut;
    totalDrums += count;
    const code = String(row.drumCode || '').trim();
    const drum = code ? input.drums.find((d) => d.drumCode === code) : undefined;
    const empty = Number(drum?.emptyDrumNetWeightKg);
    if (drum && Number.isFinite(empty) && empty > 0) emptyWeightKg += empty * count;
    else {
      // Same tare the container study uses, so the schedule and the container load agree.
      emptyWeightKg += resolveDrumMasterPhysicalDimensions(code || 'EWD1700-10').tareWeightKg * count;
      emptyWeightEstimated = true;
    }
  }
  const netWeightKg = input.approxWeightKgKm > 0 ? (scheduledM / 1000) * input.approxWeightKgKm : null;
  const grossWeightKg = netWeightKg != null && totalDrums > 0 ? netWeightKg + emptyWeightKg : null;
  const requiredM = input.requiredM != null && input.requiredM > 0 ? input.requiredM : null;
  const varianceM = requiredM != null && scheduledM > 0 ? scheduledM - requiredM : null;
  const variancePercent = varianceM != null && requiredM ? (varianceM / requiredM) * 100 : null;
  let withinTolerance: boolean | null = null;
  if (variancePercent != null) {
    const plus = input.tolerance?.plusPercent ?? 0;
    const minus = input.tolerance?.minusPercent ?? plus;
    withinTolerance = variancePercent <= plus + 1e-9 && variancePercent >= -minus - 1e-9;
  }
  return { scheduledM, totalDrums, netWeightKg, grossWeightKg, grossWeightEstimated: grossWeightKg != null && emptyWeightEstimated, requiredM, varianceM, variancePercent, withinTolerance };
}

/** Line tolerance: + is the stored cable tolerance, − is kept in the configuration payload (defaults to +). */
export function resolveLineTolerance(line: {
  cableTolerancePercent?: number | string | null;
  configurationPayload?: Record<string, unknown> | null;
}): LineTolerance {
  const plusRaw = Number(line.cableTolerancePercent);
  const plusPercent = line.cableTolerancePercent != null && line.cableTolerancePercent !== '' && Number.isFinite(plusRaw) && plusRaw >= 0 ? plusRaw : null;
  const minusStored = line.configurationPayload?.cableToleranceNegativePercent;
  const minusRaw = Number(minusStored);
  const minusPercent = minusStored != null && minusStored !== '' && Number.isFinite(minusRaw) && minusRaw >= 0 ? minusRaw : plusPercent;
  return { plusPercent, minusPercent };
}

export function formatLineTolerance(tolerance: LineTolerance): string {
  const { plusPercent, minusPercent } = tolerance;
  if (plusPercent == null && minusPercent == null) return '—';
  if (plusPercent === minusPercent) return `±${plusPercent}%`;
  return `+${plusPercent ?? 0}% / −${minusPercent ?? 0}%`;
}

/**
 * Phase 6: the line tolerance set outside the drum modal (Cables & Requirements) is the drum
 * tolerance of every drum line. It is fixed while it is set there, so a drum line can't drift from it.
 * A line with no tolerance set (both sides empty) leaves the drum lines as they are and editable.
 */
export function lineToleranceLocksDrumTolerance(tolerance: LineTolerance | null | undefined): boolean {
  return tolerance != null && (tolerance.plusPercent != null || tolerance.minusPercent != null);
}

/** True when a stored drum tolerance holds the same number ("4.0" and 4 match; an empty value never does). */
function sameTolerance(value: number | string | undefined | null, expected: string): boolean {
  if (value === undefined || value === null || String(value).trim() === '') return false;
  return Number(value) === Number(expected);
}

export function applyLineToleranceToDrumRows<
  T extends {
    drumTolerancePercent: number | string;
    drumTolerancePositivePercent?: number | string;
    drumToleranceNegativePercent?: number | string;
  },
>(rows: T[], tolerance: LineTolerance | null | undefined): T[] {
  if (!lineToleranceLocksDrumTolerance(tolerance)) return rows;
  // A missing + side reads as 0, as formatLineTolerance shows it.
  const plus = String(tolerance!.plusPercent ?? 0);
  const minus = String(tolerance!.minusPercent ?? tolerance!.plusPercent ?? 0);
  let changed = false;
  const next = rows.map((row) => {
    if (
      sameTolerance(row.drumTolerancePercent, plus) &&
      // A missing side reads as the single drum tolerance, as the saved plan's signature reads it.
      sameTolerance(row.drumTolerancePositivePercent ?? row.drumTolerancePercent, plus) &&
      sameTolerance(row.drumToleranceNegativePercent ?? row.drumTolerancePercent, minus)
    ) {
      return row;
    }
    changed = true;
    return { ...row, drumTolerancePercent: plus, drumTolerancePositivePercent: plus, drumToleranceNegativePercent: minus };
  });
  return changed ? next : rows;
}

/** Whether two sets of drum lines say the same: per line the drum, the number of drums and the cutting length. */
export function sameDrumEntries(
  a: ReadonlyArray<{ drumCode?: string; noOfDrums: number | string; cuttingLengthM: number | string }>,
  b: ReadonlyArray<{ drumCode?: string; noOfDrums: number | string; cuttingLengthM: number | string }>
): boolean {
  const entries = (rows: typeof a) => rows.map((r) => `${r.drumCode ?? ''}|${r.noOfDrums}|${r.cuttingLengthM}`).join(';');
  return entries(a) === entries(b);
}
