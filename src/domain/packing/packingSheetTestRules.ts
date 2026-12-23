import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CoilType, PackingItemView, PackingRule, PalletSettingView } from './packingTypes';

/**
 * Test helper only: the building wire sheet's 45 rows (docs/handoff/data/building-wire-packing-2021.csv, the file the
 * migration's seed was generated from) as packing rules in sheet order, the way the repository reads the seeded rows.
 */

// Tests run from the repository root (npm test).
export const SHEET_CSV_PATH = path.resolve(process.cwd(), 'docs/handoff/data/building-wire-packing-2021.csv');

export interface SheetRow {
  sourceTable: number;
  construction: string;
  size: string;
  pieceLengthM: number;
  packingType: CoilType;
  outerDiameterMm: number;
  barrelMm: number | null;
  heightMm: number;
  piecesPerPallet: number;
  code: string;
  note: string;
}

export function readSheetRows(): SheetRow[] {
  const lines = readFileSync(SHEET_CSV_PATH, 'utf8').trim().split(/\r?\n/);
  return lines.slice(1).map((line) => {
    const c = line.split(',');
    return {
      sourceTable: Number(c[0]),
      construction: c[1],
      size: c[2],
      pieceLengthM: Number(c[3]),
      packingType: c[4] as CoilType,
      outerDiameterMm: Number(c[5]),
      barrelMm: c[6] ? Number(c[6]) : null,
      heightMm: Number(c[7]),
      piecesPerPallet: Number(c[8]),
      code: c[9],
      note: c.slice(10).join(','),
    };
  });
}

/** The id of an air coil, built from its size (it has no factory code). */
export function airCoilCode(outerDiameterMm: number, heightMm: number): string {
  return `AIR-${outerDiameterMm}x${heightMm}`;
}

/** The item code the seed gives a row: the factory code, or the air coil id for an air coil. */
export function sheetItemCode(row: SheetRow): string {
  return row.packingType === 'AIR_COIL' ? airCoilCode(row.outerDiameterMm, row.heightMm) : row.code;
}

export function sheetRules(emptyWeights: Readonly<Record<string, number>> = {}): PackingRule[] {
  return readSheetRows().map((row, i) => {
    const code = sheetItemCode(row);
    const item: PackingItemView = {
      id: `pi_${code.toLowerCase()}`,
      code,
      itemType: row.packingType,
      label: row.packingType === 'AIR_COIL' ? `Air coil ${row.outerDiameterMm} x ${row.heightMm}` : code,
      outerDiameterMm: row.outerDiameterMm,
      barrelMm: row.barrelMm,
      heightMm: row.heightMm,
      emptyWeightKg: emptyWeights[code] ?? null,
    };
    return {
      id: `po_bw2021_${String(i + 1).padStart(2, '0')}`,
      sourceTable: row.sourceTable,
      sequence: i + 1,
      family: null,
      construction: row.construction || null,
      sizeLabel: row.size,
      minConductorSizeMm2: null,
      maxConductorSizeMm2: null,
      minDiameterMm: null,
      maxDiameterMm: null,
      packingKind: 'COIL',
      coilType: row.packingType,
      drumCode: null,
      item,
      pieceLengthM: row.pieceLengthM,
      piecesPerPallet: row.piecesPerPallet,
      maxLengthM: null,
      maxWeightKg: null,
      isDefault: false,
      validFrom: '2020-01-01T00:00:00.000Z',
      validTo: null,
    };
  });
}

export const SHEET_PALLET: PalletSettingView = {
  versionNo: 1,
  maxStackHeightMm: 1000,
  footprintLengthMm: 1200,
  footprintWidthMm: 800,
  footprintStatus: 'PENDING_APPROVAL',
  emptyWeightKg: null,
  ownHeightMm: null,
  maxPayloadKg: null,
};
