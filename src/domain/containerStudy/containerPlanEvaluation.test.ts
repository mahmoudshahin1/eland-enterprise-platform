import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drumVersion } from '../stackingSafety/stackingSafetyFixtures';
import type { Arrangement } from './containerStudyTypes';
import { drumUnit, fullSpecs, palletUnit, seededSpecs } from './containerStudyFixtures';
import { evaluateArrangement } from './containerPlanEvaluation';

const at = new Date('2026-12-22T00:00:00Z');
const one = (type: '20STD' | '40STD' | '40HQ' | '40OT', ids: string[], extra: Array<{ unitId: string; layer: 2; onUnitId: string }> = []): Arrangement => ({
  stuffing: 'Rolling',
  containers: [{ typeCode: type, units: [...ids.map((unitId) => ({ unitId, layer: 1 as const })), ...extra] }],
});

describe('R13-8A plan state: PRELIMINARY with what is missing, FINAL only on complete data', () => {
  const units = [drumUnit('a', 'EWD1400', 1400, 1000, 900), drumUnit('b', 'EWD1000', 1000, 860, 400)];
  it('with the seeded values only, a single-layer plan is PRELIMINARY and lists the door and the floor data as missing (never FINAL, never refused)', () => {
    const e = evaluateArrangement(one('40HQ', ['a', 'b']), units, seededSpecs(), { at });
    assert.equal(e.state, 'PRELIMINARY');
    assert.deepEqual(e.violations, []);
    const text = e.missingData.join(' | ');
    for (const need of [/Door width/, /Door height/, /Loading clearance/, /Floor uniform load rating/, /Floor concentrated load rating/]) assert.match(text, need);
    assert.ok(e.containers[0].fits);
    assert.equal(e.containers[0].weightKg, 1300);
    assert.equal(e.containers[0].weightLoadPct, 5);
  });
  it('with every value present and every check passed the plan is FINAL', () => {
    const e = evaluateArrangement(one('40HQ', ['a', 'b']), units, fullSpecs(), { at });
    assert.deepEqual([e.state, e.violations, e.missingData], ['FINAL', [], []]);
    assert.equal(e.containers[0].load.result, 'PASS');
  });
  it('40OT is plannable with its own seeded values, and refused when it has none (no 40 ft values are used)', () => {
    assert.equal(evaluateArrangement(one('40OT', ['a', 'b']), units, seededSpecs(), { at }).state, 'PRELIMINARY');
    const none = evaluateArrangement(one('40OT', ['a', 'b']), units, seededSpecs({ '40OT': null }), { at });
    assert.equal(none.state, 'INVALID');
    assert.match(none.violations.join(' '), /40OT: no verified specification/);
  });
  it('a unit with a value missing keeps the plan PRELIMINARY and says which (a drum with no weight)', () => {
    const e = evaluateArrangement(one('40HQ', ['a', 'b']), [units[0], drumUnit('b', 'EWD1000', 1000, 860, null, { missing: ['The weight of the cable on this drum is not known.'] })], fullSpecs(), { at });
    assert.equal(e.state, 'PRELIMINARY');
    assert.ok(e.missingData.some((m) => /drum EWD1000 \(line 1\): The weight of the cable/.test(m)));
    assert.ok(e.missingData.some((m) => /Gross weight of every drum/.test(m)));
  });
});

describe('R13-8A hard limits: INVALID, never overridable', () => {
  it('a load over the payload is INVALID', () => {
    const heavy = [drumUnit('a', 'H1', 1000, 860, 14000), drumUnit('b', 'H2', 1000, 860, 14000)];
    const e = evaluateArrangement(one('40HQ', ['a', 'b']), heavy, fullSpecs(), { at });
    assert.equal(e.state, 'INVALID');
    assert.match(e.violations.join(' '), /28000 kg, over the payload of 26000 kg/);
  });
  it('a drum higher than the container is INVALID (a 2500 mm flange in a 2390 mm 40STD)', () => {
    const tall = [drumUnit('a', 'BIG', 2500, 1300, 3000)];
    assert.match(evaluateArrangement(one('40STD', ['a']), tall, fullSpecs(), { at }).violations.join(' '), /higher than the container/);
  });
  it('a drum that does not pass the door with the clearance is INVALID once the door is known', () => {
    const wide = [drumUnit('a', 'WIDE', 1000, 2320, 500)];
    assert.match(evaluateArrangement(one('40HQ', ['a']), wide, fullSpecs(), { at }).violations.join(' '), /does not pass the door width/);
  });
  it('a floor rating exceeded is INVALID', () => {
    const e = evaluateArrangement(one('40HQ', ['a']), [drumUnit('a', 'LOAD', 1000, 860, 25000)], fullSpecs({ '40HQ': { floorConcentratedLoadRating: 10000 } }), { at });
    assert.equal(e.state, 'INVALID');
    assert.match(e.violations.join(' '), /one contact patch, over the rating of 10000/);
  });
  it('more drums than go into the container by the packing rule is INVALID', () => {
    const many = Array.from({ length: 30 }, (_, i) => drumUnit(`d${i}`, 'EWD1800', 1800, 1100, 200));
    const e = evaluateArrangement(one('20STD', many.map((u) => u.id)), many, fullSpecs(), { at });
    assert.equal(e.state, 'INVALID');
    assert.match(e.violations.join(' '), /do not fit inside it by the packing rule/);
  });
  it('an arrangement that is not a real one is INVALID: a unit missing, twice, unknown, a second layer on nothing or on a pallet', () => {
    const us = [drumUnit('a', 'A', 1000, 860, 400), drumUnit('b', 'B', 900, 820, 300), palletUnit('p', 300)];
    const check = (arr: Arrangement) => evaluateArrangement(arr, us, fullSpecs(), { at, stackingConfirmed: true });
    assert.match(check(one('40HQ', ['a', 'b'])).violations.join(' '), /pallet PWD02 \(line 2\) is in no container/);
    assert.match(check(one('40HQ', ['a', 'b', 'p', 'a'])).violations.join(' '), /more than one place/);
    assert.match(check(one('40HQ', ['a', 'b', 'p', 'zzz'])).violations.join(' '), /zzz is not a drum or pallet of this quotation/);
    assert.match(check(one('40HQ', ['a', 'p'], [{ unitId: 'b', layer: 2, onUnitId: 'nope' }])).violations.join(' '), /without a drum under it/);
    assert.match(check(one('40HQ', ['a', 'b'], [{ unitId: 'p', layer: 2, onUnitId: 'a' }])).violations.join(' '), /pallets are not stacked/);
    assert.match(check(one('40HQ', ['a', 'p'], [{ unitId: 'b', layer: 2, onUnitId: 'p' }])).violations.join(' '), /cannot stand on a pallet/);
  });
});

describe('R13-8A stacking in a plan: confirmed by the engineer, calculated, never over CANNOT STACK', () => {
  const lower = drumUnit('a', 'EWD1400', 1400, 1000, 900);
  const upper = drumUnit('b', 'EWD1000', 1000, 860, 400);
  const stacked = (): Arrangement => one('40HQ', ['a'], [{ unitId: 'b', layer: 2, onUnitId: 'a' }]);
  it('a stacked plan that was not confirmed is refused', () => {
    const e = evaluateArrangement(stacked(), [lower, upper], fullSpecs(), { at });
    assert.equal(e.state, 'INVALID');
    assert.match(e.violations.join(' '), /stacking has not been confirmed by the engineer/);
  });
  it('confirmed, with every value known and a pair that CAN STACK, the plan is FINAL (the manufacturer left no data)', () => {
    const e = evaluateArrangement(stacked(), [lower, upper], fullSpecs(), { at, stackingConfirmed: true });
    assert.deepEqual([e.state, e.pairs.map((p) => p.result)], ['FINAL', ['CAN_STACK']]);
  });
  it('a pair that CANNOT STACK is INVALID even when the engineer confirms (a larger flange on top)', () => {
    const bad = evaluateArrangement(one('40HQ', ['b'], [{ unitId: 'a', layer: 2, onUnitId: 'b' }]), [lower, upper], fullSpecs(), { at, stackingConfirmed: true });
    assert.equal(bad.state, 'INVALID');
    assert.deepEqual(bad.pairs.map((p) => p.result), ['CANNOT_STACK']);
    assert.match(bad.violations.join(' '), /cannot stand on drum EWD1000/);
  });
  it('a pair with a missing weight is NOT CHECKED: confirmed, it is allowed and the plan stays PRELIMINARY, listing it', () => {
    const e = evaluateArrangement(stacked(), [lower, drumUnit('b', 'EWD1000', 1000, 860, null)], fullSpecs(), { at, stackingConfirmed: true });
    assert.equal(e.state, 'PRELIMINARY');
    assert.deepEqual(e.pairs.map((p) => p.result), ['NOT_CHECKED']);
    assert.ok(e.missingData.some((m) => /Stacking of drum EWD1000 on drum EWD1400 was not checked/.test(m)));
  });
  it('a lagged drum with a missing lagged value keeps the plan PRELIMINARY and lists it', () => {
    const lagged = drumUnit('b', 'EWD1000', 1000, 860, 400, { lagged: true, missing: ['The lagged weight of drum EWD1000 is not entered.'] });
    const e = evaluateArrangement(one('40HQ', ['a', 'b']), [lower, lagged], fullSpecs(), { at });
    assert.equal(e.state, 'PRELIMINARY');
    assert.ok(e.missingData.some((m) => /lagged weight of drum EWD1000 is not entered/.test(m)));
  });
  it('a manufacturer limit the pair exceeds makes the stacking CANNOT (stricter than the calculation)', () => {
    const limited = drumUnit('a', 'EWD1400', 1400, 1000, 900, { safetyVersions: [drumVersion({ maxVerticalLoadKg: 100 })] });
    const e = evaluateArrangement(stacked(), [limited, upper], fullSpecs(), { at, stackingConfirmed: true });
    assert.equal(e.state, 'INVALID');
    assert.match(e.violations.join(' '), /over its maximum vertical load of 100 kg/);
  });
});

describe('R13-8A pallets as load units beside drums', () => {
  it('drums and pallets share a container', () => {
    const e = evaluateArrangement(one('40HQ', ['a', 'p']), [drumUnit('a', 'EWD1000', 1000, 860, 400), palletUnit('p', 300)], fullSpecs(), { at });
    assert.deepEqual([e.state, e.containers[0].unitCount, e.containers[0].weightKg], ['FINAL', 2, 700]);
  });
  it('a pallet over the payload is refused', () => {
    const e = evaluateArrangement(one('40HQ', ['p']), [palletUnit('p', 27000)], fullSpecs(), { at });
    assert.equal(e.state, 'INVALID');
    assert.match(e.violations.join(' '), /over the payload of 26000 kg/);
  });
  it('a pallet with a pending footprint or a missing weight cannot make a FINAL plan, and the data is listed', () => {
    const pending = palletUnit('p', 300, { missing: ['The pallet footprint is waiting for approval.'] });
    const e = evaluateArrangement(one('40HQ', ['p']), [pending], fullSpecs(), { at });
    assert.equal(e.state, 'PRELIMINARY');
    assert.ok(e.missingData.some((m) => /pallet footprint is waiting for approval/.test(m)));
    const noWeight = evaluateArrangement(one('40HQ', ['p']), [palletUnit('p', null, { missing: ['The empty weight of the pallet is not entered.'] })], fullSpecs(), { at });
    assert.equal(noWeight.state, 'PRELIMINARY');
    assert.ok(noWeight.missingData.some((m) => /empty weight of the pallet is not entered/.test(m)));
  });
});
