/**
 * R13-7A: verified drum and container safety data, as the rules read it. Nothing here has a default: a value nobody
 * entered is null, and every check that needs it answers UNKNOWN naming the field. Only a VERIFIED version that is
 * valid on the day counts.
 */

export const SAFETY_STATUSES = ['DRAFT', 'VERIFIED', 'RETIRED'] as const;
export type SafetyStatus = (typeof SAFETY_STATUSES)[number];

/**
 * ON_SIDE: the drum lies on one flange (its axis is vertical), so a tier is as high as the drum is wide.
 * UPRIGHT: the drum stands on its flange edge (its axis is horizontal), so a tier is as high as the flange is wide.
 */
export const DRUM_ORIENTATIONS = ['ON_SIDE', 'UPRIGHT'] as const;
export type DrumOrientation = (typeof DRUM_ORIENTATIONS)[number];

/** The container types of the container study; 40OT has its own spec and never borrows the 40STD values. */
export const CONTAINER_TYPE_CODES = ['20STD', '40STD', '40HQ', '40OT'] as const;
export type ContainerTypeCode = (typeof CONTAINER_TYPE_CODES)[number];

/** The marker in canBeStackedOn that means "any drum that permits stacking". */
export const STACK_ON_ANY_DRUM = '*';

export const FLOOR_UNIFORM_UNIT = 'KG_PER_M2';
export const FLOOR_CONCENTRATED_UNITS = ['KG_PER_CONTACT', 'KG_PER_M'] as const;
export type FloorConcentratedUnit = (typeof FLOOR_CONCENTRATED_UNITS)[number];

export interface SafetyVersionBase {
  versionNo: number;
  status: SafetyStatus;
  validFrom: string | null;
  validTo: string | null;
}

export interface DrumSafetyVersionView extends SafetyVersionBase {
  manufacturer: string | null;
  manufacturerModel: string | null;
  stackingInstructionRef: string | null;
  stackingPermitted: boolean | null;
  maxVerticalLoadKg: number | null;
  supportArrangement: string | null;
  permittedOrientations: DrumOrientation[] | null;
  maxTiers: number | null;
  /** Drum codes this drum may be stacked on, or STACK_ON_ANY_DRUM; null = not entered. */
  canBeStackedOn: string[] | null;
  approvedSecuringMethod: string | null;
}

export interface ContainerSafetyVersionView extends SafetyVersionBase {
  payloadKg: number | null;
  internalLengthMm: number | null;
  internalWidthMm: number | null;
  internalHeightMm: number | null;
  doorWidthMm: number | null;
  doorHeightMm: number | null;
  loadingClearanceMm: number | null;
  floorUniformLoadRating: number | null;
  floorUniformLoadUnit: string | null;
  floorConcentratedLoadRating: number | null;
  floorConcentratedLoadUnit: string | null;
  loadTestBasis: string | null;
  concentratedLoadMethodRef: string | null;
  sourceRef: string | null;
}

/** The version that counts on `at`: VERIFIED, valid that day, the highest version number. Null when none. */
export function activeSafetyVersion<T extends SafetyVersionBase>(versions: readonly T[] | null | undefined, at: Date): T | null {
  const t = at.getTime();
  const counts = (v: T) => {
    if (v.status !== 'VERIFIED') return false;
    if (v.validFrom && Date.parse(v.validFrom) > t) return false;
    if (v.validTo && Date.parse(v.validTo) <= t) return false;
    return true;
  };
  return [...(versions || [])].filter(counts).sort((a, b) => b.versionNo - a.versionNo)[0] ?? null;
}

export type CheckVerdict = 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNKNOWN';
export type LoadVerdict = 'PASS' | 'FAIL' | 'UNKNOWN';

export function blank(value: string | null | undefined): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}
