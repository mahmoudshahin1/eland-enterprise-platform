import test from 'node:test';
import assert from 'node:assert/strict';
import { tapeThicknessMm, tapeWeightOf } from './tapeWeight';

const APPROX = { enabled: true, thinKg: 0.08, middleKg: 0.1, thickKg: 0.16 };

test('the thickness is read from the description', () => {
  assert.equal(tapeThicknessMm('N.C.W.B.T Between Conductor Layers Thickness 0.11 and Width 55.0'), 0.11);
  assert.equal(tapeThicknessMm('Water blocking tape 0.5 mm'), 0.5);
  for (const none of ['Tape Width 50.0', '', null]) assert.equal(tapeThicknessMm(none), null);
});

test('an entered weight is used as it is; without one the thickness gives an approximate weight, unless that is off', () => {
  assert.deepEqual(tapeWeightOf({ kgPerM2: 0.2, description: 'Thickness 0.11' }, APPROX), { kgPerM2: 0.2, approximate: false });
  const of = (description: string) => tapeWeightOf({ kgPerM2: null, description }, APPROX)?.kgPerM2;
  assert.deepEqual([of('Thickness 0.11'), of('Thickness 0.24'), of('Thickness 0.5'), of('Tape')], [0.08, 0.1, 0.16, 0.16]);
  assert.equal(tapeWeightOf({ kgPerM2: null, description: 'Thickness 0.5' }, APPROX)?.approximate, true);
  assert.equal(tapeWeightOf({ kgPerM2: null, description: 'Thickness 0.5' }, { ...APPROX, enabled: false }), null);
  assert.equal(tapeWeightOf(null, APPROX), null, 'a material nobody knows has no weight');
});
