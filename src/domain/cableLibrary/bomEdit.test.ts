import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readBomEdits } from './bomEdit';

it('reads corrected BOMs: the same material is added up, and what is wrong is said', () => {
  const ok = readBomEdits([{ rowId: 'r', weightKgKm: '90', lines: [{ code: 'A1', quantity: '10', uom: 'KG' }, { code: 'a1', quantity: 5, uom: 'kg' }, { code: 'NEW', quantity: 1, uom: 'm2', description: ' Tape ' }] }]);
  assert.deepEqual(ok, { ok: true, edits: [{ rowId: 'r', weightKgKm: 90, lines: [{ code: 'A1', quantity: 15, uom: 'kg', description: null, stage: '' }, { code: 'NEW', quantity: 1, uom: 'm2', description: 'Tape', stage: '' }] }] });
  const stages = readBomEdits([{ rowId: 'r', lines: [{ code: 'A1', quantity: 1, uom: 'kg', stage: 'SHEATH' }, { code: 'A1', quantity: 2, uom: 'kg', stage: 'INSULATION' }] }]);
  assert.ok(stages.ok && stages.edits[0].lines.length === 2, 'one material in two stages stays two lines');
  assert.deepEqual(readBomEdits(undefined), { ok: true, edits: [] });
  const line = { code: 'A1', quantity: 1, uom: 'kg' };
  for (const [bad, words] of [
    ['x', /could not be read/], [[{ lines: [line] }], /could not be read/], [[{ rowId: 'r', lines: [] }], /at least one material/], [[{ rowId: 'r', lines: [{ ...line, quantity: 0 }] }], /above zero/],
    [[{ rowId: 'r', lines: [{ ...line, uom: 'm' }] }], /kg, m2 or pcs/], [[{ rowId: 'r', lines: [{ ...line, code: 'A B' }] }], /not a material code/], [[{ rowId: 'r', lines: [line], weightKgKm: 'x' }], /weight/],
    [[{ rowId: 'r', lines: [line] }, { rowId: 'r', lines: [line] }], /could not be read/],
  ] as const) {
    const r = readBomEdits(bad);
    assert.ok(r.ok === false);
    assert.match(r.error, words);
  }
});
