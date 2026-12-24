import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IMPORT_CABLE_COLUMNS, type ImportBomLine } from './cableImport';
import { buildImportRowReview, type StagedRowForReview } from './cableImportReview';

const line = (rawMaterialCode: string, consumption: number, processStage = 'SHEATH'): ImportBomLine => ({ sheetRow: 2, materialNumber: 'M-1', rawMaterialCode, consumption, uom: 'kg', processStage });
const staged = (over: Partial<StagedRowForReview> = {}): StagedRowForReview => ({
  id: 'r1', materialNumber: 'M-1', existingMaterial: true, status: 'PENDING_APPROVAL', proposedChange: null, bom: [],
  values: { 'Material No.': 'M-1', 'C2 No.': 'C2-9', Designation: 'Cable', Sheath: 'LSHF', Cores: '4', 'Weight kg/km': '1234.5' }, ...over,
});
const cable = { materialNumber: 'M-1', itemCode: 'C2-9', description: 'Cable', sheath: 'PVC', cores: '4', weight: 1000, diameter: 0, armour: 'SWA' };
const field = (r: ReturnType<typeof buildImportRowReview>, label: string) => r.fields.find((f) => f.label === label)!;

describe('R13-14.1 what the approver sees (pure rules)', () => {
  it('every template column in order, compared with the cable now; a column not given keeps the current value', () => {
    const r = buildImportRowReview(staged(), { cable, bom: [] }, new Map());
    assert.deepEqual(r.fields.map((f) => f.label), [...IMPORT_CABLE_COLUMNS]);
    assert.deepEqual([field(r, 'Sheath').state, field(r, 'Sheath').file, field(r, 'Sheath').current], ['CHANGED', 'LSHF', 'PVC']);
    assert.equal(field(r, 'Cores').state, 'SAME');
    assert.deepEqual([field(r, 'Armour').state, field(r, 'Armour').current], ['NOT_GIVEN', 'SWA']);
    assert.deepEqual([field(r, 'Outer Diameter mm').state, field(r, 'Outer Diameter mm').current], ['NOT_GIVEN', '']);
    assert.equal(field(r, 'C2 No.').keptByRule, false);
    const other = buildImportRowReview(staged(), { cable: { ...cable, itemCode: 'C2-1' }, bom: [] }, new Map());
    assert.deepEqual([field(other, 'C2 No.').state, field(other, 'C2 No.').keptByRule], ['SAME', true]);
  });

  it('a new cable: what is given is NEW, the rest is not given, and there is nothing to compare with', () => {
    const r = buildImportRowReview(staged({ existingMaterial: false, bom: [line('RM-1', 0.004)] }), null, new Map([['RM-1', 'Copper']]));
    assert.equal(field(r, 'Sheath').state, 'NEW');
    assert.equal(field(r, 'Outer Diameter mm').state, 'NOT_GIVEN');
    assert.equal(r.fields.every((f) => f.current === null), true);
    assert.deepEqual(r.bom.map((l) => [l.rawMaterialCode, l.description, l.consumption, l.state]), [['RM-1', 'Copper', 0.004, 'ADDED']]);
    assert.equal(r.bomKept, false);
  });

  it('every BOM line with its state, the removed ones included; an empty stage is OTHER', () => {
    const current = [
      { rawMaterialCode: 'SAME', processStage: 'OTHER', consumption: 1, uom: 'kg' },
      { rawMaterialCode: 'MORE', processStage: 'SHEATH', consumption: 1, uom: 'kg' },
      { rawMaterialCode: 'GONE', processStage: 'SHEATH', consumption: 3, uom: 'kg' },
    ];
    const r = buildImportRowReview(staged({ bom: [line('SAME', 1, ''), line('MORE', 1234.5), line('ADD', 2)] }), { cable, bom: current }, new Map());
    assert.deepEqual(r.bom.map((l) => [l.rawMaterialCode, l.state, l.consumption, l.currentConsumption]), [['SAME', 'SAME', 1, 1], ['MORE', 'CHANGED', 1234.5, 1], ['ADD', 'ADDED', 2, null], ['GONE', 'REMOVED', null, 3]]);
  });

  it('a file with no BOM keeps the current BOM of an existing cable; a new cable without one has nothing kept', () => {
    const kept = buildImportRowReview(staged(), { cable, bom: [{ rawMaterialCode: 'A', processStage: '', consumption: 1, uom: 'kg' }] }, new Map());
    assert.deepEqual([kept.bomKept, kept.bom], [true, []]);
    assert.equal(buildImportRowReview(staged({ existingMaterial: false }), null, new Map()).bomKept, false);
  });

  it('a decided row shows the stored values and the stored change, not a live comparison', () => {
    const r = buildImportRowReview(
      staged({ status: 'APPROVED_APPLIED', bom: [line('MORE', 2.5)], proposedChange: { sheath: { from: 'PVC', to: 'LSHF' }, 'BOM MORE (sheath)': { from: '2 kg', to: '2.5 kg' }, 'BOM GONE (sheath)': { from: '1 kg', to: 'removed' } } }),
      { cable: { ...cable, sheath: 'SOMETHING ELSE' }, bom: [] },
      new Map(),
    );
    assert.equal(r.live, false);
    assert.deepEqual([field(r, 'Sheath').state, field(r, 'Sheath').current], ['CHANGED', 'PVC']);
    assert.equal(field(r, 'Cores').current, null);
    assert.deepEqual(r.bom.map((l) => [l.rawMaterialCode, l.state, l.currentConsumption]), [['MORE', 'CHANGED', 2], ['GONE', 'REMOVED', 1]]);
  });
});
