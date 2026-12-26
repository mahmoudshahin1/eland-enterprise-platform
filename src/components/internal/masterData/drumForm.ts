import type { DrumMasterRecord } from '../../../types';
import { buildDrumDescription } from '../../../services/drumMasterService';

/** The Drum Master form: its fields, how a stored drum fills them and what it refuses before anything is sent. */

export type DrumFormState = {
  drumCode: string;
  flange: string;
  barrel: string;
  innerWidth: string;
  outerWidth: string;
  capacity: string;
  clearanceMm: string;
  maxWeight: string;
  emptyDrumNetWeightKg: string;
  /** R13-7B: the drum with its lagging; empty = not entered (nothing is estimated). */
  laggedEmptyDrumNetWeightKg: string;
  laggedOuterDiameterMm: string;
  laggedOuterWidthMm: string;
  description: string;
};

export const EMPTY_DRUM_FORM: DrumFormState = {
  drumCode: '',
  flange: '',
  barrel: '',
  innerWidth: '',
  outerWidth: '',
  capacity: '',
  clearanceMm: '',
  maxWeight: '',
  emptyDrumNetWeightKg: '',
  laggedEmptyDrumNetWeightKg: '',
  laggedOuterDiameterMm: '',
  laggedOuterWidthMm: '',
  description: '',
};

function numToField(value: number | null | undefined): string {
  return value == null || !Number.isFinite(Number(value)) ? '' : String(value);
}

export function drumToForm(drum: DrumMasterRecord): DrumFormState {
  return {
    drumCode: drum.drumCode,
    flange: numToField(drum.flange),
    barrel: numToField(drum.barrel),
    innerWidth: numToField(drum.innerWidth),
    outerWidth: numToField(drum.outerWidth),
    capacity: numToField(drum.capacity),
    clearanceMm: numToField(drum.clearanceMm),
    maxWeight: numToField(drum.maxWeight),
    emptyDrumNetWeightKg: numToField(drum.emptyDrumNetWeightKg),
    laggedEmptyDrumNetWeightKg: numToField(drum.laggedEmptyDrumNetWeightKg),
    laggedOuterDiameterMm: numToField(drum.laggedOuterDiameterMm),
    laggedOuterWidthMm: numToField(drum.laggedOuterWidthMm),
    description: drum.description || '',
  };
}

function parseRequiredPositive(raw: string, label: string): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: `${label} is required. Blank is not stored as zero.` };
  const n = Number(trimmed.replace(/,/g, ''));
  if (!Number.isFinite(n)) return { ok: false, message: `${label} must be a valid number.` };
  if (n <= 0) return { ok: false, message: `${label} must be greater than zero.` };
  return { ok: true, value: n };
}

/** A lagged value is optional: empty stays "not entered"; when typed it is a number above zero. */
function parseOptionalPositive(raw: string, label: string): { ok: true; value: number | null } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const n = Number(trimmed.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return { ok: false, message: `${label} must be a number above zero, or left empty.` };
  return { ok: true, value: n };
}

function parseRequiredNonNegative(raw: string, label: string): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: `${label} is required. Blank is not stored as zero.` };
  const n = Number(trimmed.replace(/,/g, ''));
  if (!Number.isFinite(n)) return { ok: false, message: `${label} must be a valid number.` };
  if (n < 0) return { ok: false, message: `${label} cannot be negative.` };
  return { ok: true, value: n };
}

/** What the form says, checked: a drum ready to send, or the first thing that is wrong, in words. */
export function drumFromForm(form: DrumFormState): { ok: true; drum: DrumMasterRecord } | { ok: false; message: string } {
  const drumCode = form.drumCode.trim();
  if (!drumCode) {
    return { ok: false, message: 'Drum Code is required.' };
  }
  const flange = parseRequiredPositive(form.flange, 'Flange');
  const barrel = parseRequiredPositive(form.barrel, 'Barrel');
  const innerWidth = parseRequiredPositive(form.innerWidth, 'Inner Width');
  const outerWidth = parseRequiredPositive(form.outerWidth, 'Outer Width');
  const capacity = parseRequiredPositive(form.capacity, 'Capacity');
  const clearanceMm = parseRequiredPositive(form.clearanceMm, 'Clearance Mm');
  const maxWeight = parseRequiredPositive(form.maxWeight, 'Max Load Kg');
  const emptyDrumNetWeightKg = parseRequiredNonNegative(form.emptyDrumNetWeightKg, 'Empty Drum Net Weight Kg');
  const laggedWeight = parseOptionalPositive(form.laggedEmptyDrumNetWeightKg, 'Lagged empty weight');
  const laggedDiameter = parseOptionalPositive(form.laggedOuterDiameterMm, 'Lagged outer diameter');
  const laggedWidth = parseOptionalPositive(form.laggedOuterWidthMm, 'Lagged outer width');
  const firstError = [flange, barrel, innerWidth, outerWidth, capacity, clearanceMm, maxWeight, emptyDrumNetWeightKg, laggedWeight, laggedDiameter, laggedWidth].find(
    (item) => item.ok === false
  );
  if (firstError && firstError.ok === false) {
    return { ok: false, message: firstError.message };
  }
  if (
    flange.ok &&
    barrel.ok &&
    innerWidth.ok &&
    outerWidth.ok &&
    capacity.ok &&
    clearanceMm.ok &&
    maxWeight.ok &&
    emptyDrumNetWeightKg.ok &&
    laggedWeight.ok &&
    laggedDiameter.ok &&
    laggedWidth.ok
  ) {
    if (innerWidth.value > outerWidth.value) {
      return { ok: false, message: 'Inner Width cannot be greater than Outer Width.' };
    }
    if (barrel.value >= flange.value) {
      return { ok: false, message: 'Barrel cannot be greater than or equal to Flange.' };
    }
    const description =
      form.description.trim() ||
      buildDrumDescription(flange.value, barrel.value, innerWidth.value, outerWidth.value);
    return {
      ok: true,
      drum: {
        id: `drm-${drumCode}`,
        drumCode,
        description,
        flange: flange.value,
        barrel: barrel.value,
        innerWidth: innerWidth.value,
        outerWidth: outerWidth.value,
        capacity: capacity.value,
        clearanceMm: clearanceMm.value,
        maxWeight: maxWeight.value,
        emptyDrumNetWeightKg: emptyDrumNetWeightKg.value,
        laggedEmptyDrumNetWeightKg: laggedWeight.value,
        laggedOuterDiameterMm: laggedDiameter.value,
        laggedOuterWidthMm: laggedWidth.value,
        dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE',
        capacityUom: 'CONFIGURATION_REQUIRED',
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };
  }
  return { ok: false, message: 'Check the values of the form.' };
}
