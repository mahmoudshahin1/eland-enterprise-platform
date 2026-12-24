import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { describe, it } from 'node:test';
import { classifyExclusion, detectHeaderRow, discoverWorkbook } from './discovery';
import type { WorkbookFile, WorkbookRow } from './workbookReader';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const VARIANT_DIR = path.join(FIXTURE_DIR, 'variants');

const FILE_1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');
const FILE_2 = path.join(FIXTURE_DIR, 'Energya_C2_Data_2_DBOM_Routing.xlsx');
const FILE_3 = path.join(FIXTURE_DIR, 'Energya_C2_Data_3_MBOM.xlsx');

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function xlsx(p: string): WorkbookFile {
  return { path: p, kind: 'xlsx' };
}

describe('Import Center Task 4: workbook discovery', () => {
  it('excludes the Read Me sheet (by name) in all three real files', async (t) => {
    for (const f of [FILE_1, FILE_2, FILE_3]) {
      if (!(await exists(f))) return t.skip(`fixture not found: ${f}`);
    }
    for (const f of [FILE_1, FILE_2, FILE_3]) {
      const discovery = await discoverWorkbook(xlsx(f));
      const readMe = discovery.sheets.find((s) => s.sheetName === 'Read Me');
      assert.ok(readMe, `no "Read Me" sheet found in ${f}`);
      assert.equal(readMe!.excludedReason, 'README');
    }
  });

  it('does not exclude real data sheets', async (t) => {
    if (!(await exists(FILE_1)) || !(await exists(FILE_2)) || !(await exists(FILE_3))) {
      return t.skip('fixtures not found');
    }
    const d1 = await discoverWorkbook(xlsx(FILE_1));
    assert.equal(d1.sheets.find((s) => s.sheetName === 'Cables')!.excludedReason, null);
    assert.equal(d1.sheets.find((s) => s.sheetName === 'Drums')!.excludedReason, null);
    const d2 = await discoverWorkbook(xlsx(FILE_2));
    assert.equal(d2.sheets.find((s) => s.sheetName === 'DBOM Items')!.excludedReason, null);
    const d3 = await discoverWorkbook(xlsx(FILE_3));
    assert.equal(d3.sheets.find((s) => s.sheetName === 'MBOM (Preferred Routing)')!.excludedReason, null);
  });

  it('detects header row 1 on real sheets with confidence >= 0.8', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const discovery = await discoverWorkbook(xlsx(FILE_1));
    for (const name of ['Cables', 'Drums', 'Put-up to Drums']) {
      const sheet = discovery.sheets.find((s) => s.sheetName === name)!;
      assert.equal(sheet.header?.rowNumber, 1, name);
      assert.ok((sheet.header?.confidence ?? 0) >= 0.8, `${name}: confidence ${sheet.header?.confidence}`);
    }
  });

  it('detects the header on row 4 in a variant with a 3-row title block, with row 1 as an alternative', async (t) => {
    const f = path.join(VARIANT_DIR, 'variant_title_block_header_row4.xlsx');
    if (!(await exists(f))) return t.skip(`variant not found: ${f}; run scripts/c2/makeVariantFixtures.ts`);
    const discovery = await discoverWorkbook(xlsx(f));
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Data')!;
    assert.equal(sheet.header?.rowNumber, 4);
    assert.ok((sheet.header?.confidence ?? 0) >= 0.6, `confidence ${sheet.header?.confidence}`);
    assert.ok(sheet.header?.alternatives.some((a) => a.rowNumber === 1), 'row 1 should appear as an alternative');
  });

  it('a renamed sheet is still discovered with the same columns', async (t) => {
    const f = path.join(VARIANT_DIR, 'variant_renamed_sheet.xlsx');
    if (!(await exists(f))) return t.skip(`variant not found: ${f}; run scripts/c2/makeVariantFixtures.ts`);
    const discovery = await discoverWorkbook(xlsx(f));
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Kabel Liste')!;
    assert.ok(sheet, 'renamed sheet "Kabel Liste" should be discovered');
    assert.equal(sheet.excludedReason, null);
    assert.equal(sheet.header?.rowNumber, 1);
    const headerNames = sheet.columns.map((c) => c.header);
    assert.ok(headerNames.includes('Material No.'));
    assert.ok(headerNames.includes('Designation'));
  });

  it('duplicate header names get stable, de-duplicated keys', async (t) => {
    const f = path.join(VARIANT_DIR, 'variant_duplicate_header.xlsx');
    if (!(await exists(f))) return t.skip(`variant not found: ${f}; run scripts/c2/makeVariantFixtures.ts`);
    const discovery = await discoverWorkbook(xlsx(f));
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const keys = sheet.columns.map((c) => c.key);
    assert.ok(keys.includes('Designation'));
    assert.ok(keys.includes('Designation (2)'));
  });

  it('a blank header cell is kept as "Column N" with its real data samples', async (t) => {
    const f = path.join(VARIANT_DIR, 'variant_blank_header_column.xlsx');
    if (!(await exists(f))) return t.skip(`variant not found: ${f}; run scripts/c2/makeVariantFixtures.ts`);
    const discovery = await discoverWorkbook(xlsx(f));
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const blankCol = sheet.columns.find((c) => c.header === '');
    assert.ok(blankCol, 'a column with blank header should still be profiled');
    assert.match(blankCol!.key, /^Column \d+$/);
    assert.ok(blankCol!.samples.length > 0, 'the blank-header column should still carry real sample values');
  });

  it('a reordered column set and an extra trailing column are both discovered', async (t) => {
    const f = path.join(VARIANT_DIR, 'variant_reordered_extra_column.xlsx');
    if (!(await exists(f))) return t.skip(`variant not found: ${f}; run scripts/c2/makeVariantFixtures.ts`);
    const discovery = await discoverWorkbook(xlsx(f));
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const byHeader = new Map(sheet.columns.map((c) => [c.header, c]));
    assert.ok(byHeader.has('Material No.'));
    assert.ok(byHeader.has('C2 No.'));
    assert.ok(byHeader.has('Notes (internal)'), 'the extra trailing column should be profiled');
    assert.ok(byHeader.get('Notes (internal)')!.samples.length > 0);
  });

  it('the MBOM sheet reports dataRowCount 425746 and only a bounded sample', async (t) => {
    if (!(await exists(FILE_3))) return t.skip(`fixture not found: ${FILE_3}`);
    const discovery = await discoverWorkbook(xlsx(FILE_3));
    const sheet = discovery.sheets.find((s) => s.sheetName === 'MBOM (Preferred Routing)')!;
    assert.equal(sheet.dataRowCount, 425746);
    assert.ok(sheet.sample.length <= 50);
  });

  it('classifyExclusion treats a prose-only, single-column sheet as INSTRUCTIONS regardless of name', () => {
    const rows: WorkbookRow[] = [
      { rowNumber: 1, cells: ['Every sheet has filters in the header row, use them to find what you need quickly.'] },
      { rowNumber: 2, cells: ['Prices and costs are intentionally left out of this export for confidentiality reasons.'] },
    ];
    assert.equal(classifyExclusion('Tip', rows), 'INSTRUCTIONS');
  });

  it('detectHeaderRow returns null for an empty sheet', () => {
    assert.equal(detectHeaderRow([]), null);
  });

  it('classifyExclusion preserves legacy instruction worksheet exclusion for Unicode-escaped names', () => {
    const legacyReadMe = String.fromCodePoint(0x0627, 0x0642, 0x0631, 0x0623, 0x0646, 0x064a);
    const legacyInstructions = String.fromCodePoint(0x062a, 0x0639, 0x0644, 0x064a, 0x0645, 0x0627, 0x062a);
    const legacyNotes = String.fromCodePoint(0x0645, 0x0644, 0x0627, 0x062d, 0x0638, 0x0627, 0x062a);
    assert.equal(classifyExclusion(legacyReadMe, []), 'README');
    assert.equal(classifyExclusion(legacyInstructions, []), 'INSTRUCTIONS');
    assert.equal(classifyExclusion(legacyNotes, []), 'NOTES');
  });
});
