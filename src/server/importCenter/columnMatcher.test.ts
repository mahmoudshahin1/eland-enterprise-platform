import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { describe, it } from 'node:test';
import { proposeMapping, suggestDataType } from './columnMatcher';
import { discoverWorkbook } from './discovery';
import type { ColumnProfile } from './discovery';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const VARIANT_DIR = path.join(FIXTURE_DIR, 'variants');
const FILE_1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function col(header: string, index: number): ColumnProfile {
  return { key: header || `Column ${index + 1}`, header, index, nonEmpty: 1, distinctSample: 1, inferredType: 'text', samples: [header] };
}

describe('Import Center Task 5: column mapping proposals', () => {
  it('maps "Material No." to materialNumber at 0.95 (exact alias)', () => {
    const [proposal] = proposeMapping('c2_cable', [col('Material No.', 0)]);
    assert.equal(proposal.targetField, 'materialNumber');
    assert.equal(proposal.confidence, 0.95);
    assert.equal(proposal.matchReason, 'EXACT_ALIAS');
    assert.equal(proposal.ambiguous, false);
  });

  it('"C2 No." never maps to customerCode (D1)', () => {
    const [proposal] = proposeMapping('c2_cable', [col('C2 No.', 0)]);
    assert.equal(proposal.targetField, 'sourceAltNo');
    assert.ok(!proposal.candidates.some((c) => c.field === 'customerCode'));
  });

  it('"Customer Group" never maps to customerCode either (D1)', () => {
    const [proposal] = proposeMapping('c2_cable', [col('Customer Group', 0)]);
    assert.equal(proposal.targetField, 'customerGroup');
    assert.ok(!proposal.candidates.some((c) => c.field === 'customerCode'));
  });

  it('"Core Diameter mm" proposes no target field at all for a drum sheet (D2: not even ambiguous)', () => {
    const [proposal] = proposeMapping('c2_drum', [col('Core Diameter mm', 0)]);
    assert.equal(proposal.targetField, null);
    assert.equal(proposal.matchReason, 'NONE');
    assert.equal(proposal.ambiguous, false);
    assert.ok(!proposal.candidates.some((c) => c.field === 'barrel'));
  });

  it('"Total Width mm" proposes no target field for either outerWidth or innerWidth (D2)', () => {
    const [proposal] = proposeMapping('c2_drum', [col('Total Width mm', 0)]);
    assert.equal(proposal.targetField, null);
    assert.ok(!proposal.candidates.some((c) => c.field === 'outerWidth' || c.field === 'innerWidth'));
  });

  it('"Max Load kg" proposes no target field for maxWeight (D2)', () => {
    const [proposal] = proposeMapping('c2_drum', [col('Max Load kg', 0)]);
    assert.equal(proposal.targetField, null);
    assert.ok(!proposal.candidates.some((c) => c.field === 'maxWeight'));
  });

  it('"Component No." never proposes rawMaterialCode (D4: that field does not exist here)', () => {
    const [proposal] = proposeMapping('c2_dbom_item', [col('Component No.', 0)]);
    assert.equal(proposal.targetField, 'componentNo');
    assert.ok(!proposal.candidates.some((c) => c.field === 'rawMaterialCode'));
  });

  it('an unknown column stays unmapped (targetField null), not silently assigned', () => {
    const [proposal] = proposeMapping('c2_cable', [col('Extra Note', 0)]);
    assert.equal(proposal.targetField, null);
    assert.equal(proposal.matchReason, 'NONE');
  });

  it('a renamed column maps by fuzzy similarity, always marked ambiguous', () => {
    const [proposal] = proposeMapping('c2_cable', [col('Mat. Number', 0)]);
    assert.equal(proposal.targetField, 'materialNumber');
    assert.equal(proposal.matchReason, 'FUZZY');
    assert.equal(proposal.ambiguous, true);
  });

  it('two columns proposing the same field are both marked ambiguous', () => {
    const proposals = proposeMapping('c2_cable', [col('Material No.', 0), col('MaterialNo', 1)]);
    assert.ok(proposals.every((p) => p.ambiguous));
  });

  it('real Cables sheet and its column-reordered variant propose the identical header->field mapping', async (t) => {
    const variantFile = path.join(VARIANT_DIR, 'variant_reordered_extra_column.xlsx');
    if (!(await exists(FILE_1)) || !(await exists(variantFile))) {
      return t.skip('fixtures not found; run scripts/c2/makeVariantFixtures.ts');
    }
    const real = await discoverWorkbook({ path: FILE_1, kind: 'xlsx' });
    const realSheet = real.sheets.find((s) => s.sheetName === 'Cables')!;
    const realMapping = new Map(
      proposeMapping('c2_cable', realSheet.columns)
        .filter((p) => p.targetField)
        .map((p) => [p.sourceHeader, p.targetField])
    );

    const variant = await discoverWorkbook({ path: variantFile, kind: 'xlsx' });
    const variantSheet = variant.sheets.find((s) => s.sheetName === 'Cables')!;
    const variantMapping = new Map(
      proposeMapping('c2_cable', variantSheet.columns)
        .filter((p) => p.targetField)
        .map((p) => [p.sourceHeader, p.targetField])
    );

    for (const [header, field] of realMapping) {
      assert.equal(variantMapping.get(header), field, `header "${header}"`);
    }
  });

  it('suggestDataType ranks c2_cable highest for a real Cables-shaped header set', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const discovery = await discoverWorkbook({ path: FILE_1, kind: 'xlsx' });
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const [top] = suggestDataType(sheet.columns);
    assert.equal(top.dataType, 'c2_cable');
    assert.ok(top.confidence >= 0.5, `confidence ${top.confidence}`);
  });

  it('a drum-shaped header set never suggests c2_cable as the top guess', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const discovery = await discoverWorkbook({ path: FILE_1, kind: 'xlsx' });
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Drums')!;
    const [top] = suggestDataType(sheet.columns);
    assert.equal(top.dataType, 'c2_drum');
  });
});
