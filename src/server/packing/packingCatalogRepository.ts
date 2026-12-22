import type { Prisma, PrismaClient } from '@prisma/client';
import type { CoilType, PackingItemView, PackingRule, PalletSettingView } from '../../domain/packing/packingTypes';

/**
 * R13-7A: reads the packing master data (rules, spools and coils, the pallet setting) as the pure packing rules want it.
 * Reading only: the writes are in packingMasterService. Nothing here carries a price.
 */

type OptionRow = Prisma.PackingOptionGetPayload<{ include: { packingItem: true } }>;
type ItemRow = Prisma.PackingItemGetPayload<Record<string, never>>;
type PalletRow = Prisma.PackingPalletSettingGetPayload<Record<string, never>>;

export function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function itemView(row: ItemRow): PackingItemView {
  return {
    id: row.id,
    code: row.code,
    itemType: row.itemType as CoilType,
    label: row.label,
    outerDiameterMm: Number(row.outerDiameterMm),
    barrelMm: num(row.barrelMm),
    heightMm: Number(row.heightMm),
    emptyWeightKg: num(row.emptyWeightKg),
  };
}

export function ruleView(row: OptionRow): PackingRule {
  return {
    id: row.id,
    sourceTable: row.sourceTable,
    sequence: row.sequence,
    family: row.family,
    construction: row.construction,
    sizeLabel: row.sizeLabel,
    minConductorSizeMm2: num(row.minConductorSizeMm2),
    maxConductorSizeMm2: num(row.maxConductorSizeMm2),
    minDiameterMm: num(row.minDiameterMm),
    maxDiameterMm: num(row.maxDiameterMm),
    packingKind: row.packingKind,
    coilType: (row.coilType as CoilType | null) ?? null,
    drumCode: row.drumCode,
    item: row.packingItem ? itemView(row.packingItem) : null,
    pieceLengthM: num(row.pieceLengthM),
    piecesPerPallet: row.piecesPerPallet,
    maxLengthM: num(row.maxLengthM),
    maxWeightKg: num(row.maxWeightKg),
    isDefault: row.isDefault,
    validFrom: row.validFrom.toISOString(),
    validTo: row.validTo ? row.validTo.toISOString() : null,
  };
}

export function palletView(row: PalletRow): PalletSettingView {
  return {
    versionNo: row.versionNo,
    maxStackHeightMm: Number(row.maxStackHeightMm),
    footprintLengthMm: num(row.footprintLengthMm),
    footprintWidthMm: num(row.footprintWidthMm),
    footprintStatus: row.footprintStatus,
    emptyWeightKg: num(row.emptyWeightKg),
    ownHeightMm: num(row.ownHeightMm),
    maxPayloadKg: num(row.maxPayloadKg),
  };
}

/** With no pallet setting on file nothing is assumed: no footprint, no height, and no limit to compare with. */
export const NO_PALLET_SETTING: PalletSettingView = {
  versionNo: 0,
  maxStackHeightMm: Number.POSITIVE_INFINITY,
  footprintLengthMm: null,
  footprintWidthMm: null,
  footprintStatus: 'PENDING_APPROVAL',
  emptyWeightKg: null,
  ownHeightMm: null,
  maxPayloadKg: null,
};

export interface PackingCatalog {
  rules: PackingRule[];
  items: PackingItemView[];
  pallet: PalletSettingView;
}

/** The rules in force on `now` (closed and not-yet-started ones are left out unless includeClosed), the current items and the current pallet. */
export async function loadPackingCatalog(
  prisma: Pick<PrismaClient, 'packingOption' | 'packingItem' | 'packingPalletSetting'>,
  options: { includeClosed?: boolean; now?: Date } = {}
): Promise<PackingCatalog> {
  const now = options.now ?? new Date();
  const validNow = { validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] };
  const [options_, items, pallet] = await Promise.all([
    prisma.packingOption.findMany({
      where: options.includeClosed ? {} : validNow,
      include: { packingItem: true },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.packingItem.findMany({ where: options.includeClosed ? {} : validNow, orderBy: [{ itemType: 'asc' }, { code: 'asc' }, { versionNo: 'desc' }] }),
    prisma.packingPalletSetting.findFirst({ where: { validTo: null }, orderBy: { versionNo: 'desc' } }),
  ]);
  return { rules: options_.map(ruleView), items: items.map(itemView), pallet: pallet ? palletView(pallet) : NO_PALLET_SETTING };
}
