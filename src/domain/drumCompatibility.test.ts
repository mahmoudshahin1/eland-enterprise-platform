import assert from 'node:assert/strict';
import test from 'node:test';
import { filterDrumsByCompatibility } from './drumCompatibility';

const drums = [{ drumCode: 'D-SMALL' }, { drumCode: 'D-LARGE' }];

test('does not constrain legacy selection when no rule matches the cable context', () => {
  const result = filterDrumsByCompatibility(drums, [{ cableFamily: 'MV', voltage: '11KV', minDiameter: null, maxDiameter: null, maxLength: null, maxWeight: null, customerCode: null, drumCode: null }], { cableFamily: 'LV', voltage: '1KV' });
  assert.equal(result.applied, false);
  assert.equal(result.drums.length, 2);
});

test('filters by customer/cable context and governed limits', () => {
  const result = filterDrumsByCompatibility(
    drums,
    [
      { cableFamily: 'MV', voltage: '11KV', minDiameter: null, maxDiameter: 40, maxLength: 1000, maxWeight: null, customerCode: 'CUST-A', drumCode: 'D-SMALL' },
      { cableFamily: 'MV', voltage: '11KV', minDiameter: null, maxDiameter: 40, maxLength: 1000, maxWeight: null, customerCode: 'CUST-A', drumCode: 'D-LARGE' },
    ],
    { cableFamily: 'MV', voltage: '11KV', customerCode: 'CUST-A', diameterMm: 35, cuttingLengthM: 900 }
  );
  assert.equal(result.applied, true);
  assert.deepEqual(result.drums.map((d) => d.drumCode), ['D-SMALL', 'D-LARGE']);

  const limited = filterDrumsByCompatibility(result.drums, [{ cableFamily: 'MV', voltage: '11KV', minDiameter: null, maxDiameter: 40, maxLength: 800, maxWeight: null, customerCode: 'CUST-A', drumCode: 'D-SMALL' }], { cableFamily: 'MV', voltage: '11KV', customerCode: 'CUST-A', diameterMm: 35, cuttingLengthM: 900 });
  assert.deepEqual(limited.drums, []);
});
