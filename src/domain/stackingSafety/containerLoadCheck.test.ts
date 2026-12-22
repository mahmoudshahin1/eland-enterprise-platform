import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { containerLoadCheck, type LoadPlacement } from './containerLoadCheck';
import { container } from './stackingSafetyFixtures';

const placement = (over: Partial<LoadPlacement> = {}): LoadPlacement => ({
  drumCode: 'A',
  count: 10,
  grossWeightKg: 500,
  lengthMm: 800,
  widthMm: 800,
  heightMm: 1000,
  perContactLoadKg: 300,
  linearLoadKgPerM: null,
  ...over,
});

describe('R13-7A container load check', () => {
  it('a load inside every verified limit PASSES, and a single layer is checked the same way', () => {
    const r = containerLoadCheck(container('40HQ'), [placement()]);
    assert.equal(r.result, 'PASS');
    assert.deepEqual([r.violations, r.missing], [[], []]);
  });
  it('over the payload FAILS', () => {
    const r = containerLoadCheck(container('40HQ', { payloadKg: 4000 }), [placement()]);
    assert.equal(r.result, 'FAIL');
    assert.match(r.violations[0], /payload/);
  });
  it('a stack higher than the inside, or wider than the container, FAILS', () => {
    assert.equal(containerLoadCheck(container('40HQ', { internalHeightMm: 900 }), [placement()]).result, 'FAIL');
    assert.equal(containerLoadCheck(container('40HQ', { internalWidthMm: 700 }), [placement()]).result, 'FAIL');
  });
  it('a stack that does not pass the door with the loading clearance FAILS', () => {
    assert.equal(containerLoadCheck(container('40HQ', { doorHeightMm: 1040, loadingClearanceMm: 50 }), [placement()]).result, 'FAIL');
    assert.equal(containerLoadCheck(container('40HQ', { doorWidthMm: 840, loadingClearanceMm: 50 }), [placement()]).result, 'FAIL');
  });
  it('a load over the uniform floor rating FAILS (total weight over the floor area)', () => {
    const r = containerLoadCheck(container('40HQ', { floorUniformLoadRating: 300 }), [placement({ count: 20 })]);
    assert.equal(r.result, 'FAIL');
    assert.match(r.violations[0], /per m2/);
  });
  it('a concentrated load over the rating FAILS, per contact patch and per metre', () => {
    assert.equal(containerLoadCheck(container('40HQ', { floorConcentratedLoadRating: 200 }), [placement({ perContactLoadKg: 300 })]).result, 'FAIL');
    const perM = container('40HQ', { floorConcentratedLoadUnit: 'KG_PER_M', floorConcentratedLoadRating: 400 });
    assert.equal(containerLoadCheck(perM, [placement({ linearLoadKgPerM: 700 })]).result, 'FAIL');
    assert.equal(containerLoadCheck(perM, [placement({ linearLoadKgPerM: 300 })]).result, 'PASS');
  });
  it('a missing spec is UNKNOWN naming the container; a draft spec does not count', () => {
    assert.equal(containerLoadCheck(container('40HQ', null), [placement()]).result, 'UNKNOWN');
    assert.equal(containerLoadCheck(container('40HQ', { status: 'DRAFT' }), [placement()]).result, 'UNKNOWN');
    assert.equal(containerLoadCheck(null, [placement()]).result, 'UNKNOWN');
  });
  it('a 40OT with no spec of its own is UNKNOWN, with a 40STD spec on file', () => {
    const r = containerLoadCheck({ typeCode: '40OT', versions: [] }, [placement()]);
    assert.equal(r.result, 'UNKNOWN');
    assert.ok(r.missing[0].includes('40OT'));
    assert.equal(containerLoadCheck(container('40STD'), [placement()]).result, 'PASS');
  });
  it('a missing rating or method is UNKNOWN naming it; a concentrated rating with no method is not used', () => {
    const noUniform = containerLoadCheck(container('40HQ', { floorUniformLoadRating: null }), [placement()]);
    assert.equal(noUniform.result, 'UNKNOWN');
    assert.ok(noUniform.missing.some((m) => m.startsWith('Floor uniform load rating')));
    const noMethod = containerLoadCheck(container('40HQ', { concentratedLoadMethodRef: null }), [placement()]);
    assert.equal(noMethod.result, 'UNKNOWN');
    assert.ok(noMethod.missing.some((m) => m.startsWith('Method for the concentrated floor load')));
  });
  it('a wrong unit on the uniform rating is not guessed: UNKNOWN', () => {
    const r = containerLoadCheck(container('40HQ', { floorUniformLoadUnit: 'LB_PER_FT2' }), [placement()]);
    assert.equal(r.result, 'UNKNOWN');
  });
  it('a weight nobody entered is UNKNOWN, but an exceeded limit still FAILS', () => {
    const r = containerLoadCheck(container('40HQ', { internalHeightMm: 900 }), [placement({ grossWeightKg: null })]);
    assert.equal(r.result, 'FAIL');
    assert.ok(r.missing.some((m) => m.includes('Gross weight')));
  });
});
