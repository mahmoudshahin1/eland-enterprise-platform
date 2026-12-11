import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { analyzeWorkbook } from './importWorkbookAnalysis';

test('analyzeWorkbook identifies aliases, formulas, unknown columns and duplicate keys without evaluating formulas', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Material No', 'Cable Description', 'Mystery', 'Price'],
    ['C-001', '0.6/1kV cable', 'x', 10],
    ['C-001', '0.6/1kV cable', 'y', 11],
  ]);
  ws.D2 = { t: 'n', v: 10, f: '1+9' };
  XLSX.utils.book_append_sheet(wb, ws, 'Cable_Master');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Notes'], ['other']]), 'Notes');
  const result = analyzeWorkbook(wb, { requestedKind: 'cables', fingerprint: 'fixture' });
  assert.equal(result.selectedSheet, 'Cable_Master');
  assert.equal(result.detectedKind, 'cables');
  assert.ok(result.sheets[0].columns.find((column) => column.source === 'Material No')?.mappedTo === 'materialNumber');
  assert.equal(result.sheets[0].columns.find((column) => column.source === 'Mystery')?.method, 'unmapped');
  assert.equal(result.sheets[0].formulaCellCount, 1);
  assert.equal(result.relationships.find((item) => item.key === 'materialNumber')?.duplicateCount, 1);
  assert.ok(result.warnings.some((warning) => /formula/i.test(warning)));
  assert.ok(result.warnings.some((warning) => /unmapped/i.test(warning)));
  assert.ok(result.warnings.some((warning) => /multiple/i.test(warning)));
});
