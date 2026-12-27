import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linesNotReadyForCosting } from './linesReadyForCosting';

const line = (over: object) => ({ lineNumber: 1, materialNumber: 'C-1', drumRows: 1, cuttingLengthsM: [500], productionLimitM: null, ...over });

// Release is the guard against a cost with no drum in it: the estimate itself only warns (owner, 21 Dec).
describe('Release: the drums of every cable', () => {
  it('refuses a cable with no saved drums and names its line', () => {
    const problem = linesNotReadyForCosting([line({}), line({ lineNumber: 2, drumRows: 0, cuttingLengthsM: [] })]);
    assert.match(problem ?? '', /2/);
    assert.match(problem ?? '', /drum/i);
  });

  it('accepts cables with saved drums', () => {
    assert.equal(linesNotReadyForCosting([line({})]), null);
  });
});
