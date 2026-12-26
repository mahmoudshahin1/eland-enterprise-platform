import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { validateImportFile } from './importFileSecurity';

test('rejects legacy and macro-enabled Excel formats', () => {
  assert.throws(() => validateImportFile(new Uint8Array([1]), 'legacy.xls'), /Only \.xlsx and \.csv/);
  assert.throws(() => validateImportFile(new Uint8Array([1]), 'macro.xlsm'), /Only \.xlsx and \.csv/);
});

test('allows CSV and rejects a malformed XLSX ZIP', () => {
  validateImportFile(new TextEncoder().encode('code,description\nA,Test'), 'materials.csv');
  assert.throws(() => validateImportFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'materials.xlsx'), /ZIP/);
});
