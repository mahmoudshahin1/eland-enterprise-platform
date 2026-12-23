import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS, cableImportDecisionGate, canUploadCableImport, missingColumns, proposedChangeOf, readImportBomLines, readImportCableRows,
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
});
