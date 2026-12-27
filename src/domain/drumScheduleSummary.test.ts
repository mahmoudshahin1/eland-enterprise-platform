import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatLineTolerance, resolveLineTolerance, sameDrumEntries, summarizeDrumSchedule } from './drumScheduleSummary';

describe('summarizeDrumSchedule', () => {
  const drums = [
    { drumCode: 'EWD-160', emptyDrumNetWeightKg: 300 },
    { drumCode: 'EWD-200', emptyDrumNetWeightKg: null },
  ];

  it('sums length, drums, net and gross weight and checks the variance against the tolerance', () => {
    const summary = summarizeDrumSchedule({
      rows: [{ drumCode: 'EWD-160', noOfDrums: 2, cuttingLengthM: 510 }],
      drums,
      approxWeightKgKm: 1000,
      requiredM: 1000,
      tolerance: { plusPercent: 2, minusPercent: 1 },
    });
    assert.equal(summary.scheduledM, 1020);
    assert.equal(summary.totalDrums, 2);
    assert.equal(summary.netWeightKg, 1020);
    assert.equal(summary.grossWeightKg, 1620);
    assert.equal(summary.varianceM, 20);
    assert.equal(summary.withinTolerance, true);
  });

  it('estimates the empty drum (container-study tare) when Drum Master has no empty weight and flags a short schedule', () => {
    const summary = summarizeDrumSchedule({
      rows: [{ drumCode: 'EWD-200', noOfDrums: 1, cuttingLengthM: 900 }],
      drums,
      approxWeightKgKm: 1000,
      requiredM: 1000,
      tolerance: { plusPercent: 2, minusPercent: 1 },
    });
    // 900 m x 1000 kg/km = 900 kg cable + 260 kg default tare (unknown drum size)
    assert.equal(summary.grossWeightKg, 1160);
    assert.equal(summary.grossWeightEstimated, true);
    assert.equal(summary.withinTolerance, false);
  });
});

describe('resolveLineTolerance', () => {
  it('reads + from the line and − from the payload, defaulting − to +', () => {
    assert.deepEqual(resolveLineTolerance({ cableTolerancePercent: '2' }), { plusPercent: 2, minusPercent: 2 });
    assert.deepEqual(
      resolveLineTolerance({ cableTolerancePercent: 3, configurationPayload: { cableToleranceNegativePercent: 1 } }),
      { plusPercent: 3, minusPercent: 1 }
    );
    assert.equal(formatLineTolerance({ plusPercent: 3, minusPercent: 1 }), '+3% / −1%');
    assert.equal(formatLineTolerance({ plusPercent: 2, minusPercent: 2 }), '±2%');
  });
});

it('an automatic choice made for "10" is not put over the "100" typed since', () => {
  const seen = [{ drumCode: '', noOfDrums: 2, cuttingLengthM: '10' }];
  assert.equal(sameDrumEntries(seen, [{ drumCode: '', noOfDrums: 2, cuttingLengthM: '100' }]), false);
  assert.equal(sameDrumEntries(seen, [{ drumCode: '', noOfDrums: 2, cuttingLengthM: '10' }]), true);
  assert.equal(sameDrumEntries(seen, []), false);
});
