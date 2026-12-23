import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { approvedDrumMisfit, approvedDrumRows } from './approvedCableDrum';
import { evaluateDrumForCutting } from './drumOptimizationService';

const approved = { drumCode: 'D-1', lengthM: 500 };
const short = (requiredM: number | null) => approvedDrumRows(approved, requiredM).map((r) => [r.noOfDrums, r.cuttingLengthM]);

describe('the drums suggested from a cable\'s approved default', () => {
  it('full drums of the approved length, and the rest on one more of the same drum', () => {
    assert.deepEqual(short(1500), [[3, 500]]);
    assert.deepEqual(short(1200), [[2, 500], [1, 200]]);
    assert.deepEqual(short(300), [[1, 300]]);
    assert.ok(approvedDrumRows(approved, 1200).every((r) => r.drumCode === 'D-1'));
  });

  it('is passed over when the drum cannot hold the length with the tolerance: the capacity rule\'s verdict and words', () => {
    const drum = { id: 's', drumCode: 'D-1', flange: 1400, barrel: 800, innerWidth: 900, clearanceMm: 50, maxWeight: 3500 };
    const cable = { cableDiameterMm: 36, approxWeightKgKm: 3400 };
    const rule = (cuttingLengthM: number, tolerance: number) => evaluateDrumForCutting({ drum, cable, cuttingLengthM, cableTolerancePercent: tolerance });
    const usableM = rule(1, 0).capacity.maximumUsableLengthMeters!;
    const held = { drumCode: 'D-1', lengthM: 600, capacity: { usableM, reasons: [] } };
    for (const [length, tolerance] of [[usableM, 0], [usableM, 1], [usableM - 5, 1], [600, 1], [100, 3]]) {
      const verdict = rule(length, tolerance);
      const words = approvedDrumMisfit({ ...held, lengthM: length }, null, tolerance);
      assert.equal(words === null, verdict.evaluationStatus === 'SUITABLE', `${length} m + ${tolerance} %`);
      if (words) assert.equal(words, `Approved drum D-1 cannot hold ${length} m: ${verdict.rejectionReasons.join(' ')}`);
    }
    assert.match(approvedDrumMisfit(held, 1200, 1)!, /cannot hold 600 m: Maximum usable length is \d+ m, while the required maximum length is 606 m\./);
    assert.equal(approvedDrumMisfit(held, 300, 1), null, 'a shorter required length is all that goes on the drum');
    assert.equal(approvedDrumMisfit({ ...held, capacity: null }, 1200, 1), null, 'not checkable: nothing is said against it');
    assert.match(approvedDrumMisfit({ ...held, capacity: { usableM: null, reasons: ['Missing drum MaxLoad.'] } }, 100, 1)!, /cannot hold 100 m: Missing drum MaxLoad\./);
  });

  it('with no required length: one drum of the approved length; decimals do not leave a sliver', () => {
    assert.deepEqual(short(null), [[1, 500]]);
    assert.deepEqual(approvedDrumRows({ drumCode: 'D', lengthM: 0.1 }, 0.3).map((r) => [r.noOfDrums, r.cuttingLengthM]), [[3, 0.1]]);
  });
});
