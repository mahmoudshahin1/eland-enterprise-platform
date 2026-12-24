import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { readCableImportWorkbook } from './cableImportWorkbook';
import { IMPORT_BOM_COLUMNS, IMPORT_BOM_SHEET, IMPORT_CABLE_COLUMNS, IMPORT_CABLES_SHEET, readImportBomLines, readImportCableRows } from '../../domain/cableLibrary/cableImport';
import { hiddenRowNotes, mergedCellProblems } from '../../domain/cableLibrary/importSheetLayout';

/** R13-14.1: what is read from real workbook bytes (no database). */
/** The zip reader that comes with xlsx (not exported to ES modules), to damage one sheet of a file. */
const { CFB } = createRequire(import.meta.url)('xlsx') as typeof XLSX;
type Value = string | number | XLSX.CellObject | null;
const cable = (over: Record<string, Value> = {}): Value[] => {
  const v: Record<string, Value> = { 'Material No.': 'M-1', Designation: 'Cable', 'Weight kg/km': 1200, 'Outer Diameter mm': 24, ...over };
  return IMPORT_CABLE_COLUMNS.map((c) => v[c] ?? null);
};
const bomLine = (over: Record<string, Value> = {}): Value[] => {
  const v: Record<string, Value> = { 'Material No.': 'M-1', 'Raw Material Code': 'RM', Consumption: 1, UoM: 'kg', 'Process Stage': 'SHEATH', ...over };
  return IMPORT_BOM_COLUMNS.map((c) => v[c] ?? null);
};
const sheet = (rows: Value[][]): XLSX.WorkSheet => {
  const ws = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map((v) => (v && typeof v === 'object' ? 0 : v))));
  rows.forEach((r, i) => r.forEach((v, j) => { if (v && typeof v === 'object') ws[XLSX.utils.encode_cell({ r: i, c: j })] = v; }));
  return ws;
};
function bytes(cables: Value[][], bom: Value[][] = [bomLine()], opts: { type?: XLSX.BookType; more?: Record<string, Value[][]>; layout?: (cables: XLSX.WorkSheet, bom: XLSX.WorkSheet) => void } = {}): Buffer {
  const wb = XLSX.utils.book_new();
  const c = sheet([[...IMPORT_CABLE_COLUMNS], ...cables]);
  const b = sheet([[...IMPORT_BOM_COLUMNS], ...bom]);
  opts.layout?.(c, b);
  XLSX.utils.book_append_sheet(wb, c, IMPORT_CABLES_SHEET);
  XLSX.utils.book_append_sheet(wb, b, IMPORT_BOM_SHEET);
  for (const [name, rows] of Object.entries(opts.more ?? {})) XLSX.utils.book_append_sheet(wb, sheet(rows), name);
  return XLSX.write(wb, { type: 'buffer', bookType: opts.type ?? 'xlsx', cellStyles: true }) as Buffer;
}
const read = (b: Buffer) => {
  const w = readCableImportWorkbook(b);
  return { w, cables: readImportCableRows(w.cables), bom: readImportBomLines(w.bom!) };
};
const problems = (b: Buffer) => {
  const r = read(b);
  return [...r.cables.problems, ...r.bom.problems].join(' | ');
};
const at = (name: string) => IMPORT_CABLE_COLUMNS.indexOf(name as (typeof IMPORT_CABLE_COLUMNS)[number]);
const n = (v: number, z: string): XLSX.CellObject => ({ t: 'n', v, z });

describe('R13-14.1 the cable workbook read from its bytes', () => {
  for (const type of ['xlsx', 'xlsm', 'xls'] as const) {
    it(`${type}: real values, a leading-zero code, and dates, times, percentages, errors refused by sheet, row and column`, () => {
      const good = read(bytes([cable({ 'Material No.': n(1234, '000000'), 'Weight kg/km': n(1234.5, '#,##0') })], [bomLine({ 'Material No.': n(1234, '000000'), Consumption: n(0.0123, '0.00') })], { type }));
      assert.deepEqual([good.cables.problems, good.bom.problems], [[], []]);
      assert.deepEqual([good.cables.rows[0].materialNumber, good.cables.rows[0].values['Weight kg/km'], good.bom.lines[0].consumption], ['001234', '1234.5', 0.0123]);
      const bad = problems(bytes([cable({ Voltage: n(46301, 'd-mmm'), 'Size mm2': n(0.5, 'h:mm'), 'Weight kg/km': n(46143, 'm/d/yy'), 'Outer Diameter mm': n(0.24, '0%') })], [bomLine({ Consumption: n(0.05, '0%') })], { type }));
      for (const column of ['Voltage', 'Size mm2', 'Weight kg/km']) assert.match(bad, new RegExp(`Sheet "Cables", row 2, column ${column}: the cell holds a date or a time.*as Text`), column);
      assert.match(problems(bytes([cable({ 'Outer Diameter mm': n(0.24, '0%') })], [bomLine({ Consumption: n(0.05, '0%') })], { type })), /column Outer Diameter mm: the cell is formatted as a percentage.*BOM row 2, column Consumption: the cell is formatted as a percentage/);
    });
  }

  it('a number format that only holds the sign as text is not a percentage, and a percentage in a text column is its value', () => {
    const out = read(bytes([cable({ 'Weight kg/km': n(5, '0" %"'), Family: n(0.5, '0%') })]));
    assert.deepEqual([out.cables.problems, out.cables.rows[0].values['Weight kg/km'], out.cables.rows[0].values.Family], [[], '5', '0.5']);
  });

  it('a code typed as a number is taken only when shown as its digits; a reformatted one is refused', () => {
    assert.equal(problems(bytes([cable({ 'Material No.': 500123, 'C2 No.': n(7, '0000') })], [bomLine({ 'Material No.': 500123 })])), '');
    const bad = problems(bytes([cable({ 'Material No.': n(12, '"MAT-"0000'), 'C2 No.': n(123456, '000-000') })], [bomLine({ 'Raw Material Code': n(1.5, 'General') })]));
    for (const column of ['Material No.', 'C2 No.', 'Raw Material Code']) assert.match(bad, new RegExp(`column ${column.replace('.', '\\.')}: the code is a number shown as`), column);
  });

  it('a merge over template data cells is refused naming the range; one above the header or outside the template columns is not', () => {
    const merged = (ref: string, on: 'cables' | 'bom' = 'cables') => {
      const w = readCableImportWorkbook(bytes([cable(), cable({ 'Material No.': 'M-2' })], [bomLine(), bomLine({ 'Raw Material Code': 'RM2' })], { layout: (c, b) => { (on === 'cables' ? c : b)['!merges'] = [XLSX.utils.decode_range(ref)]; } }));
      return on === 'cables' ? mergedCellProblems(w.cables, w.layout.cables.merges, IMPORT_CABLE_COLUMNS, 'Cables') : mergedCellProblems(w.bom!, w.layout.bom.merges, IMPORT_BOM_COLUMNS, 'BOM');
    };
    assert.match(merged('D2:D3')[0], /^Sheet "Cables": the cells D2:D3 are merged/);
    assert.match(merged('F2:G2')[0], /F2:G2/);
    assert.match(merged('O2:P2')[0], /O2:P2/);
    assert.match(merged('D1:D2')[0], /D1:D2/);
    assert.match(merged('E2:E3', 'bom')[0], /^Sheet "BOM": the cells E2:E3/);
    assert.deepEqual([merged('Q2:R3'), merged('Q1:Q2'), merged('A10:O10'), merged('D2:D9').length], [[], [], [], 1]);
    assert.deepEqual(merged('D3:D9'), [], 'only one data cell');
  });

  it('hidden rows are read and counted by sheet; other sheets that hold values are named, empty ones are not', () => {
    const out = read(bytes([cable(), cable({ 'Material No.': 'M-2' })], [bomLine()], { layout: (c) => { c['!rows'] = [{}, {}, { hidden: true }, { hidden: true }]; }, more: { BOMs: [['x']], Empty: [[]] } }));
    assert.equal(out.cables.rows.length, 2);
    assert.deepEqual(hiddenRowNotes(out.w.cables, out.w.layout.cables.hiddenRows, 'Cables'), ['1 hidden row on the "Cables" sheet was read and will be imported.']);
    assert.deepEqual(hiddenRowNotes(out.w.bom!, out.w.layout.bom.hiddenRows, 'BOM'), []);
    assert.deepEqual(out.w.otherSheets, ['BOMs']);
  });

  it('a code of 12 to 15 digits in General format is its exact digits; a longer one is refused, Excel having lost some', () => {
    const code = 123456789012;
    const out = read(bytes([cable({ 'Material No.': code, 'C2 No.': 100000000000000 })], [bomLine({ 'Material No.': code })]));
    assert.deepEqual([out.cables.problems, out.bom.problems, out.cables.rows[0].materialNumber, out.cables.rows[0].c2No, out.bom.lines[0].materialNumber], [[], [], '123456789012', '100000000000000', '123456789012']);
    assert.match(problems(bytes([cable({ 'Material No.': 1234567890123456 })])), /column Material No\.: the code is a number of more than 15 digits/);
    assert.match(problems(bytes([cable({ 'Material No.': n(123456789012, '0.00E+00') })])), /column Material No\.: the code is a number shown as/);
  });

  it('a sheet that cannot be read: another one is named and the upload goes on; "Cables" or "BOM" is refused in plain words', () => {
    const broken = (index: number) => {
      const zip = CFB.read(bytes([cable()], [bomLine()], { more: { Notes: [['x']] } }), { type: 'buffer' });
      const part = CFB.find(zip, `/xl/worksheets/sheet${index}.xml`)!;
      part.content = Buffer.from('');
      part.size = 0;
      return CFB.write(zip, { type: 'buffer', fileType: 'zip' }) as Buffer;
    };
    const other = readCableImportWorkbook(broken(3));
    assert.deepEqual([other.unreadableSheets, other.otherSheets, readImportCableRows(other.cables).rows.length], [['Notes'], [], 1]);
    assert.throws(() => readCableImportWorkbook(broken(1)), /The "Cables" sheet could not be read/);
    assert.throws(() => readCableImportWorkbook(broken(2)), /The "BOM" sheet could not be read/);
  });
});
