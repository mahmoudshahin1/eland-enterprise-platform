import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { offerToleranceClauseText, withSavedDrumTolerance } from './commercialOfferDocument';

describe('the tolerance saved with the drums', () => {
  const rows = (...t: Array<[number, number]>) => ({ rows: t.map(([p, m]) => ({ drumTolerancePositivePercent: p, drumToleranceNegativePercent: m, drumTolerancePercent: p })) });
  const clause = (line: Record<string, unknown>) => offerToleranceClauseText([withSavedDrumTolerance(line)]);
  it('prints when the line itself has none; the line wins when it has one; nothing saved stays 0', () => {
    assert.equal(clause({ drumSchedule: rows([1, 1]) }), '+/- 1% per drum.');
    assert.equal(clause({ drumSchedule: rows([2, 1], [3, 0]) }), '+3% / -1% per drum.');
    assert.equal(clause({ cableTolerancePercent: 0, drumSchedule: rows([1, 1]) }), '+/- 0% per drum.');
    assert.equal(clause({ drumSchedule: { rows: [{ noOfDrums: 1 }] } }), '+/- 0% per drum.');
    assert.equal(clause({}), '+/- 0% per drum.');
  });
});
