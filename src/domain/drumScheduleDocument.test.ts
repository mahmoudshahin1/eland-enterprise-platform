import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDrumScheduleDocument } from './drumScheduleDocument';

describe('drum schedule document section', () => {
  it('lists each cable with drum rows, per-row totals and cable total', () => {
    const doc = buildDrumScheduleDocument([
      {
        lineNumber: 2,
        materialNumber: '10002211',
        cableDescription: 'Cable B',
        drumSchedule: {
          cableTolerancePercent: 5,
          rows: [{ drumCode: 'WR-220', noOfDrums: 3, cuttingLengthM: 200, drumTolerancePercent: 5 }],
        },
      },
      {
        lineNumber: 1,
        materialNumber: '10009487',
        cableDescription: 'Cable A',
        drumSchedule: {
          cableTolerancePercent: 5,
          rows: [
            { drumCode: 'WR-220', noOfDrums: 4, cuttingLengthM: 500, drumTolerancePercent: 5 },
            { drumCode: 'WR-300', noOfDrums: 1, cuttingLengthM: 750, drumTolerancePositivePercent: 3, drumToleranceNegativePercent: 1 },
          ],
        },
      },
    ]);

    assert.deepEqual(doc.sections.map((s) => s.lineNumber), [1, 2]);
    const a = doc.sections[0];
    assert.equal(a.hasSchedule, true);
    assert.equal(a.rows[0].totalLengthM, 2000);
    assert.equal(a.rows[0].toleranceLabel, '+/- 5%');
    assert.equal(a.rows[1].totalLengthM, 750);
    assert.equal(a.rows[1].toleranceLabel, '+3% / -1%');
    assert.equal(a.totalLengthM, 2750);
    assert.equal(a.totalDrums, 5);
    assert.equal(doc.grandTotalLengthM, 3350);
    assert.equal(doc.grandTotalDrums, 8);
  });

  it('keeps a cable with no drum schedule in the offer, flagged', () => {
    const doc = buildDrumScheduleDocument([{ lineNumber: 1, materialNumber: null, cableDescription: 'Cable C', drumSchedule: null }]);
    assert.equal(doc.sections.length, 1);
    assert.equal(doc.sections[0].hasSchedule, false);
    assert.equal(doc.sections[0].totalLengthM, 0);
  });
});
