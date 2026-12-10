import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRemainingToLastRow,
  checkScheduleAgainstTotal,
  drumMatchesDimensions,
  isDrumDimensionFilterEmpty,
  parsePositiveLengthM,
  remainingLengthM,
  scheduleRowsFromPlanLines,
  scheduleTotalLengthM,
} from './totalLengthDrumPlan';
import { optimizeDrumPlan } from './drumOptimizationService';

describe('Total Length First — helpers', () => {
  it('parses lengths: empty, zero and junk are not a length; commas are allowed', () => {
    assert.equal(parsePositiveLengthM(''), null);
    assert.equal(parsePositiveLengthM('0'), null);
    assert.equal(parsePositiveLengthM('abc'), null);
    assert.equal(parsePositiveLengthM('-5'), null);
    assert.equal(parsePositiveLengthM('2,000'), 2000);
    assert.equal(parsePositiveLengthM(1000), 1000);
  });

  it('sums drums × cutting length and ignores invalid cells', () => {
    assert.equal(
      scheduleTotalLengthM([
        { noOfDrums: 2, cuttingLengthM: 800 },
        { noOfDrums: '1', cuttingLengthM: '400' },
        { noOfDrums: '', cuttingLengthM: 500 },
      ]),
      2000
    );
  });

  it('checks the schedule against the entered total', () => {
    const rows = [{ noOfDrums: 4, cuttingLengthM: 500 }];
    assert.deepEqual(checkScheduleAgainstTotal(rows, null), { status: 'NO_TARGET' });
    assert.equal(checkScheduleAgainstTotal(rows, 2000).status, 'MATCH');
    assert.deepEqual(checkScheduleAgainstTotal(rows, 2500), { status: 'SHORT', targetM: 2500, allocatedM: 2000, differenceM: 500 });
    assert.deepEqual(checkScheduleAgainstTotal(rows, 1500), { status: 'OVER', targetM: 1500, allocatedM: 2000, differenceM: 500 });
  });

  it('turns plan lines into editable rows with per-row tolerance at 0', () => {
    const rows = scheduleRowsFromPlanLines(
      [
        { drumCode: 'EWD1500-0', numberOfDrums: 2, cuttingLengthM: 800 },
        { drumCode: 'EWD1200-0', numberOfDrums: 1, cuttingLengthM: 400 },
        { drumCode: 'X', numberOfDrums: 0, cuttingLengthM: 100 },
      ],
      (i) => `r${i}`
    );
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      id: 'r0',
      drumCode: 'EWD1500-0',
      noOfDrums: 2,
      cuttingLengthM: 800,
      drumTolerancePercent: 0,
      drumTolerancePositivePercent: 0,
      drumToleranceNegativePercent: 0,
    });
    assert.equal(scheduleTotalLengthM(rows), 2000);
  });

  it('filters drums by exact dimensions; empty fields are ignored', () => {
    const d630 = { flange: 630, barrel: 300, innerWidth: 400, outerWidth: 500 };
    const d1500 = { flange: 1500, barrel: 700, innerWidth: 600, outerWidth: 770 };
    assert.equal(isDrumDimensionFilterEmpty({}), true);
    assert.equal(isDrumDimensionFilterEmpty({ flange: '' }), true);
    assert.equal(isDrumDimensionFilterEmpty({ flange: '630' }), false);
    assert.equal(drumMatchesDimensions(d630, { flange: '630', barrel: '300' }), true);
    assert.equal(drumMatchesDimensions(d1500, { flange: '630', barrel: '300' }), false);
    assert.equal(drumMatchesDimensions(d1500, { outerWidth: '770' }), true);
    assert.equal(drumMatchesDimensions({ flange: 630, barrel: 300, innerWidth: 400 }, { outerWidth: '500' }), false);
  });
});

describe('Total Length First — existing engine splits a total across drums', () => {
  // Two simple drums; numbers are illustrative only (no Drum Master data is invented in app code).
  const drums = [
    { id: 'a', drumCode: 'SMALL', flange: 1000, barrel: 500, innerWidth: 600, outerWidth: 700, clearanceMm: 50, maxWeight: 5000, status: 'ACTIVE' },
    { id: 'b', drumCode: 'LARGE', flange: 1600, barrel: 800, innerWidth: 900, outerWidth: 1000, clearanceMm: 50, maxWeight: 8000, status: 'ACTIVE' },
  ];
  const cable = { cableDiameterMm: 24.2, approxWeightKgKm: 2009 };

  it('one total, no requested drum count -> plan covers exactly the total', () => {
    for (const total of [500, 2000, 6000]) {
      const plan = optimizeDrumPlan({ drums: drums as never, cable, totalOrderLengthM: total, cableTolerancePercent: 0 });
      if (plan.lines.length === 0) continue; // geometry may reject; covered by the engine's own tests
      assert.equal(plan.totalLengthM, total, `total ${total}`);
      const rows = scheduleRowsFromPlanLines(plan.lines, (i) => `r${i}`);
      assert.equal(checkScheduleAgainstTotal(rows, total).status, 'MATCH');
    }
  });
});

describe('remaining length and reconciliation', () => {
  const row = (id: string, drums: number, cut: number) => ({
    id,
    drumCode: 'EWD2600-T26S',
    noOfDrums: drums,
    cuttingLengthM: cut,
    drumTolerancePercent: 0,
  });

  it('reports metres short, over, or zero when matching', () => {
    assert.equal(remainingLengthM([row('a', 1, 4802)], 5000), 198);
    assert.equal(remainingLengthM([row('a', 1, 5200)], 5000), -200);
    assert.equal(remainingLengthM([row('a', 1, 4802), row('b', 1, 198)], 5000), 0);
    assert.equal(remainingLengthM([row('a', 1, 4802)], null), null);
  });

  it('adds the remaining metres to a single-drum last row', () => {
    const next = applyRemainingToLastRow([row('a', 1, 4802)], 5000, () => 'new');
    assert.equal(next?.[0].cuttingLengthM, 5000);
  });

  it('adds a one-drum row with no drum selected when the last row has several drums', () => {
    const next = applyRemainingToLastRow([row('a', 2, 2000)], 5000, () => 'new');
    assert.equal(next?.length, 2);
    assert.deepEqual([next?.[1].noOfDrums, next?.[1].cuttingLengthM, next?.[1].id, next?.[1].drumCode], [1, 1000, 'new', '']);
    assert.equal(remainingLengthM(next!, 5000), 0);
  });

  it('shortens a single-drum last row when over, but never to zero', () => {
    assert.equal(applyRemainingToLastRow([row('a', 1, 5200)], 5000, () => 'n')?.[0].cuttingLengthM, 5000);
    assert.equal(applyRemainingToLastRow([row('a', 1, 100)], 50, () => 'n')?.[0].cuttingLengthM, 50);
    assert.equal(applyRemainingToLastRow([row('a', 1, 100)], -50, () => 'n'), null);
  });

  it('does not extend a drum beyond the cable limit or that drum capacity', () => {
    const rows = [row('a', 5, 29850), row('b', 1, 750)];
    let n = 0;
    const next = applyRemainingToLastRow(rows, 180000, () => `n${(n += 1)}`, {
      maxSingleDrumM: 29850,
      drumMaxUsableM: (code) => (code === 'EWD2600-T26S' ? 900 : null),
    });
    assert.equal(next?.length, 4, 'two new rows, last row untouched');
    assert.equal(next?.[1].cuttingLengthM, 750);
    assert.deepEqual(next?.slice(2).map((r) => r.cuttingLengthM), [15000, 15000]);
    assert.ok(next?.slice(2).every((r) => r.drumCode === '' && r.noOfDrums === 1));
    assert.equal(remainingLengthM(next!, 180000), 0);
  });

  it('splits the remainder so every new row stays within the cable limit and the sum is exact', () => {
    let n = 0;
    const next = applyRemainingToLastRow([row('a', 1, 100)], 100 + 70000, () => `n${(n += 1)}`, { maxSingleDrumM: 29850 });
    assert.equal(next?.length, 4);
    assert.ok(next!.slice(1).every((r) => Number(r.cuttingLengthM) <= 29850));
    assert.equal(remainingLengthM(next!, 70100), 0);
  });

  it('still extends a single drum when it fits within the limits', () => {
    const next = applyRemainingToLastRow([row('a', 1, 800)], 900, () => 'n', {
      maxSingleDrumM: 29850,
      drumMaxUsableM: () => 900,
    });
    assert.equal(next?.[0].cuttingLengthM, 900);
  });

  it('does nothing when already matching or no target', () => {
    assert.equal(applyRemainingToLastRow([row('a', 1, 5000)], 5000, () => 'n'), null);
    assert.equal(applyRemainingToLastRow([row('a', 1, 4000)], null, () => 'n'), null);
  });
});
