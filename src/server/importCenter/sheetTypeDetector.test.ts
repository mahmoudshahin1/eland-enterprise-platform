import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { describe, it } from 'node:test';
import type { ColumnProfile } from './discovery';
import { discoverWorkbook } from './discovery';
import { detectSheetType, TYPE_SIGNATURES, AMBIGUOUS_CONFIDENCE_CAP, type DetectableType } from './sheetTypeDetector';
import { FIELD_CATALOG, isRawSourceType, RAW_SOURCE_TYPES } from './fieldCatalog';
import headerFixture from './fixtures/c2HeaderRows.json';

type Hdrs = { sheetName: string; headers: string[] }[];
const files = (headerFixture as unknown as { files: Record<string, Hdrs> }).files;
const F1 = files['Energya_C2_Data_1_Cables_Drums.xlsx'];
const F2 = files['Energya_C2_Data_2_DBOM_Routing.xlsx'];
const F3 = files['Energya_C2_Data_3_MBOM.xlsx'];

function cols(headers: string[], distinct: Record<string, number> = {}): ColumnProfile[] {
  return headers.map((h, index) => ({
    key: h, header: h, index, nonEmpty: 100, distinctSample: 5, inferredType: 'text' as const, samples: [],
    ...(distinct[h] !== undefined ? { distinctAll: distinct[h] } : {}),
  }));
}
const sheet = (list: Hdrs, name: string) => list.find((s) => s.sheetName === name)!.headers;
// Real distinct counts of the Type column over the whole sheet (measured on the real file 1).
const CABLES_TYPE = { Type: 1 };
const ALL_MATERIALS_TYPE = { Type: 12 };

const EXPECT_1: [string, DetectableType, Record<string, number>][] = [
  ['Cables', 'c2_cable', CABLES_TYPE],
  ['Drums', 'c2_drum', {}],
  ['Put-up to Drums', 'c2_putup_drum', {}],
  ['Drums Used per Cable', 'c2_drum_usage', {}],
  ['Customer Groups', 'raw_customer_groups', {}],
  ['All Materials', 'raw_all_materials', ALL_MATERIALS_TYPE],
];

function shuffled<T>(a: T[]): T[] {
  const b = [...a];
  let seed = 7;
  for (let i = b.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const j = seed % (i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

describe('sheet type detection by column signature (F1 / D7)', () => {
  it('detects every sheet of the three real files from header rows, no overrides', () => {
    for (const [name, type, distinct] of EXPECT_1) {
      const d = detectSheetType(cols(sheet(F1, name), distinct));
      assert.equal(d.type, type, `${name}: ${d.reason}`);
      assert.equal(d.ambiguous, false, name);
      assert.ok(d.confidence >= 0.8, `${name} confidence ${d.confidence}`);
    }
    for (const [name, type] of [['DBOM', 'c2_dbom'], ['DBOM Items', 'c2_dbom_item'], ['Routings', 'c2_routing']] as const) {
      const d = detectSheetType(cols(sheet(F2, name)));
      assert.equal(d.type, type, name);
      assert.ok(d.confidence >= 0.8, name);
    }
    const mbom = detectSheetType(cols(sheet(F3, 'MBOM (Preferred Routing)')));
    assert.equal(mbom.type, 'c2_mbom');
    assert.ok(mbom.confidence >= 0.8);
  });

  it('All Materials is never c2_cable and Put-up to Drums is never c2_drum (the E2E regression)', () => {
    const allMat = detectSheetType(cols(sheet(F1, 'All Materials'), ALL_MATERIALS_TYPE));
    assert.notEqual(allMat.type, 'c2_cable');
    assert.ok(isRawSourceType(allMat.type));
    const putup = detectSheetType(cols(sheet(F1, 'Put-up to Drums')));
    assert.equal(putup.type, 'c2_putup_drum');
    assert.notEqual(putup.type, 'c2_drum');
  });

  it('is independent of sheet order and column order (reordered headers, extra column, renamed sheet name is irrelevant)', () => {
    for (const [name, type, distinct] of EXPECT_1) {
      const reordered = detectSheetType(cols(shuffled(sheet(F1, name)), distinct));
      assert.equal(reordered.type, type, `reordered ${name}`);
      const extra = detectSheetType(cols([...sheet(F1, name), 'Remarks', 'Extra Column 2'], distinct));
      assert.equal(extra.type, type, `extra column ${name}`);
    }
    const dbom = detectSheetType(cols(shuffled([...sheet(F2, 'DBOM Items'), 'Notes'])));
    assert.equal(dbom.type, 'c2_dbom_item');
    // header text spacing/case/punctuation variants
    const variant = detectSheetType(cols(sheet(F1, 'Drums').map((h) => h.toUpperCase().replace(/\./g, ''))));
    assert.equal(variant.type, 'c2_drum');
  });

  it('Cables and All Materials share identical headers: only the Type variety separates them', () => {
    assert.deepEqual(sheet(F1, 'Cables'), sheet(F1, 'All Materials'));
    assert.equal(detectSheetType(cols(sheet(F1, 'Cables'), { Type: 1 })).type, 'c2_cable');
    assert.equal(detectSheetType(cols(sheet(F1, 'Cables'), { Type: 5 })).type, 'raw_all_materials');
  });

  it('marks near-ties ambiguous with low confidence and picks nothing', () => {
    // Identical headers and no variety information: cannot tell Cables from All Materials.
    const noInfo = detectSheetType(cols(sheet(F1, 'Cables')));
    assert.equal(noInfo.type, null);
    assert.equal(noInfo.ambiguous, true);
    assert.ok(noInfo.confidence <= AMBIGUOUS_CONFIDENCE_CAP);
    assert.ok(noInfo.candidates.some((c) => c.type === 'c2_cable') && noInfo.candidates.some((c) => c.type === 'raw_all_materials'));
    // Two distinct Type values: inconclusive as well.
    assert.equal(detectSheetType(cols(sheet(F1, 'Cables'), { Type: 2 })).ambiguous, true);
    // A header row that matches no signature yields no type and is not "ambiguous".
    const none = detectSheetType(cols(['Foo', 'Bar', 'Baz']));
    assert.equal(none.type, null);
    assert.equal(none.ambiguous, false);
  });

  it('has a signature for every catalog data type and every raw-source type', () => {
    for (const t of Object.keys(FIELD_CATALOG)) assert.ok(TYPE_SIGNATURES[t as DetectableType], `no signature for ${t}`);
    for (const t of RAW_SOURCE_TYPES) assert.ok(TYPE_SIGNATURES[t]);
    for (const t of RAW_SOURCE_TYPES) assert.ok(!(t in FIELD_CATALOG), 'raw-source types must not be promotable catalog types');
  });
});

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
async function exists(p: string) {
  try { await fs.access(p); return true; } catch { return false; }
}

describe('sheet type detection against the real workbooks (full discovery, no overrides)', () => {
  it('file 1 and file 2', async (t) => {
    const f1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');
    const f2 = path.join(FIXTURE_DIR, 'Energya_C2_Data_2_DBOM_Routing.xlsx');
    if (!(await exists(f1)) || !(await exists(f2))) return t.skip('fixtures not found');
    const want: Record<string, string | null> = {
      Cables: 'c2_cable', Drums: 'c2_drum', 'Put-up to Drums': 'c2_putup_drum', 'Drums Used per Cable': 'c2_drum_usage',
      'Customer Groups': 'raw_customer_groups', 'All Materials': 'raw_all_materials', 'Read Me': null,
      DBOM: 'c2_dbom', 'DBOM Items': 'c2_dbom_item', Routings: 'c2_routing',
    };
    for (const f of [f1, f2]) {
      const disc = await discoverWorkbook({ path: f, kind: 'xlsx' });
      for (const s of disc.sheets) {
        const got = s.excludedReason ? null : detectSheetType(s.columns).type;
        assert.equal(got, want[s.sheetName], `${path.basename(f)} / ${s.sheetName}`);
      }
    }
  });
});

describe('sheet type detection on the real-header variants (renamed sheet, reordered/extra column, title block)', () => {
  it('detects c2_cable from headers regardless of sheet name or header row', async (t) => {
    const dir = path.join(FIXTURE_DIR, 'variants');
    const names = ['variant_renamed_sheet', 'variant_reordered_extra_column', 'variant_title_block_header_row4', 'variant_duplicate_header', 'variant_blank_header_column'];
    if (!(await exists(path.join(dir, `${names[0]}.xlsx`)))) return t.skip('variant fixtures not found');
    for (const n of names) {
      const disc = await discoverWorkbook({ path: path.join(dir, `${n}.xlsx`), kind: 'xlsx' });
      const s = disc.sheets.find((x) => !x.excludedReason)!;
      const d = detectSheetType(s.columns);
      assert.equal(d.type, 'c2_cable', `${n} / ${s.sheetName}: ${d.reason}`);
      assert.equal(d.ambiguous, false);
    }
  });
});
