import { COIL_TYPES, isCoilType, isPackingKind, type CoilType, type FootprintStatus, type PackingKind } from './packingTypes';

/**
 * R13-7A: what a packing rule, a packing item and a pallet setting must look like to be saved.
 * The rules that need the database (the item exists, the drum code exists) are checked by the service.
 */

export type Validated<T> = { ok: true; value: T } | { ok: false; errors: string[] };
type Raw = Record<string, unknown>;

function text(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim() : '';
  return v === '' ? null : v;
}

function num(raw: unknown, label: string, errors: string[], opts: { integer?: boolean; allowZero?: boolean } = {}): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  const bad = !Number.isFinite(n) || (opts.allowZero ? n < 0 : n <= 0) || (opts.integer && !Number.isInteger(n));
  if (bad) {
    errors.push(`${label} must be a ${opts.allowZero ? 'zero or positive' : 'positive'} ${opts.integer ? 'whole ' : ''}number.`);
    return null;
  }
  return n;
}

function date(raw: unknown, label: string, errors: string[]): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const t = Date.parse(String(raw));
  if (!Number.isFinite(t)) {
    errors.push(`${label} is not a valid date.`);
    return null;
  }
  return new Date(t).toISOString();
}

const SIZE_LABEL = /^\d+x\d+(\.\d+)?$/;

export interface PackingRuleData {
  family: string | null;
  construction: string | null;
  sizeLabel: string | null;
  minConductorSizeMm2: number | null;
  maxConductorSizeMm2: number | null;
  minDiameterMm: number | null;
  maxDiameterMm: number | null;
  packingKind: PackingKind;
  coilType: CoilType | null;
  drumCode: string | null;
  /** The code of the PackingItem (COIL rules). */
  itemCode: string | null;
  pieceLengthM: number | null;
  piecesPerPallet: number | null;
  maxLengthM: number | null;
  maxWeightKg: number | null;
  isDefault: boolean;
  note: string | null;
  validFrom: string | null;
  validTo: string | null;
}

export function validatePackingRule(raw: Raw): Validated<PackingRuleData> {
  const errors: string[] = [];
  if (!isPackingKind(raw.packingKind)) errors.push('Packing type must be DRUM or COIL.');
  const packingKind = (isPackingKind(raw.packingKind) ? raw.packingKind : 'DRUM') as PackingKind;
  const coilRaw = text(raw.coilType);
  if (coilRaw && !isCoilType(coilRaw)) errors.push(`Coil type must be one of ${COIL_TYPES.join(', ')}.`);
  const coilType = coilRaw && isCoilType(coilRaw) ? coilRaw : null;
  const drumCode = text(raw.drumCode);
  const itemCode = text(raw.itemCode);
  if (packingKind === 'COIL') {
    if (!coilType) errors.push('A coil packing needs its coil type.');
    if (!itemCode) errors.push('A coil packing needs its spool or coil code.');
    if (drumCode) errors.push('A coil packing has no drum code.');
  } else {
    if (!drumCode) errors.push('A drum packing needs its drum code.');
    if (coilType) errors.push('A drum packing has no coil type.');
    if (itemCode) errors.push('A drum packing has no spool or coil code.');
  }
  const sizeLabel = text(raw.sizeLabel);
  if (sizeLabel && !SIZE_LABEL.test(sizeLabel)) errors.push('Size must be written cores x conductor size, for example 1x2.5.');
  const data: PackingRuleData = {
    family: text(raw.family),
    construction: text(raw.construction),
    sizeLabel,
    minConductorSizeMm2: num(raw.minConductorSizeMm2, 'Smallest conductor size', errors),
    maxConductorSizeMm2: num(raw.maxConductorSizeMm2, 'Largest conductor size', errors),
    minDiameterMm: num(raw.minDiameterMm, 'Smallest diameter', errors),
    maxDiameterMm: num(raw.maxDiameterMm, 'Largest diameter', errors),
    packingKind,
    coilType,
    drumCode,
    itemCode,
    pieceLengthM: num(raw.pieceLengthM, 'Piece length', errors),
    piecesPerPallet: num(raw.piecesPerPallet, 'Pieces per pallet', errors, { integer: true }),
    maxLengthM: num(raw.maxLengthM, 'Maximum length', errors),
    maxWeightKg: num(raw.maxWeightKg, 'Maximum weight', errors),
    isDefault: raw.isDefault === true,
    note: text(raw.note),
    validFrom: date(raw.validFrom, 'Valid from', errors),
    validTo: date(raw.validTo, 'Valid to', errors),
  };
  if (packingKind === 'COIL' && data.pieceLengthM === null) errors.push('A coil packing needs its piece length.');
  if (data.minConductorSizeMm2 !== null && data.maxConductorSizeMm2 !== null && data.minConductorSizeMm2 > data.maxConductorSizeMm2) errors.push('The smallest conductor size is above the largest.');
  if (data.minDiameterMm !== null && data.maxDiameterMm !== null && data.minDiameterMm > data.maxDiameterMm) errors.push('The smallest diameter is above the largest.');
  if (data.validFrom && data.validTo && Date.parse(data.validTo) <= Date.parse(data.validFrom)) errors.push('Valid to must be after valid from.');
  const hasCriterion =
    data.sizeLabel || data.family || data.construction || data.minConductorSizeMm2 !== null || data.maxConductorSizeMm2 !== null || data.minDiameterMm !== null || data.maxDiameterMm !== null;
  if (!hasCriterion) errors.push('Say which cable the rule is for: a size, a family, a construction, or a size or diameter range.');
  return errors.length ? { ok: false, errors } : { ok: true, value: data };
}

export interface PackingItemData {
  code: string;
  itemType: CoilType;
  label: string;
  outerDiameterMm: number;
  barrelMm: number | null;
  heightMm: number;
  emptyWeightKg: number | null;
}

export function validatePackingItem(raw: Raw): Validated<PackingItemData> {
  const errors: string[] = [];
  const code = text(raw.code);
  if (!code) errors.push('The code is required.');
  const itemType = text(raw.itemType);
  if (!itemType || !isCoilType(itemType)) errors.push(`Type must be one of ${COIL_TYPES.join(', ')}.`);
  const outerDiameterMm = num(raw.outerDiameterMm, 'Outer diameter', errors);
  const heightMm = num(raw.heightMm, 'Height', errors);
  const barrelMm = num(raw.barrelMm, 'Barrel', errors);
  if (outerDiameterMm === null) errors.push('The outer diameter is required.');
  if (heightMm === null) errors.push('The height is required.');
  if (itemType === 'AIR_COIL' && barrelMm !== null) errors.push('An air coil has no barrel: its size is outer diameter x height.');
  if (barrelMm !== null && outerDiameterMm !== null && barrelMm >= outerDiameterMm) errors.push('The barrel must be smaller than the outer diameter.');
  const emptyWeightKg = num(raw.emptyWeightKg, 'Empty weight', errors, { allowZero: true });
  if (errors.length || !code || !itemType || outerDiameterMm === null || heightMm === null) return { ok: false, errors };
  const label = text(raw.label) ?? code;
  return { ok: true, value: { code, itemType: itemType as CoilType, label, outerDiameterMm, barrelMm, heightMm, emptyWeightKg } };
}

export interface PalletSettingData {
  maxStackHeightMm: number;
  footprintLengthMm: number | null;
  footprintWidthMm: number | null;
  footprintStatus: FootprintStatus;
  footprintNote: string | null;
  emptyWeightKg: number | null;
  ownHeightMm: number | null;
  maxPayloadKg: number | null;
}

export function validatePalletSetting(raw: Raw): Validated<PalletSettingData> {
  const errors: string[] = [];
  const maxStackHeightMm = num(raw.maxStackHeightMm, 'Maximum stack height', errors);
  if (maxStackHeightMm === null) errors.push('The maximum stack height is required.');
  const footprintLengthMm = num(raw.footprintLengthMm, 'Footprint length', errors);
  const footprintWidthMm = num(raw.footprintWidthMm, 'Footprint width', errors);
  if ((footprintLengthMm === null) !== (footprintWidthMm === null)) errors.push('Enter both the footprint length and width, or neither.');
  const status = raw.footprintStatus === 'APPROVED' ? 'APPROVED' : 'PENDING_APPROVAL';
  if (status === 'APPROVED' && (footprintLengthMm === null || footprintWidthMm === null)) errors.push('A footprint cannot be approved without its length and width.');
  const data = {
    emptyWeightKg: num(raw.emptyWeightKg, 'Pallet empty weight', errors, { allowZero: true }),
    ownHeightMm: num(raw.ownHeightMm, 'Pallet height', errors),
    maxPayloadKg: num(raw.maxPayloadKg, 'Pallet payload', errors),
  };
  if (errors.length || maxStackHeightMm === null) return { ok: false, errors };
  return { ok: true, value: { maxStackHeightMm, footprintLengthMm, footprintWidthMm, footprintStatus: status, footprintNote: text(raw.footprintNote), ...data } };
}
