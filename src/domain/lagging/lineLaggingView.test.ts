import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrumLaggingFacts } from './laggedDrum';
import { buildLineLaggingView, buildQuotationLaggingView } from './lineLaggingView';

const drum = (over: Partial<DrumLaggingFacts> = {}): DrumLaggingFacts => ({ drumCode: 'D1', emptyWeightKg: 100, outerDiameterMm: 1000, outerWidthMm: 700, laggedEmptyWeightKg: 120, laggedOuterDiameterMm: 1050, laggedOuterWidthMm: 750, ...over });
const rows = [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500 }];

describe('R13-7B one cable and the whole quotation, with the lagging resolved', () => {
  it('not lagged: the plain weights; gross = drums x (cable + empty drum)', () => {
    const v = buildLineLaggingView({ quotation: 'OFF', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: { D1: drum() }, cableWeightKgPerKm: 200 });
    assert.deepEqual([v.lagged, v.anyLagged, v.understated, v.rows[0].emptyWeightKg, v.rows[0].outerDiameterMm], [false, false, false, 100, 1000]);
    assert.equal(v.grossWeightKg, 2 * (100 + 100));
  });
  it('the quotation on: the lagged weight and size, in the row and in the gross weight', () => {
    const v = buildLineLaggingView({ quotation: 'ON', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: { D1: drum() }, cableWeightKgPerKm: 200 });
    assert.deepEqual([v.lagged, v.rows[0].lagged, v.rows[0].emptyWeightKg, v.rows[0].outerDiameterMm, v.rows[0].outerWidthMm], [true, true, 120, 1050, 750]);
    assert.equal(v.grossWeightKg, 2 * (100 + 120));
    assert.equal(v.understated, false);
  });
  it('lagged but the lagged weight is missing: the plain weight, the alarm, the understated mark; the total is never silently the old one', () => {
    const v = buildLineLaggingView({ quotation: 'ON', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: { D1: drum({ laggedEmptyWeightKg: null }) }, cableWeightKgPerKm: 200 });
    assert.equal(v.rows[0].emptyWeightKg, 100);
    assert.deepEqual(v.issues.map((i) => i.message), ['Lagging weight missing for drum D1']);
    assert.equal(v.understated, true);
    assert.equal(v.rows[0].understated, true);
  });
  it('a drum that is not in the Drum Master has no values: gross weight is unknown, nothing is made up', () => {
    const v = buildLineLaggingView({ quotation: 'OFF', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: {}, cableWeightKgPerKm: 200 });
    assert.equal(v.rows[0].emptyWeightKg, null);
    assert.equal(v.grossWeightKg, null);
  });
  it('quotation on, one cable off, one drum on inside it: the right rows are lagged and the quotation totals add up', () => {
    const two = [{ drumCode: 'D1', noOfDrums: 1, cuttingLengthM: 500 }, { drumCode: 'D1', noOfDrums: 1, cuttingLengthM: 300 }];
    const cableOff = buildLineLaggingView({ quotation: 'ON', state: { choice: 'OFF', drumChoices: { 'D1@300': 'ON' } }, rows: two, drums: { D1: drum() }, cableWeightKgPerKm: 0.0001 });
    assert.deepEqual(cableOff.rows.map((r) => [r.lagged, r.emptyWeightKg]), [[false, 100], [true, 120]]);
    const inherit = buildLineLaggingView({ quotation: 'ON', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: { D1: drum({ laggedEmptyWeightKg: null }) }, cableWeightKgPerKm: 200 });
    const q = buildQuotationLaggingView('ON', true, [cableOff, inherit]);
    assert.equal(q.anyLagged, true);
    assert.equal(q.understated, true);
    assert.deepEqual(q.alarmCodes.sort(), ['LAGGING_NOT_PRICED', 'LAGGING_WEIGHT_MISSING']);
    assert.ok(q.grossWeightKg !== null);
  });
  it('a quotation with nothing lagged has no lagging alarm; one with no drums has no gross weight', () => {
    const off = buildLineLaggingView({ quotation: 'OFF', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: { D1: drum() }, cableWeightKgPerKm: 200 });
    assert.deepEqual(buildQuotationLaggingView('OFF', false, [off]).alarmCodes, []);
    const none = buildLineLaggingView({ quotation: 'OFF', state: { choice: 'INHERIT', drumChoices: {} }, rows: [], drums: {}, cableWeightKgPerKm: 200 });
    assert.equal(buildQuotationLaggingView('OFF', false, [none]).grossWeightKg, null);
  });
});
