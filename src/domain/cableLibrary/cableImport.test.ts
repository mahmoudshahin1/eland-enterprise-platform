import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS, cableImportDecisionGate, canUploadCableImport, missingColumns, proposedBomChangeOf, proposedChangeOf, readImportBomLines, readImportCableRows,
  importApprovalBlockers, importChangeForExistingCable, repeatedBomLineProblems, sameImportBom, storedImportNumber,
} from './cableImport';

const header = [...IMPORT_CABLE_COLUMNS];
const cableRow = (over: Record<string, string> = {}) => {
  const v: Record<string, string> = { 'Material No.': 'M-1', 'C2 No.': 'C2-1', Designation: 'Cu/XLPE 0.6/1 kV 4x16', Voltage: '0.6/1', 'Size mm2': '16', Cores: '4', ...over };
  return header.map((h) => v[h] ?? '');
};

describe('R13-9 the import workbook (pure rules)', () => {
  it('a workbook missing a column is refused by the column\'s name, whatever its case or punctuation', () => {
    const without = header.filter((h) => h !== 'Armour' && h !== 'Standard');
    assert.deepEqual(readImportCableRows([without, ['M-1', 'x']]).missingColumns, ['Armour', 'Standard']);
    assert.deepEqual(missingColumns(header.map((h) => h.toUpperCase().replace(/\./g, '')), IMPORT_CABLE_COLUMNS), []);
    assert.deepEqual(readImportBomLines([['Material No.', 'Raw Material Code']]).missingColumns, ['Consumption', 'UoM', 'Process Stage']);
  });

  it('reads the cables with their row numbers, skips blank rows, and names each row that cannot be staged', () => {
    const out = readImportCableRows([header, cableRow(), header.map(() => ''), cableRow({ 'Material No.': '' }), cableRow({ 'Material No.': 'M-2', Designation: '' }), cableRow({ 'Material No.': 'm-1' }), cableRow({ 'Material No.': 'M-3' })]);
    assert.deepEqual(out.rows.map((r) => [r.sheetRow, r.materialNumber]), [[2, 'M-1'], [7, 'M-3']]);
    assert.deepEqual(out.problems, ['Row 4: the Material No. is empty.', 'Row 5: the Designation is empty.', 'Row 6: Material No. m-1 is already on row 2.']);
  });

  it('reads BOM lines and names a bad one', () => {
    const out = readImportBomLines([[...IMPORT_BOM_COLUMNS], ['M-1', 'RM-CU', '1,5', 'kg', 'conductor'], ['M-1', 'RM-XL', '0', 'kg', ''], ['M-1', 'RM-PV', '2', '', '']]);
    assert.deepEqual(out.lines.map((l) => [l.rawMaterialCode, l.consumption, l.processStage]), [['RM-CU', 1.5, 'conductor']]);
    assert.deepEqual(out.problems, ['BOM row 3: the Consumption must be a number above zero.', 'BOM row 4: the UoM is empty.']);
  });

  it('an existing material\'s change lists only the fields the file states and that differ; an empty cell changes nothing', () => {
    const row = readImportCableRows([header, cableRow({ Designation: 'New text', Sheath: 'LSHF', 'Weight kg/km': '1200,0', Insulation: '' })]).rows[0];
    const change = proposedChangeOf(row, { description: 'Old text', sheath: 'PVC', weight: '1200', insulation: 'XLPE', voltage: '0.6/1', cores: '4', conductorSize: '16' });
    assert.deepEqual(change, { description: { from: 'Old text', to: 'New text' }, sheath: { from: 'PVC', to: 'LSHF' } });
    assert.deepEqual(proposedChangeOf(row, { description: 'New text', sheath: 'lshf', weight: 1200, voltage: '0.6/1', cores: '4', conductorSize: '16' }), {});
  });

  it('who uploads: Technical Office engineers and managers; not Sales, customers or Admin by role alone', () => {
    assert.equal(canUploadCableImport(['TECHNICAL_OFFICE_ENGINEER']), true);
    assert.equal(canUploadCableImport(['TECHNICAL_OFFICE_MANAGER']), true);
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'SYSTEM_ADMINISTRATOR', 'CUSTOMER_USER', 'COSTING_MANAGER']) assert.equal(canUploadCableImport([role]), false, role);
    assert.equal(canUploadCableImport([]), false);
  });

  it('who decides: the manager role only, never the uploader; Admin, engineers and the Section Head label alone give nothing', () => {
    const gate = (roleCodes: string[], userId: string, uploadedByUserId = 'up') => cableImportDecisionGate({ roleCodes, userId, uploadedByUserId });
    assert.equal(gate(['TECHNICAL_OFFICE_MANAGER'], 'other').allowed, true);
    assert.equal(gate(['TECHNICAL_OFFICE_MANAGER'], 'up').allowed, false, 'not their own upload, whatever the role');
    assert.match(gate(['TECHNICAL_OFFICE_MANAGER'], 'up').reason ?? '', /another Technical Office manager/);
    for (const roles of [['SYSTEM_ADMINISTRATOR'], ['TECHNICAL_OFFICE_ENGINEER'], ['SALES_REPRESENTATIVE'], ['CUSTOMER_USER'], []]) assert.equal(gate(roles, 'other').allowed, false, roles.join());
    assert.equal(gate(['SYSTEM_ADMINISTRATOR', 'TECHNICAL_OFFICE_MANAGER'], 'other').allowed, true, 'a person who really holds the manager role may, whatever else they hold');
    assert.equal(gate(['TECHNICAL_OFFICE_MANAGER'], undefined as unknown as string).allowed, true);
  });

  it('R13-14.1: weight and outer diameter are empty or a clear number above zero, named by row and column', () => {
    const ok = readImportCableRows([header, cableRow({ 'Weight kg/km': '1,234.5', 'Outer Diameter mm': '' })]);
    assert.deepEqual([ok.problems, ok.rows[0].values['Weight kg/km'], ok.rows[0].values['Outer Diameter mm']], [[], '1234.5', '']);
    const bad = readImportCableRows([header, cableRow({ 'Weight kg/km': 'heavy', 'Outer Diameter mm': '0' }), cableRow({ 'Material No.': 'M-2', 'Weight kg/km': '1,234' })]);
    assert.match(bad.problems.join(' | '), /Row 2, column Outer Diameter mm: the value must be a number above zero\./);
    assert.match(bad.problems.join(' | '), /Row 2, column Weight kg\/km: "heavy" is not a number\./);
    assert.match(bad.problems.join(' | '), /Row 3, column Weight kg\/km: "1,234" can be read two ways/);
  });

  it('R13-14.1: a formula with no result and an Excel error are named by sheet, row and column; row numbers follow the sheet', () => {
    const broken: unknown[] = cableRow();
    broken[header.indexOf('Sheath')] = { value: null, text: '#REF!', error: true };
    const out = readImportCableRows([[], [], header, [], broken, cableRow({ 'Material No.': 'M-2' })]);
    assert.deepEqual(out.problems, ['Sheet "Cables", row 5, column Sheath: the cell holds the Excel error #REF!.']);
    assert.deepEqual(out.rows.map((r) => r.sheetRow), [6]);
    const bom = readImportBomLines([[...IMPORT_BOM_COLUMNS], ['M-1', 'RM', { value: null, text: '', formulaWithoutValue: true }, 'kg', '']]);
    assert.match(bom.problems[0], /^Sheet "BOM", row 2, column Consumption: the formula has no saved result/);
    assert.deepEqual(readImportBomLines([[...IMPORT_BOM_COLUMNS], ['M-1', 'RM', '1,234', 'kg', '']]).problems.map((p) => /two ways/.test(p)), [true]);
  });

  it('R13-14.1: a template column twice is refused by name; an unknown column with a value is noted, an empty one is not', () => {
    assert.deepEqual(readImportCableRows([[...header, 'Sheath'], cableRow()]).problems, ['The "Cables" sheet has the column Sheath more than once.']);
    assert.deepEqual(readImportBomLines([[...IMPORT_BOM_COLUMNS, 'UoM']]).problems, ['The "BOM" sheet has the column UoM more than once.']);
    const noted = readImportCableRows([[...header, 'Colour', 'Empty'], [...cableRow(), 'red', '']]);
    assert.deepEqual(noted.notes, ['Column Colour is not in the template and was not read.']);
    assert.deepEqual(readImportCableRows([header, cableRow()]).notes, []);
    assert.deepEqual(readImportBomLines([[...IMPORT_BOM_COLUMNS], ['M-1', 'RM', '1', 'kg', '', 'x']]).notes, ['BOM sheet: column F (no heading) is not in the template and was not read.']);
  });

  it('R13-14.1: an empty BOM stage and OTHER are the same line, in the repeat check and in the comparisons', () => {
    const line = (processStage: string, sheetRow: number) => ({ sheetRow, materialNumber: 'M-1', rawMaterialCode: 'RM', consumption: 1, uom: 'kg', processStage });
    assert.match(repeatedBomLineProblems([line('', 2), line('other', 3)])[0], /BOM row 3: RM is repeated for M-1 in the other stage \(first on row 2\)/);
    assert.deepEqual(repeatedBomLineProblems([line('', 2), line('sheath', 3)]), []);
    assert.deepEqual(proposedBomChangeOf([line('', 2)], [{ rawMaterialCode: 'RM', processStage: 'OTHER', consumption: 1, uom: 'kg' }]), {});
    assert.equal(sameImportBom([line('', 2)], [line('OTHER', 2)]), true);
    assert.equal(sameImportBom([line('', 2)], [line('SHEATH', 2)]), false);
  });

  it('R13-14.1: a stored figure means one number or is refused, for the review and for approval alike', () => {
    for (const [stored, value] of [['1234.5', 1234.5], ['1,234.5', 1234.5], ['1.234', 1.234], ['1e-7', 1e-7], [0.004, 0.004]] as const) assert.deepEqual(storedImportNumber(stored), { ok: true, value }, String(stored));
    for (const stored of ['1,235', 'heavy', '0', '-2']) assert.equal(storedImportNumber(stored).ok, false, stored);
    assert.deepEqual(importChangeForExistingCable({ 'Weight kg/km': '1,234.5' }, { weight: 1000 }).data, { weight: 1234.5 });
    assert.deepEqual(importChangeForExistingCable({ 'Weight kg/km': '1,234.5' }, { weight: 1234.5 }).changedFields, []);
    assert.deepEqual(importChangeForExistingCable({ 'Weight kg/km': '1,235' }, { weight: 1000 }).data, {});
  });

  it('R13-14.1: why approval would refuse a row, and nothing for a row it would take', () => {
    const bom = [{ sheetRow: 3, materialNumber: 'M', rawMaterialCode: 'RM', consumption: 0, uom: 'kg', processStage: '' }];
    const row = (over: Partial<Parameters<typeof importApprovalBlockers>[0]> = {}) => ({ materialNumber: 'm', existingMaterial: false, values: {}, bom: [], ...over });
    assert.deepEqual(importApprovalBlockers(row(), null), []);
    assert.deepEqual(importApprovalBlockers(row({ existingMaterial: true }), 'M'), []);
    assert.match(importApprovalBlockers(row(), 'M')[0], /^Material number M entered the Cable Master after/);
    assert.match(importApprovalBlockers(row({ existingMaterial: true }), null)[0], /^Cable m is no longer/);
    assert.match(importApprovalBlockers(row({ values: { 'Weight kg/km': '1,235' }, bom }), null)[0], /column Weight kg\/km: "1,235".*BOM row 3, column Consumption.*Reject it and upload the file again\.$/);
  });

  it('R13-14.1: the list of BOM changes and approval use one rule of "the same quantity" (six decimals) and pair repeated lines', () => {
    const line = (consumption: number) => ({ sheetRow: 2, materialNumber: 'M', rawMaterialCode: 'RM', consumption, uom: 'kg', processStage: 'SHEATH' });
    const now = (consumption: number, processStage = 'SHEATH') => ({ rawMaterialCode: 'RM', consumption, uom: 'KG', processStage });
    for (const [file, held] of [[0.0000104, 0.00001], [0.0000109, 0.00001], [2, 2.0000001], [2, 2.000001]]) {
      assert.equal(Object.keys(proposedBomChangeOf([line(file)], [now(held)])).length === 0, sameImportBom([line(file)], [{ ...now(held) }]), `${file} ${held}`);
    }
    assert.deepEqual(proposedBomChangeOf([line(2), line(1)], [now(1, ''), now(2, 'SHEATH')]), { 'BOM RM (sheath)': { from: '—', to: '1 kg' }, 'BOM RM': { from: '1 KG', to: 'removed' } });
    assert.deepEqual(proposedBomChangeOf([{ ...line(2), processStage: 'OTHER' }, { ...line(1), processStage: 'SHEATH' }], [now(2, ''), now(1, 'SHEATH')]), {});
  });
});
