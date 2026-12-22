import { activeSafetyVersion, FLOOR_UNIFORM_UNIT, type ContainerSafetyVersionView, type LoadVerdict } from './safetyTypes';
import type { ContainerStackingInput } from './drumStacking';

/**
 * R13-7A: does a planned load pass the container's verified limits?
 * Payload, inside dimensions, the door (with the loading clearance), the uniform floor rating and the concentrated floor
 * rating by the verified method. A single layer is checked the same way. A missing spec or value is UNKNOWN naming it;
 * a limit that is exceeded is FAIL whatever else is missing. 40OT checks its own spec only (no fallback to 40STD).
 */

export interface LoadPlacement {
  drumCode: string;
  /** Drums (or pieces) of this kind. */
  count: number;
  /** Each, with its cable, in kg. */
  grossWeightKg: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  /** The height of the stack at this position (all its tiers). */
  heightMm: number | null;
  /** Weight each contact patch carries, worked out by the verified method (when the rating is per contact). */
  perContactLoadKg?: number | null;
  /** Weight per metre of contact line (when the rating is per metre). */
  linearLoadKgPerM?: number | null;
}

export interface ContainerLoadResult {
  result: LoadVerdict;
  violations: string[];
  missing: string[];
}

const positive = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function containerLoadCheck(container: ContainerStackingInput | null, placements: readonly LoadPlacement[], at: Date = new Date()): ContainerLoadResult {
  const violations: string[] = [];
  const missing: string[] = [];
  const spec: ContainerSafetyVersionView | null = container ? activeSafetyVersion(container.versions, at) : null;
  if (!container || !spec) {
    missing.push(`Verified safety data for container type ${container?.typeCode ?? '(none chosen)'}`);
    return { result: 'UNKNOWN', violations, missing };
  }
  const type = container.typeCode;

  // Payload.
  const weights = placements.map((p) => (p.grossWeightKg === null ? null : p.grossWeightKg * p.count));
  if (weights.some((w) => w === null)) missing.push('Gross weight of every drum in the load');
  const total = weights.reduce<number>((s, w) => s + (w ?? 0), 0);
  if (spec.payloadKg === null) missing.push(`Payload (container ${type})`);
  else if (total > spec.payloadKg) violations.push(`The load weighs ${total} kg, over the payload of ${spec.payloadKg} kg.`);

  // Inside dimensions and the door.
  for (const p of placements) {
    if (p.lengthMm === null || p.widthMm === null || p.heightMm === null) {
      missing.push(`Length, width and height of drum ${p.drumCode}`);
      continue;
    }
    if (spec.internalLengthMm === null) missing.push(`Internal length (container ${type})`);
    else if (p.lengthMm > spec.internalLengthMm) violations.push(`Drum ${p.drumCode} is longer than the container.`);
    if (spec.internalWidthMm === null) missing.push(`Internal width (container ${type})`);
    else if (p.widthMm > spec.internalWidthMm) violations.push(`Drum ${p.drumCode} is wider than the container.`);
    if (spec.internalHeightMm === null) missing.push(`Internal height (container ${type})`);
    else if (p.heightMm > spec.internalHeightMm) violations.push(`The stack of drum ${p.drumCode} is higher than the container.`);
    // Every missing door value is listed (R13-8A), whether or not the clearance is known.
    if (spec.loadingClearanceMm === null) missing.push(`Loading clearance (container ${type})`);
    if (spec.doorWidthMm === null) missing.push(`Door width (container ${type})`);
    else if (spec.loadingClearanceMm !== null && p.widthMm > spec.doorWidthMm - spec.loadingClearanceMm) violations.push(`Drum ${p.drumCode} does not pass the door width with the loading clearance.`);
    if (spec.doorHeightMm === null) missing.push(`Door height (container ${type})`);
    else if (spec.loadingClearanceMm !== null && p.heightMm > spec.doorHeightMm - spec.loadingClearanceMm) violations.push(`The stack of drum ${p.drumCode} does not pass the door height with the loading clearance.`);
  }

  // Floor, uniform: total weight over the floor area.
  if (spec.floorUniformLoadRating === null) missing.push(`Floor uniform load rating (container ${type})`);
  else if (spec.floorUniformLoadUnit !== FLOOR_UNIFORM_UNIT) missing.push(`Unit of the floor uniform load rating (container ${type}): ${FLOOR_UNIFORM_UNIT} expected`);
  else if (!positive(spec.internalLengthMm) || !positive(spec.internalWidthMm)) missing.push(`Internal length and width for the floor area (container ${type})`);
  else {
    const areaM2 = (spec.internalLengthMm * spec.internalWidthMm) / 1_000_000;
    const perM2 = total / areaM2;
    if (perM2 > spec.floorUniformLoadRating) violations.push(`The floor carries ${Math.round(perM2)} kg per m2, over the rating of ${spec.floorUniformLoadRating}.`);
  }

  // Floor, concentrated: by the method the source states.
  if (spec.floorConcentratedLoadRating === null) missing.push(`Floor concentrated load rating (container ${type})`);
  else if (blank(spec.concentratedLoadMethodRef)) missing.push(`Method for the concentrated floor load (container ${type})`);
  else if (spec.floorConcentratedLoadUnit === 'KG_PER_CONTACT') {
    for (const p of placements) {
      if (p.perContactLoadKg === null || p.perContactLoadKg === undefined) missing.push(`Load per contact patch of drum ${p.drumCode}`);
      else if (p.perContactLoadKg > spec.floorConcentratedLoadRating) violations.push(`Drum ${p.drumCode} puts ${p.perContactLoadKg} kg on one contact patch, over the rating of ${spec.floorConcentratedLoadRating} kg.`);
    }
  } else if (spec.floorConcentratedLoadUnit === 'KG_PER_M') {
    for (const p of placements) {
      if (p.linearLoadKgPerM === null || p.linearLoadKgPerM === undefined) missing.push(`Load per metre of contact line of drum ${p.drumCode}`);
      else if (p.linearLoadKgPerM > spec.floorConcentratedLoadRating) violations.push(`Drum ${p.drumCode} puts ${p.linearLoadKgPerM} kg per metre on the floor, over the rating of ${spec.floorConcentratedLoadRating}.`);
    }
  } else {
    missing.push(`Unit of the floor concentrated load rating (container ${type})`);
  }

  const result: LoadVerdict = violations.length ? 'FAIL' : missing.length ? 'UNKNOWN' : 'PASS';
  return { result, violations, missing: [...new Set(missing)] };
}

function blank(value: string | null | undefined): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}
