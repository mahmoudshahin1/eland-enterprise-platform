import {
  blank,
  CONTAINER_TYPE_CODES,
  DRUM_ORIENTATIONS,
  FLOOR_CONCENTRATED_UNITS,
  FLOOR_UNIFORM_UNIT,
  STACK_ON_ANY_DRUM,
  type ContainerSafetyVersionView,
  type DrumOrientation,
  type DrumSafetyVersionView,
} from './safetyTypes';

/**
 * R13-7A: what a safety-data record must look like to be saved, and what a version needs to be marked VERIFIED.
 * Saving never invents a value: a field left empty stays null. A figure must be a positive number.
 */

export type Validated<T> = { ok: true; value: T } | { ok: false; errors: string[] };

type Raw = Record<string, unknown>;

function text(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim() : '';
  return v === '' ? null : v;
}

function positiveNumber(raw: unknown, label: string, errors: string[], opts: { integer?: boolean } = {}): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0 || (opts.integer && !Number.isInteger(n))) {
    errors.push(`${label} must be a positive ${opts.integer ? 'whole ' : ''}number.`);
    return null;
  }
  return n;
}

function dateOrNull(raw: unknown, label: string, errors: string[]): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const t = Date.parse(String(raw));
  if (!Number.isFinite(t)) {
    errors.push(`${label} is not a valid date.`);
    return null;
  }
  return new Date(t).toISOString();
}

function validity(raw: Raw, errors: string[]): { validFrom: string | null; validTo: string | null } {
  const validFrom = dateOrNull(raw.validFrom, 'Valid from', errors);
  const validTo = dateOrNull(raw.validTo, 'Valid to', errors);
  if (validFrom && validTo && Date.parse(validTo) <= Date.parse(validFrom)) errors.push('Valid to must be after valid from.');
  return { validFrom, validTo };
}

export type DrumSafetyData = Omit<DrumSafetyVersionView, 'versionNo' | 'status'>;
export type ContainerSafetyData = Omit<ContainerSafetyVersionView, 'versionNo' | 'status'>;

export function validateDrumSafetyData(raw: Raw): Validated<DrumSafetyData> {
  const errors: string[] = [];
  let stackingPermitted: boolean | null = null;
  if (raw.stackingPermitted === true || raw.stackingPermitted === false) stackingPermitted = raw.stackingPermitted;
  else if (raw.stackingPermitted !== null && raw.stackingPermitted !== undefined && raw.stackingPermitted !== '') errors.push('Stacking permitted must be yes or no.');
  let permittedOrientations: DrumOrientation[] | null = null;
  if (raw.permittedOrientations !== null && raw.permittedOrientations !== undefined) {
    const list = Array.isArray(raw.permittedOrientations) ? raw.permittedOrientations : [];
    if (!Array.isArray(raw.permittedOrientations) || list.some((o) => !(DRUM_ORIENTATIONS as readonly unknown[]).includes(o))) {
      errors.push(`Permitted orientation must be a list of ${DRUM_ORIENTATIONS.join(' or ')}.`);
    } else if (list.length) permittedOrientations = [...new Set(list as DrumOrientation[])];
  }
  let canBeStackedOn: string[] | null = null;
  if (raw.canBeStackedOn !== null && raw.canBeStackedOn !== undefined) {
    if (!Array.isArray(raw.canBeStackedOn) || raw.canBeStackedOn.some((c) => typeof c !== 'string' || c.trim() === '')) {
      errors.push(`Can be stacked on must be a list of drum codes (or ${STACK_ON_ANY_DRUM} for any drum that permits stacking).`);
    } else if (raw.canBeStackedOn.length) canBeStackedOn = [...new Set((raw.canBeStackedOn as string[]).map((c) => c.trim()))];
  }
  const data: DrumSafetyData = {
    manufacturer: text(raw.manufacturer),
    manufacturerModel: text(raw.manufacturerModel),
    stackingInstructionRef: text(raw.stackingInstructionRef),
    stackingPermitted,
    maxVerticalLoadKg: positiveNumber(raw.maxVerticalLoadKg, 'Maximum vertical load', errors),
    supportArrangement: text(raw.supportArrangement),
    permittedOrientations,
    maxTiers: positiveNumber(raw.maxTiers, 'Maximum tiers', errors, { integer: true }),
    canBeStackedOn,
    approvedSecuringMethod: text(raw.approvedSecuringMethod),
    ...validity(raw, errors),
  };
  return errors.length ? { ok: false, errors } : { ok: true, value: data };
}

export function validateContainerSafetyData(raw: Raw): Validated<ContainerSafetyData> {
  const errors: string[] = [];
  const uniformUnit = text(raw.floorUniformLoadUnit);
  if (uniformUnit && uniformUnit !== FLOOR_UNIFORM_UNIT) errors.push(`The unit of the uniform floor rating must be ${FLOOR_UNIFORM_UNIT}.`);
  const concentratedUnit = text(raw.floorConcentratedLoadUnit);
  if (concentratedUnit && !(FLOOR_CONCENTRATED_UNITS as readonly string[]).includes(concentratedUnit)) {
    errors.push(`The unit of the concentrated floor rating must be ${FLOOR_CONCENTRATED_UNITS.join(' or ')}.`);
  }
  const data: ContainerSafetyData = {
    payloadKg: positiveNumber(raw.payloadKg, 'Payload', errors),
    internalLengthMm: positiveNumber(raw.internalLengthMm, 'Internal length', errors),
    internalWidthMm: positiveNumber(raw.internalWidthMm, 'Internal width', errors),
    internalHeightMm: positiveNumber(raw.internalHeightMm, 'Internal height', errors),
    doorWidthMm: positiveNumber(raw.doorWidthMm, 'Door width', errors),
    doorHeightMm: positiveNumber(raw.doorHeightMm, 'Door height', errors),
    loadingClearanceMm: positiveNumber(raw.loadingClearanceMm, 'Loading clearance', errors),
    floorUniformLoadRating: positiveNumber(raw.floorUniformLoadRating, 'Uniform floor rating', errors),
    floorUniformLoadUnit: uniformUnit,
    floorConcentratedLoadRating: positiveNumber(raw.floorConcentratedLoadRating, 'Concentrated floor rating', errors),
    floorConcentratedLoadUnit: concentratedUnit,
    loadTestBasis: text(raw.loadTestBasis),
    concentratedLoadMethodRef: text(raw.concentratedLoadMethodRef),
    sourceRef: text(raw.sourceRef),
    ...validity(raw, errors),
  };
  return errors.length ? { ok: false, errors } : { ok: true, value: data };
}

export function isContainerTypeCode(value: unknown): boolean {
  return typeof value === 'string' && (CONTAINER_TYPE_CODES as readonly string[]).includes(value);
}

/**
 * What a version needs before it may be VERIFIED: the document the data comes from. Values nobody entered stay empty and
 * the checks name them; verifying does not require every value, it requires that what is entered has a source.
 */
export function drumVersionVerifyErrors(data: DrumSafetyData): string[] {
  const errors: string[] = [];
  if (blank(data.stackingInstructionRef)) errors.push("The manufacturer's stacking instruction reference is required to verify.");
  if (blank(data.manufacturer)) errors.push('The manufacturer is required to verify.');
  return errors;
}

export function containerVersionVerifyErrors(data: ContainerSafetyData): string[] {
  return blank(data.sourceRef) ? ['The source reference is required to verify.'] : [];
}
