import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { choiceAfterToggle, drumRowKey, normalizedChoice, readDrumChoices, readQuotationLagging, readStoredChoice, resolveLagging, resolveLineLagging } from './laggingChoice';

describe('R13-7B lagging precedence: quotation, cable line, drum row (nearest explicit choice wins)', () => {
  it('a new quotation is off and everything inherits it', () => {
    assert.deepEqual(resolveLagging({ quotation: 'OFF', line: 'INHERIT', drum: 'INHERIT' }), { lagged: false, source: 'QUOTATION' });
    assert.deepEqual(resolveLagging({ quotation: null, line: null, drum: null }), { lagged: false, source: 'DEFAULT' });
  });
  it('the quotation on lags every cable and drum that has no explicit choice', () => {
    assert.deepEqual(resolveLagging({ quotation: 'ON', line: 'INHERIT', drum: 'INHERIT' }), { lagged: true, source: 'QUOTATION' });
  });
  it('a cable off beats the quotation on; a drum on beats its cable off', () => {
    assert.deepEqual(resolveLagging({ quotation: 'ON', line: 'OFF', drum: 'INHERIT' }), { lagged: false, source: 'LINE' });
    assert.deepEqual(resolveLagging({ quotation: 'ON', line: 'OFF', drum: 'ON' }), { lagged: true, source: 'DRUM' });
    assert.deepEqual(resolveLagging({ quotation: 'OFF', line: 'ON', drum: 'OFF' }), { lagged: false, source: 'DRUM' });
  });
  it('quotation on with one cable off and one drum on: the cable off keeps its other drums unlagged, the drum on is lagged', () => {
    const rows = [
      { drumCode: 'D1', cuttingLengthM: 500 },
      { drumCode: 'D2', cuttingLengthM: 300 },
    ];
    const other = resolveLineLagging({ quotation: 'ON', lineChoice: 'INHERIT', drumChoices: {}, rows });
    assert.equal(other.lagged, true, 'a cable with no choice follows the quotation');
    assert.deepEqual(other.rows.map((r) => r.lagged), [true, true]);
    const off = resolveLineLagging({ quotation: 'ON', lineChoice: 'OFF', drumChoices: { [drumRowKey('D2', 300)]: 'ON' }, rows });
    assert.equal(off.lagged, false);
    assert.deepEqual(off.rows.map((r) => [r.lagged, r.source]), [[false, 'LINE'], [true, 'DRUM']]);
  });
  it('switching the quotation does not erase an explicit choice below it, which is marked "changed here" when it differs from what it would inherit', () => {
    const rows = [{ drumCode: 'D1', cuttingLengthM: 500 }];
    const keys = { [drumRowKey('D1', 500)]: 'ON' as const };
    const quotationOff = resolveLineLagging({ quotation: 'OFF', lineChoice: 'INHERIT', drumChoices: keys, rows });
    assert.equal(quotationOff.rows[0].changedHere, true, 'a lagged drum in an unlagged cable differs from its parent');
    const quotationOn = resolveLineLagging({ quotation: 'ON', lineChoice: 'INHERIT', drumChoices: keys, rows });
    assert.equal(quotationOn.rows[0].lagged, true, 'the explicit choice survived the quotation switch');
    assert.equal(quotationOn.rows[0].changedHere, false, 'now it equals what it would inherit: nothing is changed here');
    const lineMark = resolveLineLagging({ quotation: 'ON', lineChoice: 'OFF', drumChoices: {}, rows });
    assert.equal(lineMark.changedHere, true);
    assert.equal(resolveLineLagging({ quotation: 'ON', lineChoice: 'INHERIT', drumChoices: {}, rows }).changedHere, false);
  });
  it('stored values: only ON and OFF are read; anything else inherits', () => {
    assert.equal(readStoredChoice('ON'), 'ON');
    assert.equal(readStoredChoice('on'), 'INHERIT');
    assert.equal(readStoredChoice(null), 'INHERIT');
    assert.equal(readQuotationLagging('ON'), 'ON');
    assert.equal(readQuotationLagging(undefined), 'OFF');
    assert.deepEqual(readDrumChoices({ 'D1@500': 'ON', 'D2@100': 'maybe', x: 3 }), { 'D1@500': 'ON' });
    assert.deepEqual(readDrumChoices([1, 2]), {});
  });
  it('a drum row is told apart by drum code and cutting length', () => {
    assert.notEqual(drumRowKey('D1', 500), drumRowKey('D1', 400));
    assert.equal(drumRowKey(' D1 ', 500), 'D1@500');
  });
  it('a toggle that lands on what the level inherits is "inherit", not a choice (no hidden choice)', () => {
    // The quotation is on: a cable that is lagged and is pressed goes off (a real choice); pressed again it is lagged as the quotation says.
    assert.equal(choiceAfterToggle(true, true), 'OFF');
    assert.equal(choiceAfterToggle(false, true), 'INHERIT');
    // The quotation is off: a cable that is not lagged and is pressed goes on (a real choice); pressed again it is off as the quotation says.
    assert.equal(choiceAfterToggle(false, false), 'ON');
    assert.equal(choiceAfterToggle(true, false), 'INHERIT');
  });
  it('a choice that arrives equal to what the level inherits is stored as inherit; one that differs is kept; inherit stays inherit', () => {
    assert.equal(normalizedChoice('ON', true), 'INHERIT');
    assert.equal(normalizedChoice('OFF', false), 'INHERIT');
    assert.equal(normalizedChoice('ON', false), 'ON');
    assert.equal(normalizedChoice('OFF', true), 'OFF');
    assert.equal(normalizedChoice('INHERIT', true), 'INHERIT');
    assert.equal(normalizedChoice('INHERIT', false), 'INHERIT');
  });
});

