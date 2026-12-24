import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { resolveWorkbookImportRows, workbookFromArrayBuffer } from './importPipelineService';

test('C2 workbook import resolves sheet and kind from an Excel payload', () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet([{ SpecificationCode: 'CB-001', 'Cable Desc': 'Test cable' }]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Cable_Master');
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const parsed = resolveWorkbookImportRows(workbookFromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
  assert.equal(parsed.kind, 'cables');
  assert.equal(parsed.sheetName, 'Cable_Master');
  assert.equal(parsed.rows[0].SpecificationCode, 'CB-001');
});
