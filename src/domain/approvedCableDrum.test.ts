import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { approvedDrumRows } from './approvedCableDrum';

const approved = { drumCode: 'D-1', lengthM: 500 };
const short = (requiredM: number | null) => approvedDrumRows(approved, requiredM).map((r) => [r.noOfDrums, r.cuttingLengthM]);

describe('the drums suggested from a cable\'s approved default', () => {
  it('full drums of the approved length, and the rest on one more of the same drum', () => {
    assert.deepEqual(short(1500), [[3, 500]]);
    assert.deepEqual(short(1200), [[2, 500], [1, 200]]);
    assert.deepEqual(short(300), [[1, 300]]);
    assert.ok(approvedDrumRows(approved, 1200).every((r) => r.drumCode === 'D-1'));
  });

  it('with no required length: one drum of the approved length; decimals do not leave a sliver', () => {
    assert.deepEqual(short(null), [[1, 500]]);
    assert.deepEqual(approvedDrumRows({ drumCode: 'D', lengthM: 0.1 }, 0.3).map((r) => [r.noOfDrums, r.cuttingLengthM]), [[3, 0.1]]);
  });
});
