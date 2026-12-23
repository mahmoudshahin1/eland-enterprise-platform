import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrumMasterRecord } from '../../types';
import { classifyDrumExcelRows, OPTIONAL_DRUM_TEMPLATE_HEADERS } from '../drumMasterExcelImport';

const existing: DrumMasterRecord = {
  id: 'drm-D1', drumCode: 'D1', description: 'Wooden', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, clearanceMm: 50, maxWeight: 2500, emptyDrumNetWeightKg: 180,
  laggedEmptyDrumNetWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null,
  dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE', capacityUom: 'CONFIGURATION_REQUIRED', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const base = { 'Drum Code': 'D1', Flange: 1400, Barrel: 800, 'Inner Width': 900, 'Outer Width': 1050, Capacity: 2500, 'Clearance Mm': 50, 'Max Load Kg': 2500, 'Empty Drum Net Weight Kg': 180, Description: 'Wooden' };

describe('R13-7B the owner\'s lagged weights are importable by drum code (optional columns)', () => {
  it('the three columns are named', () => {
    assert.deepEqual([...OPTIONAL_DRUM_TEMPLATE_HEADERS], ['Lagged Empty Drum Net Weight Kg', 'Lagged Outer Diameter Mm', 'Lagged Outer Width Mm']);
  });
  it('a file with no lagged columns changes nothing (UNCHANGED), and the lagged values already stored are kept', () => {
    const [row] = classifyDrumExcelRows({ rows: [base], existing: [{ ...existing, laggedEmptyDrumNetWeightKg: 205 }] });
    assert.equal(row.status, 'UNCHANGED');
    assert.equal(row.uploaded?.laggedEmptyDrumNetWeightKg, 205);
  });
  it('lagged values in the file update that drum by its code: the preview lists each changed field', () => {
    const [row] = classifyDrumExcelRows({ rows: [{ ...base, 'Lagged Empty Drum Net Weight Kg': 205, 'Lagged Outer Diameter Mm': 1460, 'Lagged Outer Width Mm': 1110 }], existing: [existing] });
    assert.equal(row.status, 'UPDATE');
    assert.deepEqual(row.changes.map((c) => [c.field, c.existing, c.uploaded]), [
      ['Lagged Empty Drum Net Weight Kg', null, 205],
      ['Lagged Outer Diameter Mm', null, 1460],
      ['Lagged Outer Width Mm', null, 1110],
    ]);
    assert.equal(row.uploaded?.emptyDrumNetWeightKg, 180, 'the weight without lagging is untouched');
  });
  it('a blank lagged cell leaves what is stored (it never clears it and never invents a value)', () => {
    const [row] = classifyDrumExcelRows({ rows: [{ ...base, 'Lagged Empty Drum Net Weight Kg': '' }], existing: [{ ...existing, laggedEmptyDrumNetWeightKg: 205 }] });
    assert.equal(row.status, 'UNCHANGED');
    assert.equal(row.uploaded?.laggedEmptyDrumNetWeightKg, 205);
  });
  it('negative: a lagged value that is zero, negative or not a number rejects that row, naming the column', () => {
    for (const bad of [0, -3, 'heavy']) {
      const [row] = classifyDrumExcelRows({ rows: [{ ...base, 'Lagged Empty Drum Net Weight Kg': bad }], existing: [existing] });
      assert.equal(row.status, 'ERROR', String(bad));
      assert.ok(row.errors.some((e) => e.field === 'Lagged Empty Drum Net Weight Kg'));
    }
  });
  it('a new drum can carry its lagged values from the first upload', () => {
    const [row] = classifyDrumExcelRows({ rows: [{ ...base, 'Drum Code': 'D9', 'Lagged Outer Width Mm': 1111 }], existing: [existing] });
    assert.equal(row.status, 'NEW');
    assert.equal(row.uploaded?.laggedOuterWidthMm, 1111);
  });
});
