import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { missingRequiredMappingAttributes } from './mappingCompleteness';

const complete = {
  family: 'UGC Power Cable',
  voltage: '600/1000 V (0.6/1 kV)',
  standard: 'IEC 60502-1',
  conductor: 'Copper',
  conductorSize: '95',
  cores: '4',
  insulation: 'XLPE',
  sheath: 'PVC',
};

describe('missingRequiredMappingAttributes', () => {
  it('is empty for a complete mapping', () => {
    assert.deepEqual(missingRequiredMappingAttributes(complete), []);
  });

  it('reports every required field the old family/voltage/conductor check ignored', () => {
    const missing = missingRequiredMappingAttributes({ ...complete, standard: null, conductorSize: '', cores: undefined, insulation: ' ', sheath: null });
    assert.deepEqual(missing, [
      'Standard & Specification',
      'Conductor Size (mm²)',
      'No. of Cores',
      'Insulation Material',
      'Outer Sheath (Jacket)',
    ]);
  });

  it('reports everything for a missing mapping', () => {
    assert.equal(missingRequiredMappingAttributes(null).length, 8);
  });

  it('does not require optional fields such as screen or armour', () => {
    assert.deepEqual(missingRequiredMappingAttributes({ ...complete, screen: null, armour: null }), []);
  });
});
