import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { describe, it } from 'node:test';
import { listSheets, readRows } from './workbookReader';
import { normalizeCode } from './normalize';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const CABLES_FILE = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');
const MBOM_FILE = path.join(FIXTURE_DIR, 'Energya_C2_Data_3_MBOM.xlsx');

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

describe('Import Center Task 3: streaming workbook reader', () => {
  it('lists the 7 sheets of file 1 in declared order', async (t) => {
    if (!(await exists(CABLES_FILE))) return t.skip(`fixture not found: ${CABLES_FILE}`);
    const sheets = await listSheets({ path: CABLES_FILE, kind: 'xlsx' });
    assert.deepEqual(
      sheets.map((s) => s.name),
      ['Read Me', 'Cables', 'Drums', 'Put-up to Drums', 'Drums Used per Cable', 'Customer Groups', 'All Materials']
    );
    assert.deepEqual(sheets.map((s) => s.index), [0, 1, 2, 3, 4, 5, 6]);
  });

  it('reads the first Cables data row by position, matching the sheet listSheets names "Cables"', async (t) => {
    if (!(await exists(CABLES_FILE))) return t.skip(`fixture not found: ${CABLES_FILE}`);
    const sheets = await listSheets({ path: CABLES_FILE, kind: 'xlsx' });
    const cablesIndex = sheets.find((s) => s.name === 'Cables')!.index;
    const rows: { rowNumber: number; cells: unknown[] }[] = [];
    for await (const row of readRows({ path: CABLES_FILE, kind: 'xlsx' }, cablesIndex, { limit: 2 })) {
      rows.push(row);
    }
    assert.equal(rows.length, 2);
    assert.equal(rows[0].cells[0], 'Material No.'); // header row
    assert.equal(normalizeCode(rows[1].cells[0] as never), '10000001');
    assert.ok(String(rows[1].cells[2]).startsWith('Al / XLPE / PVC 12/20 kV'));
  });

  it('cross-checks the positional sheet match: the header row read at each index names the columns listSheets says belong to that sheet', async (t) => {
    if (!(await exists(CABLES_FILE))) return t.skip(`fixture not found: ${CABLES_FILE}`);
    const file = { path: CABLES_FILE, kind: 'xlsx' as const };
    const sheets = await listSheets(file);
    const expectedFirstHeaderCell: Record<string, string> = {
      Cables: 'Material No.',
      Drums: 'Drum No.',
      'Put-up to Drums': 'Put-up',
      'Drums Used per Cable': 'Material No.',
      'Customer Groups': 'Customer Group',
      'All Materials': 'Material No.',
    };
    for (const sheet of sheets) {
      const expected = expectedFirstHeaderCell[sheet.name];
      if (!expected) continue; // "Read Me" has no tabular header; skip it here.
      let header: unknown[] | undefined;
      for await (const row of readRows(file, sheet.index, { limit: 1 })) {
        header = row.cells;
        break;
      }
      assert.equal(header?.[0], expected, `sheet "${sheet.name}" at index ${sheet.index}`);
    }
  });

  it('counts MBOM rows by streaming, with bounded memory growth', async (t) => {
    if (!(await exists(MBOM_FILE))) return t.skip(`fixture not found: ${MBOM_FILE}`);
    const sheets = await listSheets({ path: MBOM_FILE, kind: 'xlsx' });
    const mbomIndex = sheets.find((s) => s.name === 'MBOM (Preferred Routing)')!.index;

    if (global.gc) global.gc();
    const rssBefore = process.memoryUsage().rss;

    let count = 0;
    for await (const _row of readRows({ path: MBOM_FILE, kind: 'xlsx' }, mbomIndex)) {
      count += 1;
    }

    const rssAfter = process.memoryUsage().rss;
    const growthMb = (rssAfter - rssBefore) / (1024 * 1024);

    // header + 425,746 data rows.
    assert.equal(count, 425747);
    assert.ok(growthMb < 300, `expected RSS growth under 300 MB, got ${growthMb.toFixed(1)} MB`);
  });

  it('normalizeCode preserves integer-valued numeric codes without a trailing .0', () => {
    assert.equal(normalizeCode(10000001), '10000001');
  });

  it('normalizeCode preserves leading zeros already read as text', () => {
    assert.equal(normalizeCode('00123'), '00123');
  });
});
