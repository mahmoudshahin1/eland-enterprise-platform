/**
 * A small set of master workbooks in the layout `npm run import:masters` reads (<rootDir>/data/source/...),
 * with codes that start with a test stamp so a test can find and delete everything it imported.
 * Enough BOM lines to cross the 500-line write chunk more than once.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';

export type MasterImportFixture = {
  rootDir: string;
  stamp: string;
  rawMaterialCodes: string[];
  cableCodes: string[];
  drumCodes: string[];
  /** BOM lines the importer keeps (one per cable and raw material). */
  bomLines: number;
  /** The one cable + raw material pair given with two different weights (kept out, recorded as an observation). */
  conflict: { cableMaterialNumber: string; rawMaterialCode: string };
};

function writeBook(file: string, sheets: Array<[string, Record<string, unknown>[]]>) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export function writeMasterImportFixture(
  rootDir: string,
  stamp: string,
  size: { cables: number; rawMaterialsPerCable: number; drums: number } = { cables: 11, rawMaterialsPerCable: 100, drums: 3 },
): MasterImportFixture {
  const rawMaterialCodes = Array.from({ length: size.rawMaterialsPerCable + 1 }, (_, i) => `${stamp}R${String(i).padStart(3, '0')}`);
  const cableCodes = Array.from({ length: size.cables }, (_, i) => `${stamp}C${String(i).padStart(3, '0')}`);
  const drumCodes = Array.from({ length: size.drums }, (_, i) => `${stamp}D${i}`);
  const conflictRm = rawMaterialCodes[size.rawMaterialsPerCable];

  const rmRows = rawMaterialCodes.map((code, i) => ({ 'Raw Material Code': code, Description: `Fixture material ${i}`, UofM: 'kg', Price: '', Currency: '' }));
  const cableRows = cableCodes.map((code, i) => ({
    'Specification Code': 'N2XH',
    'Item Code': `${stamp}I${String(i).padStart(3, '0')}`,
    'Cable Material Number': code,
    'Eland Item Number': '',
    'Cable Desc': `Cu / XLPE / LSHF 0.6/1 kV 1X${16 + i} mm2 RMC IEC 60502-1`,
    'Total Cable Weight': 268 + i,
    'Cable Diameter': 10.9,
  }));
  const bomRows: Record<string, unknown>[] = [];
  cableCodes.forEach((cable, c) => {
    rawMaterialCodes.slice(0, size.rawMaterialsPerCable).forEach((rm, r) => {
      bomRows.push({
        'Customer Code': 'N2XH',
        'Item Code': cableRows[c]['Item Code'],
        'Cable Material Number': cable,
        'Raw Material': rm,
        Weight: Math.round((c + 1 + r / 1000) * 1000) / 1000,
        'Unit/Km': 'kg',
      });
    });
  });
  for (const weight of [1.5, 2.5]) {
    bomRows.push({ 'Customer Code': 'N2XH', 'Item Code': cableRows[0]['Item Code'], 'Cable Material Number': cableCodes[0], 'Raw Material': conflictRm, Weight: weight, 'Unit/Km': 'kg' });
  }
  const drumRows = drumCodes.map((code, i) => ({ 'Drum Code': code, Flange: 630 + i * 100, Barrel: 300, 'Inner Width': 600, 'Outer Width': 760, Capacity: 650 + i }));

  const source = path.join(rootDir, 'data', 'source');
  writeBook(path.join(source, 'Raw Material List.xlsx'), [['Sheet1', rmRows]]);
  writeBook(path.join(source, 'Energya Cable Master Data.xlsx'), [
    ['Cable List', cableRows],
    ['Cable Materials', bomRows],
  ]);
  writeBook(path.join(source, 'Drum List.xlsx'), [['Sheet1', drumRows]]);
  return {
    rootDir,
    stamp,
    rawMaterialCodes,
    cableCodes,
    drumCodes,
    bomLines: size.cables * size.rawMaterialsPerCable,
    conflict: { cableMaterialNumber: cableCodes[0], rawMaterialCode: conflictRm },
  };
}
