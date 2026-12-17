/**
 * Rules for one cable line on the Technical Office quotation page that the server and the page share:
 * the line's tolerance (+ / −, 1 % when nobody set it) and the cable's diameter and weight the drum
 * engine and the container study need (Cable Master first, then what the line itself carries, then an
 * estimate from the description). No React and no database here.
 */
import { constructionFromLine, estimateCableGeometry } from './cableGeometryEstimate';

/** The tolerance a line has when nobody set one: the same 1 % the drum engine falls back to. */
export const DEFAULT_LINE_TOLERANCE_PERCENT = 1;

export interface LineTolerancePercent {
  plusPercent: number;
  minusPercent: number;
}

const percent = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

/**
 * The tolerance of a line: + is the line's cableTolerancePercent, − rides on its configuration payload
 * (the same place the Eland Cables & Requirements table keeps it). A missing − takes the +; a line with
 * neither takes 1 %.
 */
export function effectiveLineTolerance(line: {
  cableTolerancePercent?: unknown;
  cableToleranceNegativePercent?: unknown;
  configurationPayload?: unknown;
}): LineTolerancePercent {
  const payload = line.configurationPayload && typeof line.configurationPayload === 'object' ? (line.configurationPayload as Record<string, unknown>) : {};
  const plus = percent(line.cableTolerancePercent);
  const minus = percent(line.cableToleranceNegativePercent !== undefined ? line.cableToleranceNegativePercent : payload.cableToleranceNegativePercent);
  const plusPercent = plus ?? minus ?? DEFAULT_LINE_TOLERANCE_PERCENT;
  return { plusPercent, minusPercent: minus ?? plusPercent };
}

/** The − tolerance stored on a line's configuration payload, or null. */
export function storedNegativeTolerance(configurationPayload: unknown): number | null {
  if (!configurationPayload || typeof configurationPayload !== 'object') return null;
  return percent((configurationPayload as Record<string, unknown>).cableToleranceNegativePercent);
}

/** Checks a tolerance the engineer typed: null clears it, otherwise 0 to 100 %. */
export function parseTolerancePercentInput(value: unknown, label: string): { ok: true; value: number | null } | { ok: false; message: string } {
  if (value === null || value === '') return { ok: true, value: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) return { ok: false, message: `${label} must be between 0 and 100 %.` };
  return { ok: true, value: n };
}

interface ScheduleRowLike {
  drumTolerancePercent?: unknown;
  drumTolerancePositivePercent?: unknown;
  drumToleranceNegativePercent?: unknown;
  [key: string]: unknown;
}

/**
 * A saved drum schedule follows the line tolerance: its cable tolerance and every drum row's + / −.
 * Returns the same object when nothing changes, so a save is skipped.
 */
export function scheduleWithLineTolerance<T extends { cableTolerancePercent?: unknown; rows?: unknown }>(schedule: T, tolerance: LineTolerancePercent): T {
  const rows = Array.isArray(schedule.rows) ? (schedule.rows as ScheduleRowLike[]) : [];
  const same = (a: unknown, b: number) => a !== undefined && a !== null && a !== '' && Number(a) === b;
  const rowsMatch = rows.every(
    (r) =>
      same(r.drumTolerancePositivePercent ?? r.drumTolerancePercent, tolerance.plusPercent) &&
      same(r.drumToleranceNegativePercent ?? r.drumTolerancePercent, tolerance.minusPercent)
  );
  if (same(schedule.cableTolerancePercent, tolerance.plusPercent) && rowsMatch) return schedule;
  return {
    ...schedule,
    cableTolerancePercent: tolerance.plusPercent,
    rows: rows.map((r) => ({
      ...r,
      drumTolerancePercent: tolerance.plusPercent,
      drumTolerancePositivePercent: tolerance.plusPercent,
      drumToleranceNegativePercent: tolerance.minusPercent,
    })),
  };
}

export type LineEngineeringSource = 'CABLE_MASTER' | 'LINE' | 'ESTIMATE';

export interface LineEngineering {
  diameterMm: number | null;
  weightKgPerKm: number | null;
  /** Where each figure came from; ESTIMATE when one of them is worked out from the description. */
  source: LineEngineeringSource | null;
}

const positive = (value: unknown): number | null => {
  const n = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

/** Diameter and weight a custom cable carries on its configuration payload (the keys Eland lines use too). */
export function payloadEngineering(configurationPayload: unknown): { diameterMm: number | null; weightKgPerKm: number | null } {
  const p = configurationPayload && typeof configurationPayload === 'object' ? (configurationPayload as Record<string, unknown>) : {};
  return {
    diameterMm: positive(p.outerDiameterMm ?? p.cableDiameterMm ?? p.diameterMm ?? p.diameter ?? p.estimatedDiameterMm),
    weightKgPerKm: positive(p.approxWeightKgKm ?? p.weightKgKm ?? p.weightKgPerKm ?? p.weight),
  };
}

/**
 * Diameter and weight for drums and containers: the Cable Master's, else what the line carries (a cable
 * built or designed by the engineer), else an estimate from the cable's description. Null when unknown.
 */
export function technicalLineEngineering(input: {
  masterDiameterMm?: unknown;
  masterWeightKgPerKm?: unknown;
  configurationPayload?: unknown;
  description?: string | null;
}): LineEngineering {
  const master = { diameterMm: positive(input.masterDiameterMm), weightKgPerKm: positive(input.masterWeightKgPerKm) };
  if (master.diameterMm && master.weightKgPerKm) return { ...master, source: 'CABLE_MASTER' };
  const own = payloadEngineering(input.configurationPayload);
  const diameterMm = master.diameterMm ?? own.diameterMm;
  const weightKgPerKm = master.weightKgPerKm ?? own.weightKgPerKm;
  if (diameterMm && weightKgPerKm) return { diameterMm, weightKgPerKm, source: master.diameterMm || master.weightKgPerKm ? 'CABLE_MASTER' : 'LINE' };
  const payload = input.configurationPayload && typeof input.configurationPayload === 'object' ? (input.configurationPayload as Record<string, unknown>) : null;
  const estimate = estimateCableGeometry(constructionFromLine({ configurationPayload: payload, cableDescription: input.description ?? null }));
  const d = diameterMm ?? positive(estimate?.outerDiameterMm);
  const w = weightKgPerKm ?? positive(estimate?.weightKgKm);
  if (!d && !w) return { diameterMm: null, weightKgPerKm: null, source: null };
  // At least one figure was missing above, so whatever filled it came from the estimate.
  return { diameterMm: d, weightKgPerKm: w, source: 'ESTIMATE' };
}

/** True when the diameter and weight were typed or measured (not estimated): Recalculate may use them. */
export function engineeringIsKnown(e: LineEngineering): e is LineEngineering & { diameterMm: number; weightKgPerKm: number } {
  return e.source !== null && e.source !== 'ESTIMATE' && Boolean(e.diameterMm) && Boolean(e.weightKgPerKm);
}

/**
 * Pairs each cable of a new version with the cable it came from in the version before, for carrying
 * files over. A cable first keeps the same line number with the same Cable Master material; a cable
 * that was moved (lines reordered) then takes the first unused earlier line with the same material,
 * in line order. A cable with no material number is never paired: nothing proves it is the same cable.
 */
export function pairLinesWithPreviousVersion<
  P extends { lineNumber: number; materialNumber: string | null },
  C extends { id: string; lineNumber: number; materialNumber: string | null },
>(previous: readonly P[], current: readonly C[]): Map<string, P> {
  const material = (value: string | null) => (value || '').trim();
  const pairs = new Map<string, P>();
  const used = new Set<P>();
  const ordered = [...current].sort((a, b) => a.lineNumber - b.lineNumber);
  for (const line of ordered) {
    const m = material(line.materialNumber);
    if (!m) continue;
    const same = previous.find((p) => !used.has(p) && p.lineNumber === line.lineNumber && material(p.materialNumber) === m);
    if (same) {
      pairs.set(line.id, same);
      used.add(same);
    }
  }
  const previousInOrder = [...previous].sort((a, b) => a.lineNumber - b.lineNumber);
  for (const line of ordered) {
    const m = material(line.materialNumber);
    if (!m || pairs.has(line.id)) continue;
    const moved = previousInOrder.find((p) => !used.has(p) && material(p.materialNumber) === m);
    if (moved) {
      pairs.set(line.id, moved);
      used.add(moved);
    }
  }
  return pairs;
}
