import { activeSafetyVersion, FLOOR_UNIFORM_UNIT, type ContainerSafetyVersionView, type LoadVerdict } from './safetyTypes';
import type { ContainerStackingInput } from './drumStacking';
import { OPEN_TOP_ROOF_OPENING, OPEN_TOP_TYPE, OVER_HEIGHT_WORDS } from './openTopRules';

/**
 * R13-7A: does a planned load pass the container's verified limits?
 * Payload, inside dimensions, the door (with the loading clearance), the uniform floor rating and the concentrated floor
 * rating by the verified method. A single layer is checked the same way. A missing spec or value is UNKNOWN naming it;
 * a limit that is exceeded is FAIL whatever else is missing. 40OT checks its own spec only (no fallback to 40STD).
 *
 * R13-8A, decisions O32 and O44. The door: a door size that nobody has verified yet but that a published specification gives (a draft
 * version of the container's specification) is used as a limit, and is listed as not verified, so the plan stays PRELIMINARY; a verified
 * door value always wins over it. With no loading clearance entered, none is taken off (it is listed as missing). The 40OT: its door is
 * no limit; a single layer higher than its inside height is allowed and marked "Over height: needs the shipping line's approval"
 * (PRELIMINARY); a second layer above the inside height is not; each drum and pallet must fit the roof opening (see openTopRules).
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
  /** How many layers stand at this position (1 or 2). A single layer higher than a 40OT's inside height is allowed with the shipping line's approval; a second layer is not. */
  tiers?: 1 | 2;
  /** The height of the tallest single drum or pallet at this position. The door is passed one unit at a time (a second layer is put on inside), so the door height is checked against this; the inside height against the whole stack. Defaults to the stack height. */
  unitHeightMm?: number | null;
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
  const openTop = type === OPEN_TOP_TYPE;
  const door = openTop ? null : doorOf(spec, container.versions);
  const clearance = spec.loadingClearanceMm ?? 0;
  if (!openTop) {
    // Every missing door value is listed (R13-8A), whether or not the clearance is known.
    if (spec.loadingClearanceMm === null) missing.push(`Loading clearance (container ${type})`);
    for (const [word, value] of [['width', door?.widthMm ?? null], ['height', door?.heightMm ?? null]] as const) {
      const verified = word === 'width' ? spec.doorWidthMm !== null : spec.doorHeightMm !== null;
      if (value === null) missing.push(`Door ${word} (container ${type})`);
      else if (!verified) missing.push(`Door ${word} (container ${type}): ${value} mm from a published specification is used as a limit; it is not verified`);
    }
  } else if (placements.length > 0) {
    missing.push(`Roof opening of the 40OT: ${OPEN_TOP_ROOF_OPENING.widthMm} x ${OPEN_TOP_ROOF_OPENING.lengthMm} mm from a published specification is used as a limit; it is not verified`);
  }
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
    else if (p.heightMm > spec.internalHeightMm) {
      // Open top: one layer may stand higher than the inside (with the shipping line's approval); a second layer may not.
      if (openTop && (p.tiers ?? 1) === 1) missing.push(`${OVER_HEIGHT_WORDS} (drum ${p.drumCode} is ${Math.round(p.heightMm)} mm high; the 40OT is ${spec.internalHeightMm} mm inside)`);
      else violations.push(`The stack of drum ${p.drumCode} is higher than the container.`);
    }
    if (openTop) {
      if (p.widthMm > OPEN_TOP_ROOF_OPENING.widthMm) violations.push(`Drum ${p.drumCode} does not fit through the roof opening (${OPEN_TOP_ROOF_OPENING.widthMm} mm wide).`);
      if (p.lengthMm > OPEN_TOP_ROOF_OPENING.lengthMm) violations.push(`Drum ${p.drumCode} does not fit through the roof opening (${OPEN_TOP_ROOF_OPENING.lengthMm} mm long).`);
    } else if (door) {
      if (door.widthMm !== null && p.widthMm > door.widthMm - clearance) violations.push(`Drum ${p.drumCode} does not pass the door width${spec.loadingClearanceMm !== null ? ' with the loading clearance' : ' (no loading clearance is entered yet, so none is taken off)'}.`);
      if (door.heightMm !== null && (p.unitHeightMm ?? p.heightMm) > door.heightMm - clearance) violations.push(`Drum ${p.drumCode} does not pass the door height${spec.loadingClearanceMm !== null ? ' with the loading clearance' : ' (no loading clearance is entered yet, so none is taken off)'}.`);
    }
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

/**
 * The door the load must pass: the verified version's door values, and where it has none, the newest draft version's (a published
 * specification's example values that nobody has verified yet). The two sides are taken separately.
 */
function doorOf(spec: ContainerSafetyVersionView, versions: readonly ContainerSafetyVersionView[]): { widthMm: number | null; heightMm: number | null } {
  const drafts = [...versions].filter((v) => v.status === 'DRAFT').sort((x, y) => y.versionNo - x.versionNo);
  const draftWidth = drafts.find((v) => positive(v.doorWidthMm))?.doorWidthMm ?? null;
  const draftHeight = drafts.find((v) => positive(v.doorHeightMm))?.doorHeightMm ?? null;
  return { widthMm: spec.doorWidthMm ?? draftWidth, heightMm: spec.doorHeightMm ?? draftHeight };
}
