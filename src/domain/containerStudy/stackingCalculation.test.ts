import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { containerDims } from './containerDims';
import { drumUnit, palletUnit, seededSpecs } from './containerStudyFixtures';
import { calculatedStack, withManufacturerRating } from './stackingCalculation';

const dims = (type: '20STD' | '40STD' | '40HQ' | '40OT') => containerDims(type, seededSpecs().versions[type], new Date('2026-12-22'));

describe('R13-8A calculated stacking (S1, S2): positive', () => {
  it('a smaller and lighter drum on a larger one CAN STACK (40HQ, 1400 + 1000 mm is under 2700)', () => {
    const r = calculatedStack(drumUnit('a', 'EWD1400', 1400, 1000, 900), drumUnit('b', 'EWD1000', 1000, 860, 400), dims('40HQ'), 5000);
    assert.deepEqual([r.result, r.reasons, r.missing], ['CAN_STACK', [], []]);
  });
  it('two equal drums CAN STACK (the upper flange is not larger, the upper weight is not more)', () => {
    assert.equal(calculatedStack(drumUnit('a', 'D', 1000, 860, 400), drumUnit('b', 'D', 1000, 860, 400), dims('40STD'), 800).result, 'CAN_STACK');
  });
});

describe('R13-8A calculated stacking: CANNOT STACK (never overridable) and NOT CHECKED', () => {
  const lower = drumUnit('a', 'EWD1000', 1000, 860, 500);
  it('a larger flange on top CANNOT STACK, with the reason', () => {
    const r = calculatedStack(lower, drumUnit('b', 'EWD1400', 1400, 1000, 400), dims('40HQ'), 900);
    assert.equal(r.result, 'CANNOT_STACK');
    assert.match(r.reasons.join(' '), /flange of drum EWD1400 \(1400 mm\) is larger than the flange of drum EWD1000/);
  });
  it('a heavier upper drum CANNOT STACK', () => {
    const r = calculatedStack(lower, drumUnit('b', 'EWD900', 900, 820, 700), dims('40HQ'), 1200);
    assert.equal(r.result, 'CANNOT_STACK');
    assert.match(r.reasons.join(' '), /heavier/);
  });
  it('payload exceeded CANNOT STACK; the same pair under the payload CAN STACK', () => {
    const upper = drumUnit('b', 'EWD900', 900, 820, 400);
    assert.equal(calculatedStack(lower, upper, dims('40STD'), 27000).result, 'CANNOT_STACK');
    assert.match(calculatedStack(lower, upper, dims('40STD'), 27000).reasons.join(' '), /over the payload of 26000 kg/);
    assert.equal(calculatedStack(lower, upper, dims('40STD'), 25000).result, 'CAN_STACK');
  });
  it('height exceeded CANNOT STACK in a 40STD (2 x 1300 = 2600 over 2390) and CAN STACK in a 40HQ (under 2700)', () => {
    const a = drumUnit('a', 'EWD1300', 1300, 950, 600);
    const b = drumUnit('b', 'EWD1300', 1300, 950, 600);
    const std = calculatedStack(a, b, dims('40STD'), 1200);
    assert.equal(std.result, 'CANNOT_STACK');
    assert.match(std.reasons.join(' '), /Two layers would be 2600 mm high; the container 40STD is 2390 mm high inside/);
    assert.equal(calculatedStack(a, b, dims('40HQ'), 1200).result, 'CAN_STACK');
  });
  it('a drum wider than the container CANNOT STACK', () => {
    const r = calculatedStack(drumUnit('a', 'W', 1000, 2400, 500), drumUnit('b', 'W', 900, 2400, 400), dims('40HQ'), 900);
    assert.equal(r.result, 'CANNOT_STACK');
    assert.match(r.reasons.join(' '), /wider than the container/);
  });
  it('a missing weight is NOT CHECKED naming the value, never a guess', () => {
    const r = calculatedStack(lower, drumUnit('b', 'EWD900', 900, 820, null), dims('40HQ'), null);
    assert.equal(r.result, 'NOT_CHECKED');
    assert.deepEqual(r.reasons, []);
    assert.ok(r.missing.some((m) => /Gross weight of drum EWD900/.test(m)), r.missing.join(' | '));
  });
  it('a missing container value is NOT CHECKED naming it', () => {
    const open = containerDims('40OT', [{ ...seededSpecs().versions['40OT'][0], internalHeightMm: null }], new Date('2026-12-22'));
    const r = calculatedStack(lower, drumUnit('b', 'EWD900', 900, 820, 300), open, 800);
    assert.equal(r.result, 'NOT_CHECKED');
    assert.ok(r.missing.some((m) => /Internal height \(container 40OT\)/.test(m)));
  });
  it('a broken rule is CANNOT STACK even when another value is missing', () => {
    const r = calculatedStack(lower, drumUnit('b', 'EWD1400', 1400, 1000, null), dims('40HQ'), null);
    assert.equal(r.result, 'CANNOT_STACK');
    assert.ok(r.missing.length > 0);
  });
  it('a lagged drum with a missing lagged value is NOT CHECKED and says which', () => {
    const upper = drumUnit('b', 'EWD900', 900, 820, 300, { lagged: true, missing: ['The lagged weight of drum EWD900 is not entered.'] });
    const r = calculatedStack(lower, upper, dims('40HQ'), 800);
    assert.equal(r.result, 'NOT_CHECKED');
    assert.ok(r.missing.some((m) => /lagged weight of drum EWD900/.test(m)));
  });
  it('pallets are never stacked, on drums or on each other', () => {
    assert.equal(calculatedStack(lower, palletUnit('p', 100), dims('40HQ'), 800).result, 'CANNOT_STACK');
    assert.equal(calculatedStack(palletUnit('p', 100), lower, dims('40HQ'), 800).result, 'CANNOT_STACK');
    assert.equal(calculatedStack(palletUnit('p', 100), palletUnit('q', 100), dims('40HQ'), 800).result, 'CANNOT_STACK');
  });
});

describe('R13-8A the manufacturer rating can only make stacking stricter', () => {
  const calc = (result: 'CAN_STACK' | 'CANNOT_STACK' | 'NOT_CHECKED') => ({ result, reasons: result === 'CANNOT_STACK' ? ['calculated reason'] : [], missing: result === 'NOT_CHECKED' ? ['a value'] : [] });
  it('a limit the manufacturer states and the pair exceeds turns CAN STACK into CANNOT STACK', () => {
    const r = withManufacturerRating(calc('CAN_STACK'), { result: 'NOT_ELIGIBLE', violations: ['The manufacturer does not permit stacking on drum A.'], missing: [] });
    assert.equal(r.result, 'CANNOT_STACK');
    assert.match(r.reasons.join(' '), /does not permit stacking/);
  });
  it('the manufacturer saying yes never turns CANNOT STACK or NOT CHECKED into CAN STACK', () => {
    assert.equal(withManufacturerRating(calc('CANNOT_STACK'), { result: 'ELIGIBLE', violations: [], missing: [] }).result, 'CANNOT_STACK');
    assert.equal(withManufacturerRating(calc('NOT_CHECKED'), { result: 'ELIGIBLE', violations: [], missing: [] }).result, 'NOT_CHECKED');
  });
  it('no data, or only missing values, leaves the calculation as it is', () => {
    assert.equal(withManufacturerRating(calc('CAN_STACK'), null).result, 'CAN_STACK');
    assert.equal(withManufacturerRating(calc('CAN_STACK'), { result: 'UNKNOWN', violations: [], missing: ['Maximum vertical load'] }).result, 'CAN_STACK');
  });
});
