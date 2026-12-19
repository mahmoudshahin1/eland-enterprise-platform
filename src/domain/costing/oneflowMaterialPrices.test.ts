import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ONEFLOW_PRICE_SOURCE,
  parseOneflowMaterialDump,
  planOneflowMaterialPriceImport,
  summarizeMaterialPricePlan,
} from './oneflowMaterialPrices';

const FIXTURE = fs.readFileSync(path.join(process.cwd(), 'scripts', 'costing', 'fixtures', 'oneflow_sql_materials.sample.sql'), 'utf8');
const ELAND = ['ALR1', 'CUR1', 'XLS1', 'PVS1', 'TPS1', 'NOP1', 'ZER1', 'JPY1'];

test('reads the sql_materials rows pg_restore writes (null, escaped tab, date)', () => {
  const rows = parseOneflowMaterialDump(FIXTURE);
  assert.equal(rows.length, 9);
  const xl = rows.find((r) => r.code === 'XLS1')!;
  assert.equal(xl.description, 'XLPE sample\twith tab');
  assert.equal(xl.price, 1234.5);
  assert.equal(xl.changedOn, '2026-11-21');
  assert.equal(rows.find((r) => r.code === 'NOP1')!.price, null);
  assert.equal(rows.find((r) => r.code === 'TPS1')!.changedOn, null);
  assert.equal(rows.find((r) => r.code === 'ALR1')!.metal, 'AL');
  assert.throws(() => parseOneflowMaterialDump('nothing here'), /No sql_materials table data found/);
});

test('plans DRAFT prices per tonne only for priced non-metal Eland materials', () => {
  const plan = planOneflowMaterialPriceImport(parseOneflowMaterialDump(FIXTURE), { elandCodes: ELAND, existing: [] });
  const created = plan.filter((a) => a.action === 'create');
  assert.deepEqual(
    created.map((a) => a.action === 'create' && [a.draft.rawMaterialCode, a.draft.price, a.draft.currency, a.draft.uom, a.draft.priceBasis, a.draft.effectiveFrom]),
    [
      ['XLS1', 1234.5, 'USD', 'MT', 'PER_TON', '2026-11-21'],
      ['PVS1', 900, 'LE', 'MT', 'PER_TON', '2026-11-22'],
      ['TPS1', 3100, 'EUR', 'MT', 'PER_TON', null],
    ]
  );
  const reason = (code: string) => {
    const a = plan.find((x) => x.oneflowCode === code)!;
    return a.action === 'skip' ? a.reason : 'create';
  };
  assert.match(reason('ALR1'), /LME/);
  assert.match(reason('CUR1'), /LME/);
  assert.equal(reason('NOP1'), 'no price in OneFlow');
  assert.equal(reason('ZER1'), 'no price in OneFlow');
  assert.match(reason('JPY1'), /currency JPY is not supported/);
  assert.equal(reason('UNK1'), 'not an Eland raw material');
  assert.deepEqual(summarizeMaterialPricePlan(plan).create, 3);
});

test('running again skips what it already imported, but not a rejected one or a changed price', () => {
  const rows = parseOneflowMaterialDump(FIXTURE);
  const existing = [
    { rawMaterialCode: 'XLS1', price: 1234.5, currency: 'USD', uom: 'MT', source: `${ONEFLOW_PRICE_SOURCE} sample.sql`, workflowStatus: 'DRAFT' },
    { rawMaterialCode: 'PVS1', price: 900, currency: 'LE', uom: 'MT', source: `${ONEFLOW_PRICE_SOURCE} sample.sql`, workflowStatus: 'REJECTED' },
    { rawMaterialCode: 'TPS1', price: 3000, currency: 'EUR', uom: 'MT', source: `${ONEFLOW_PRICE_SOURCE} sample.sql`, workflowStatus: 'APPROVED' },
    // A price someone typed by hand with the same numbers is not this import's.
    { rawMaterialCode: 'TPS1', price: 3100, currency: 'EUR', uom: 'MT', source: 'Manual Costing Team proposal', workflowStatus: 'APPROVED' },
  ];
  const plan = planOneflowMaterialPriceImport(rows, { elandCodes: ELAND, existing });
  const actionOf = (code: string) => plan.find((a) => a.oneflowCode === code)!;
  assert.deepEqual(actionOf('XLS1'), { oneflowCode: 'XLS1', action: 'skip', reason: 'already imported' });
  assert.equal(actionOf('PVS1').action, 'create', 'a rejected import may be proposed again');
  assert.equal(actionOf('TPS1').action, 'create', 'OneFlow has a new price');
});

test('never plans anything but drafts (no approval fields)', () => {
  const plan = planOneflowMaterialPriceImport(parseOneflowMaterialDump(FIXTURE), { elandCodes: ELAND, existing: [] });
  for (const a of plan) {
    if (a.action !== 'create') continue;
    assert.deepEqual(Object.keys(a.draft).sort(), ['comment', 'currency', 'effectiveFrom', 'price', 'priceBasis', 'rawMaterialCode', 'source', 'uom']);
  }
});
