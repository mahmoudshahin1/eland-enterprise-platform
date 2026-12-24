import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrumMasterRecord } from '../../types';
import {
  IMPORT_CABLE_DRUM_COLUMNS,
  IMPORT_DRUM_COLUMNS,
  classifyImportDrums,
  drumRowProblem,
  readImportCableDrumRows,
  readImportDrumRows,
  type ImportDrumColumn,
} from './importDrumSheets';
import type { ImportCell } from './importCells';

const GOOD: Partial<Record<ImportDrumColumn, string | number>> = { 'Drum Code': 'D-1', Flange: 1000, Barrel: 500, 'Inner Width': 600, 'Outer Width': 700, Capacity: 2000 };
const header = [...IMPORT_DRUM_COLUMNS];
const drumLine = (over: Partial<Record<ImportDrumColumn, unknown>> = {}) => header.map((c) => (({ ...GOOD, ...over }) as Record<string, unknown>)[c] ?? '');
const listLine = (material: string, drum: string, length: unknown, mark = '') => [material, drum, length, mark];
const lists = (...lines: unknown[][]) => readImportCableDrumRows([[...IMPORT_CABLE_DRUM_COLUMNS], ...lines]);

describe('the Drums sheet', () => {
  it('reads real values, keeps the Excel row number after a blank row, and leaves an empty cell empty', () => {
    const read = readImportDrumRows([header, [], drumLine({ Capacity: { value: 1234.5, text: '1,235' } as ImportCell })]);
    assert.deepEqual(read.problems, []);
    assert.equal(read.rows[0].sheetRow, 3);
    assert.equal(read.rows[0].values.Capacity, '1234.5');
    assert.equal(read.rows[0].values['Empty Drum Net Weight Kg'], '');
  });

  it('refuses "1,234" typed as text, an Excel error and a date, naming sheet, row and column', () => {
    const read = readImportDrumRows([
      header,
      drumLine({ Flange: '1,234' }),
      drumLine({ 'Drum Code': 'D-2', Barrel: { value: null, text: '#N/A', error: true } as ImportCell }),
      drumLine({ 'Drum Code': 'D-3', Capacity: { value: null, text: '6/10', format: 'date' } as ImportCell }),
    ]);
    assert.equal(read.rows.length, 0);
    assert.match(read.problems[0], /^Sheet "Drums", row 2, column Flange: "1,234" can be read two ways/);
    assert.match(read.problems[1], /^Sheet "Drums", row 3, column Barrel: the cell holds the Excel error #N\/A/);
    assert.match(read.problems[2], /^Sheet "Drums", row 4, column Capacity: the cell holds a date/);
  });

  it('refuses a drum code twice whatever its letter case, and a column written twice', () => {
    assert.match(readImportDrumRows([header, drumLine(), drumLine({ 'Drum Code': 'd-1' })]).problems[0], /row 3: Drum Code d-1 is already on row 2/);
    assert.match(readImportDrumRows([[...header, 'Flange'], drumLine()]).problems[0], /The "Drums" sheet has the column Flange more than once/);
  });

  it('an empty sheet or a header alone says nothing; rows without the template header are refused by the missing columns', () => {
    assert.deepEqual(readImportDrumRows([]).rows, []);
    assert.deepEqual(readImportDrumRows([header]).missingColumns, []);
    assert.ok(readImportDrumRows([['D-1', 1000, 500]]).missingColumns.includes('Flange'));
  });

  it('the lagged columns are optional, and an unknown column is noted', () => {
    const short = header.slice(0, 10);
    const read = readImportDrumRows([[...short, 'Price'], [...drumLine().slice(0, 10), 12]]);
    assert.deepEqual(read.missingColumns, []);
    assert.equal(read.rows[0].values['Lagged Outer Width Mm'], '');
    assert.deepEqual(read.notes, ['Drums sheet: column Price is not in the template and was not read.']);
  });

  it('is classified by the Drum Master rules, with the file row in the message', () => {
    const rows = readImportDrumRows([header, drumLine({ Barrel: 1200 })]).rows;
    const [bad] = classifyImportDrums(rows, []);
    assert.equal(bad.status, 'ERROR');
    assert.match(drumRowProblem(bad), /^Sheet "Drums", row 2 \(D-1\): Barrel is greater than or equal to Flange\./);
    const existing = { id: 'x', drumCode: 'D-1', flange: 1000, barrel: 500, innerWidth: 600, outerWidth: 700, capacity: 2000, maxWeight: 2000, clearanceMm: 50 } as DrumMasterRecord;
    assert.equal(classifyImportDrums(readImportDrumRows([header, drumLine({ Flange: '' })]).rows, [{ ...existing, description: 'Old' }])[0].status, 'UNCHANGED');
  });
});

describe('the Cable drums sheet', () => {
  it('a single row is the default by itself; several rows take the one marked Yes', () => {
    const read = lists(listLine('M-1', 'D-1', 500), listLine('M-2', 'D-1', 500), listLine('M-2', 'D-2', 1000, 'yes'));
    assert.deepEqual(read.problems, []);
    assert.deepEqual(read.rows.map((r) => [r.materialNumber, r.drumCode, r.lengthM, r.isDefault]), [['M-1', 'D-1', 500, true], ['M-2', 'D-1', 500, false], ['M-2', 'D-2', 1000, true]]);
  });

  it('two marked, or several rows with none marked, is refused by row', () => {
    assert.match(lists(listLine('M-1', 'D-1', 500, 'Yes'), listLine('m-1', 'D-2', 500, 'Yes')).problems[0], /rows 2 and 3: M-1 has more than one default/);
    assert.match(lists(listLine('M-1', 'D-1', 500), listLine('M-1', 'D-2', 500)).problems[0], /rows 2 and 3: M-1 has several drums and none is the default/);
  });

  it('the same drum may be there with two lengths, never twice with one', () => {
    assert.deepEqual(lists(listLine('M-1', 'D-1', 500, 'Yes'), listLine('M-1', 'D-1', 250)).problems, []);
    assert.match(lists(listLine('M-1', 'D-1', 500, 'Yes'), listLine('M-1', 'd-1', 500)).problems[0], /row 3: M-1 already has drum d-1 with 500 m on row 2/);
  });

  it('a length must be a clear number above zero, and Default is Yes or empty', () => {
    assert.match(lists(listLine('M-1', 'D-1', '1,000')).problems[0], /row 2, column Length per drum \(m\): "1,000" can be read two ways/);
    assert.match(lists(listLine('M-1', 'D-1', 0)).problems[0], /the value must be a number above zero/);
    assert.match(lists(listLine('M-1', 'D-1', '')).problems[0], /the value must be a number above zero/);
    assert.match(lists(listLine('M-1', 'D-1', 500, 'No')).problems[0], /column Default: write Yes or leave the cell empty/);
    assert.match(lists(listLine('M-1', '', 500)).problems[0], /the Material No. and the Drum Code are both needed/);
  });
});
