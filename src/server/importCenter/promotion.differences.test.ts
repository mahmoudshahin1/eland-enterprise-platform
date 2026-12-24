import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CABLE_DIFF_FIELDS, DRUM_DIFF_FIELDS, differences, hasValueDifference } from './promotion';

const cableMaster = { description: 'Al / XLPE / PVC', diameter: 26.7, weight: 268 };
const kinds = (d: ReturnType<typeof differences>) => d.map((x) => `${x.field}:${x.kind}`);

describe('Import Center Task 9: differences() marker', () => {
  it('numeric tolerance: equal within 0.005 is no difference, beyond it is VALUE', () => {
    assert.deepEqual(differences({ weight: '268.004' }, cableMaster, CABLE_DIFF_FIELDS), []);
    const d = differences({ weight: '270.5' }, cableMaster, CABLE_DIFF_FIELDS);
    assert.deepEqual(kinds(d), ['weight:VALUE']);
    assert.equal(hasValueDifference(d), true);
  });

  it('weight rounded to a whole number and diameter rounded to 1 decimal are ROUNDING, not VALUE', () => {
    const d = differences({ weight: '267.84', diameter: '26.71' }, cableMaster, CABLE_DIFF_FIELDS);
    assert.deepEqual(kinds(d).sort(), ['diameter:ROUNDING', 'weight:ROUNDING']);
    assert.equal(hasValueDifference(d), false);
    // 26.1 vs 26.7 is not rounding
    assert.deepEqual(kinds(differences({ diameter: '26.1' }, cableMaster, CABLE_DIFF_FIELDS)), ['diameter:VALUE']);
  });

  it('text: case and whitespace only is COSMETIC (kept, does not set hasDifferences)', () => {
    const d = differences({ description: '  al /  xlpe / pvc ' }, cableMaster, CABLE_DIFF_FIELDS);
    assert.deepEqual(kinds(d), ['description:COSMETIC']);
    assert.equal(d[0].source, 'al / xlpe / pvc');
    assert.equal(hasValueDifference(d), false);
    assert.deepEqual(differences({ description: 'Al / XLPE / PVC ' }, cableMaster, CABLE_DIFF_FIELDS), [], 'trailing space alone is identical after trim');
    assert.deepEqual(kinds(differences({ description: 'Cu / PVC' }, cableMaster, CABLE_DIFF_FIELDS)), ['description:VALUE']);
  });

  it('master-derived drum fields (generated label, MaxLoad from Capacity) never set hasDifferences', () => {
    const drum = { description: 'Wooden Drum F1000 x B550 x 600 x 760', flange: 1000, barrel: 550, innerWidth: 600, outerWidth: 760, capacity: 1500, maxWeight: 1500 };
    const d = differences({ description: 'W.D 1000 X 550 Cap.=1500 Kg', flange: '1000', maxWeight: '1400' }, drum, DRUM_DIFF_FIELDS);
    assert.deepEqual(kinds(d).sort(), ['description:MASTER_DERIVED', 'maxWeight:MASTER_DERIVED']);
    assert.equal(hasValueDifference(d), false);
    // a hand-written master description is not derived, so a different source text is a real difference
    const manual = differences({ description: 'W.D 1000' }, { ...drum, description: 'Custom drum' }, DRUM_DIFF_FIELDS);
    assert.deepEqual(kinds(manual), ['description:VALUE']);
    // MaxLoad that differs from a master maxWeight that is NOT the Capacity default is a real difference
    assert.deepEqual(kinds(differences({ maxWeight: '1400' }, { ...drum, maxWeight: 1450 }, DRUM_DIFF_FIELDS)), ['maxWeight:VALUE']);
  });

  it('null handling: empty source is skipped; value over an empty master is MASTER_EMPTY; zero is a real number', () => {
    const drum = { description: 'x', drumType: null, flange: 1000, usableWidth: null, emptyDrumNetWeightKg: 0 };
    assert.deepEqual(differences({ drumType: null, usableWidth: '', flange: undefined }, drum, DRUM_DIFF_FIELDS), []);
    const d = differences({ drumType: 'Wooden Drum', usableWidth: '600', emptyDrumNetWeightKg: '65' }, drum, DRUM_DIFF_FIELDS);
    assert.deepEqual(kinds(d).sort(), ['drumType:MASTER_EMPTY', 'emptyDrumNetWeightKg:VALUE', 'usableWidth:MASTER_EMPTY']);
    assert.equal(d.find((x) => x.field === 'usableWidth')!.master, null);
    assert.deepEqual(differences({ emptyDrumNetWeightKg: '0' }, drum, DRUM_DIFF_FIELDS), []);
    assert.deepEqual(differences({ flange: 'abc' }, drum, DRUM_DIFF_FIELDS), [], 'non-numeric source is a validation matter, not a difference');
  });
});
