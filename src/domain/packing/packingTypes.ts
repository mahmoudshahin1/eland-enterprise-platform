/**
 * R13-7A: the shapes the packing rules work on. Pure data, no database types, so the same rules run on the server
 * (which decides) and in tests. Dates travel as ISO strings.
 */

export const PACKING_KINDS = ['DRUM', 'COIL'] as const;
export type PackingKind = (typeof PACKING_KINDS)[number];

export const COIL_TYPES = ['AIR_COIL', 'PLASTIC_SPOOL', 'CARTON_SPOOL', 'PLYWOOD_SPOOL'] as const;
export type CoilType = (typeof COIL_TYPES)[number];

export const COIL_TYPE_LABEL: Readonly<Record<CoilType, string>> = {
  AIR_COIL: 'Air coil',
  PLASTIC_SPOOL: 'Plastic spool',
  CARTON_SPOOL: 'Carton spool',
  PLYWOOD_SPOOL: 'Plywood spool',
};

export function isPackingKind(value: unknown): value is PackingKind {
  return typeof value === 'string' && (PACKING_KINDS as readonly string[]).includes(value);
}

export function isCoilType(value: unknown): value is CoilType {
  return typeof value === 'string' && (COIL_TYPES as readonly string[]).includes(value);
}

/** A spool, air coil or other non-drum packing item (the PackingItem master). */
export interface PackingItemView {
  id: string;
  code: string;
  itemType: CoilType;
  label: string;
  outerDiameterMm: number;
  barrelMm: number | null;
  heightMm: number;
  /** Not in the sheet: stays null until entered (an alarm, never a made-up value). */
  emptyWeightKg: number | null;
}

/** One packing rule: which cable is packed how, and how many pieces a pallet takes. */
export interface PackingRule {
  id: string;
  /** The sheet's table (1, 2 or 3) for the building wire rows; null for a rule an authorised user added. */
  sourceTable: number | null;
  /** Sheet order: of several matching rows the first one wins. */
  sequence: number;
  family: string | null;
  construction: string | null;
  /** Cores x conductor size, e.g. 1x2.5. */
  sizeLabel: string | null;
  minConductorSizeMm2: number | null;
  maxConductorSizeMm2: number | null;
  minDiameterMm: number | null;
  maxDiameterMm: number | null;
  packingKind: PackingKind;
  coilType: CoilType | null;
  /** DRUM rules: the DrumMaster code. */
  drumCode: string | null;
  /** COIL rules: the spool or air coil. */
  item: PackingItemView | null;
  pieceLengthM: number | null;
  piecesPerPallet: number | null;
  maxLengthM: number | null;
  maxWeightKg: number | null;
  isDefault: boolean;
  validFrom: string;
  validTo: string | null;
}

export type FootprintStatus = 'PENDING_APPROVAL' | 'APPROVED';

export interface PalletSettingView {
  versionNo: number;
  /** The most a loaded pallet may stand, the pallet itself included (owner's answer). */
  maxStackHeightMm: number;
  footprintLengthMm: number | null;
  footprintWidthMm: number | null;
  footprintStatus: FootprintStatus;
  emptyWeightKg: number | null;
  ownHeightMm: number | null;
  maxPayloadKg: number | null;
}

/** What the rules need to know about the cable on the line. */
export interface PackingCable {
  family?: string | null;
  conductor?: string | null;
  insulation?: string | null;
  sheath?: string | null;
  screen?: string | null;
  armour?: string | null;
  cores?: string | null;
  conductorSize?: string | null;
  diameterMm?: number | null;
  weightKgPerKm?: number | null;
}
