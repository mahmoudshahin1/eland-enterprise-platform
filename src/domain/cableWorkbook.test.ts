import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { buildCableWorkbook, parseCableWorkbook, type WorkbookSheet } from './cableWorkbook';

const LIST: WorkbookSheet = {
  name: 'Cable List',
  rows: [
    ['Specification Code', 'Item Code', 'Cable Material Number', 'Eland Item Number', 'Cable Desc', 'Total Cable Weight', 'Cable Diameter'],
    ['N2XH', 'ICO1', '10099001', '', 'Cu / XLPE / LSHF 1X16', 268, 10.9],
  ],
};
const BOM: WorkbookSheet = {
  name: 'Cable Materials',
  rows: [
    ['Customer Code', 'Item Code', 'Cable Material Number', 'Raw Material', 'Weight', 'Unit/Km'],
    ['N2XH', 'ICO1', '10099001', 'CR01', 135.23, 'kg'],
    ['N2XH', 'ICO1', '10099001', 'A-ECAP10', 2, 'PCS'],
    ['N2XH', 'ICO1', '10099001', 'TAPE', 4, 'm2'],
  ],
};
const PARAMS: WorkbookSheet = {
  name: 'Sheet1',
  rows: [
    ['Material Number', 'Description', 'Family', 'Voltage', 'Nb.Cores', 'CPR', 'Water resistance '],
    [10099001, 'Cu / XLPE / LSHF 1X16', 'LV', 0.6, 1, 'B2ca', 'AD7'],
  ],
};

describe('cable workbook import', () => {
  it('reads material number, specs and BOM from one file and keeps source units', () => {
    const { cables, errors } = parseCableWorkbook([LIST, BOM, PARAMS]);
    assert.deepEqual(errors, []);
    assert.equal(cables.length, 1);
    const cable = cables[0];
    assert.equal(cable.materialNumber, '10099001');
    assert.equal(cable.outerDiameterMm, 10.9);
    assert.equal(cable.weightKgKm, 268);
    assert.deepEqual(cable.bomLines.map((l) => l.uom), ['kg', 'pcs', 'm2']);
    assert.equal(cable.attributes.family, 'LV');
    assert.equal(cable.attributes.cores, '1');
    assert.equal(cable.parameters.CPR, 'B2ca');
    assert.equal(cable.parameters['Water resistance'], 'AD7');
    assert.deepEqual(cable.warnings, []);
  });

  it('flags repeated materials, bad quantities and missing data instead of dropping them', () => {
    const { cables } = parseCableWorkbook([
      {
        name: 'x',
        rows: [
          ['Material Number', 'Raw Material', 'Weight', 'Unit'],
          ['10099002', 'CR01', 5, 'kg'],
          ['10099002', 'CR01', 0, 'litre'],
        ],
      },
    ]);
    const warnings = cables[0].warnings.join(' | ');
    assert.equal(cables[0].bomLines.length, 2);
    assert.match(warnings, /more than once/);
    assert.match(warnings, /greater than 0/);
    assert.match(warnings, /not recognised/);
    assert.match(warnings, /description is missing/);
  });

  it('reports a file with no material number column', () => {
    const { cables, errors } = parseCableWorkbook([{ name: 'x', rows: [['A', 'B'], [1, 2]] }]);
    assert.equal(cables.length, 0);
    assert.equal(errors.length, 1);
  });

  it('imports an exported workbook back unchanged', () => {
    const first = parseCableWorkbook([LIST, BOM, PARAMS]).cables[0];
    const { warnings, ...cable } = first;
    const again = parseCableWorkbook(buildCableWorkbook(cable)).cables[0];
    assert.deepEqual(again, first);
  });

  const official = 'data/source/Energya Cable Master Data.xlsx';
  it('reads a cable from the official factory workbook', { skip: !existsSync(official) }, () => {
    const wb = (XLSX as any).default ?? XLSX;
    const book = wb.readFile(official);
    const sheets = book.SheetNames.map((name: string) => ({ name, rows: wb.utils.sheet_to_json(book.Sheets[name], { header: 1, defval: '' }) }));
    const cable = parseCableWorkbook(sheets).cables.find((c) => c.materialNumber === '10009487');
    assert.ok(cable);
    assert.equal(cable.bomLines.length, 8);
    assert.equal(cable.weightKgKm, 268);
    assert.equal(cable.outerDiameterMm, 10.9);
  });
});
