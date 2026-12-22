import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drumValuesWithLagging, laggingAlarmCodes, uniqueIssues, unknownDrumFacts, type DrumLaggingFacts } from './laggedDrum';

const plain: DrumLaggingFacts = { drumCode: 'EWD630', emptyWeightKg: 180, outerDiameterMm: 1400, outerWidthMm: 1050, laggedEmptyWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null };
const full: DrumLaggingFacts = { ...plain, laggedEmptyWeightKg: 205, laggedOuterDiameterMm: 1460, laggedOuterWidthMm: 1110 };

describe('R13-7B a lagged drum uses its lagged values; a missing one is an alarm and an understated mark, never a silent old value', () => {
  it('not lagged: the plain values, no issue', () => {
    const v = drumValuesWithLagging(full, false);
    assert.deepEqual([v.emptyWeightKg, v.outerDiameterMm, v.outerWidthMm, v.lagged, v.understated, v.issues.length], [180, 1400, 1050, false, false, 0]);
  });
  it('lagged with every lagged value present: the lagged weight and size are used', () => {
    const v = drumValuesWithLagging(full, true);
    assert.deepEqual([v.emptyWeightKg, v.outerDiameterMm, v.outerWidthMm, v.lagged, v.understated, v.issues.length], [205, 1460, 1110, true, false, 0]);
  });
  it('lagged weight missing: the plain weight is used, "Lagging weight missing for drum X" is raised and the total is understated', () => {
    const v = drumValuesWithLagging({ ...full, laggedEmptyWeightKg: null }, true);
    assert.equal(v.emptyWeightKg, 180);
    assert.equal(v.outerDiameterMm, 1460, 'a size that is present is still used');
    assert.deepEqual(v.issues.map((i) => [i.code, i.message]), [['LAGGING_WEIGHT_MISSING', 'Lagging weight missing for drum EWD630']]);
    assert.equal(v.understated, true);
  });
  it('a lagged size missing (the diameter, the width, or both): the plain size is used, "Lagging size missing" is raised once', () => {
    for (const miss of [{ laggedOuterDiameterMm: null }, { laggedOuterWidthMm: null }, { laggedOuterDiameterMm: null, laggedOuterWidthMm: null }]) {
      const v = drumValuesWithLagging({ ...full, ...miss }, true);
      assert.deepEqual(v.issues.map((i) => i.message), ['Lagging size missing for drum EWD630']);
      assert.equal(v.understated, true);
      assert.equal(v.emptyWeightKg, 205);
    }
    const none = drumValuesWithLagging(plain, true);
    assert.deepEqual(none.issues.map((i) => i.code).sort(), ['LAGGING_SIZE_MISSING', 'LAGGING_WEIGHT_MISSING']);
    assert.deepEqual([none.emptyWeightKg, none.outerDiameterMm], [180, 1400], 'nothing is estimated: the plain values stand in, with the alarms');
  });
  it('a zero or negative lagged value is a missing one', () => {
    assert.equal(drumValuesWithLagging({ ...full, laggedEmptyWeightKg: 0 }, true).issues[0].code, 'LAGGING_WEIGHT_MISSING');
  });
  it('Costing: any lagged drum adds "Lagging not priced"; the missing-value alarms are carried; nothing lagged adds nothing', () => {
    const issues = drumValuesWithLagging(plain, true).issues;
    assert.deepEqual(laggingAlarmCodes(issues, true).sort(), ['LAGGING_NOT_PRICED', 'LAGGING_SIZE_MISSING', 'LAGGING_WEIGHT_MISSING']);
    assert.deepEqual(laggingAlarmCodes([], true), ['LAGGING_NOT_PRICED']);
    assert.deepEqual(laggingAlarmCodes([], false), []);
    assert.equal(uniqueIssues([...issues, ...issues]).length, issues.length);
  });

  it('a drum that is not in the Drum Master has no lagged values either: both alarms, naming it, and nothing estimated', () => {
    const v = drumValuesWithLagging(unknownDrumFacts('EWD-UNKNOWN'), true);
    assert.deepEqual(v.issues.map((i) => i.message).sort(), ['Lagging size missing for drum EWD-UNKNOWN', 'Lagging weight missing for drum EWD-UNKNOWN']);
    assert.deepEqual([v.emptyWeightKg, v.outerDiameterMm, v.understated], [null, null, true]);
  });
  it('two drums with a missing size raise two alarms that name their drum (the engineer can tell them apart)', () => {
    const a = drumValuesWithLagging({ ...full, drumCode: 'A1', laggedOuterDiameterMm: null }, true).issues;
    const b = drumValuesWithLagging({ ...full, drumCode: 'B2', laggedOuterWidthMm: null }, true).issues;
    assert.deepEqual(uniqueIssues([...a, ...b]).map((i) => i.message), ['Lagging size missing for drum A1', 'Lagging size missing for drum B2']);
  });
});

