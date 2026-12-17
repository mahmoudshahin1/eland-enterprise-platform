import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_CABLES_TO_COST, costingDoneRefusalMessage, cuttingToleranceOf, groupDrumRowsByCuttingLength, technicalDrumRows } from './costingDonePlan';

const tol = { plusPercent: 1, minusPercent: 2 };

describe('Costing done: the Technical Office drum schedule as V2 requirements', () => {
  it('reads the drum rows, skipping empty ones and taking each drum tolerance', () => {
    const { rows, problem } = technicalDrumRows(
      {
        rows: [
          { drumCode: 'D18', noOfDrums: 2, cuttingLengthM: '1,000', drumTolerancePositivePercent: 3 },
          { drumCode: '', noOfDrums: '', cuttingLengthM: '' },
          { drumCode: 'D14', noOfDrums: 1, cuttingLengthM: 400, drumTolerancePercent: 0 },
          { drumCode: 'D14', noOfDrums: 1, cuttingLengthM: 300 },
        ],
      },
      tol
    );
    assert.equal(problem, null);
    assert.deepEqual(rows, [
      { drumCode: 'D18', numberOfDrums: 2, cuttingLengthM: 1000, drumTolerancePercent: 3 },
      { drumCode: 'D14', numberOfDrums: 1, cuttingLengthM: 400, drumTolerancePercent: 0 },
      { drumCode: 'D14', numberOfDrums: 1, cuttingLengthM: 300, drumTolerancePercent: 1 },
    ]);
  });

  it('a half-filled row is a problem, not a row to drop', () => {
    assert.match(technicalDrumRows({ rows: [{ drumCode: '', noOfDrums: 1, cuttingLengthM: 100 }] }, tol).problem!, /has no drum/);
    assert.match(technicalDrumRows({ rows: [{ drumCode: 'D1', noOfDrums: 1 }] }, tol).problem!, /no cutting length/);
    assert.match(technicalDrumRows({ rows: [{ drumCode: 'D1', noOfDrums: 1.5, cuttingLengthM: 100 }] }, tol).problem!, /whole number/);
    assert.deepEqual(technicalDrumRows(null, tol), { rows: [], problem: null });
  });

  it('groups by cutting length, longest first, adding the drums', () => {
    const groups = groupDrumRowsByCuttingLength([
      { drumCode: 'A', numberOfDrums: 1, cuttingLengthM: 500, drumTolerancePercent: 1 },
      { drumCode: 'B', numberOfDrums: 2, cuttingLengthM: 900, drumTolerancePercent: 1 },
      { drumCode: 'C', numberOfDrums: 3, cuttingLengthM: 500, drumTolerancePercent: 1 },
    ]);
    assert.deepEqual(
      groups.map((g) => [g.sequenceNo, g.nominalLengthM, g.requestedDrumCount, g.rows.map((r) => r.drumCode)]),
      [
        [1, 900, 2, ['B']],
        [2, 500, 4, ['A', 'C']],
      ]
    );
  });

  it('a length typed with more than three decimals is rounded in its group and in its rows alike', () => {
    const groups = groupDrumRowsByCuttingLength([
      { drumCode: 'A', numberOfDrums: 1, cuttingLengthM: 500.0004, drumTolerancePercent: 1 },
      { drumCode: 'B', numberOfDrums: 2, cuttingLengthM: 499.9996, drumTolerancePercent: 1 },
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].nominalLengthM, 500);
    assert.deepEqual(groups[0].rows.map((r) => r.cuttingLengthM), [500, 500]);
    assert.equal(groups[0].requestedDrumCount, 3);
  });

  it('the line tolerance as a V2 tolerance', () => {
    assert.deepEqual(cuttingToleranceOf({ plusPercent: 0, minusPercent: 0 }), { toleranceMode: 'NONE', positiveTolerancePercent: 0, negativeTolerancePercent: 0 });
    assert.deepEqual(cuttingToleranceOf(tol), { toleranceMode: 'SYMMETRIC', positiveTolerancePercent: 1, negativeTolerancePercent: 2 });
  });

  it('the refusal names every line in order', () => {
    assert.equal(
      costingDoneRefusalMessage([
        { lineNumber: 3, reason: 'b' },
        { lineNumber: 1, reason: 'a' },
      ]),
      'Costing done was not saved. These cables cannot be costed yet:\nLine 1: a\nLine 3: b'
    );
  });

  it('a quotation with no cables says so, without a line number', () => {
    assert.equal(costingDoneRefusalMessage([{ lineNumber: 0, reason: NO_CABLES_TO_COST }]), 'This quotation has no cables to cost.');
  });
});
