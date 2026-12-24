import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drumStackingEligibility } from './drumStacking';
import { container, drum } from './stackingSafetyFixtures';

const c40 = container('40HQ');

describe('R13-7A drum stacking eligibility: ELIGIBLE only on complete verified data', () => {
  it('two drums with complete verified data inside a container with verified data are ELIGIBLE', () => {
    const r = drumStackingEligibility(drum('A'), drum('B'), c40);
    assert.equal(r.result, 'ELIGIBLE');
    assert.deepEqual(r.violations, []);
    assert.deepEqual(r.missing, []);
  });
  it('a stack just inside the limits is ELIGIBLE', () => {
    const r = drumStackingEligibility(drum('A', { flangeMm: 1000 }), drum('B', { flangeMm: 1000 }), container('40HQ', { internalHeightMm: 2000, doorHeightMm: 2050, loadingClearanceMm: 50 }), { orientation: 'UPRIGHT' });
    assert.equal(r.result, 'ELIGIBLE');
  });
});

describe('R13-7A drum stacking eligibility: unknown', () => {
  it('a DRAFT version is ignored: no verified data is UNKNOWN, never ELIGIBLE', () => {
    const r = drumStackingEligibility(drum('A', {}, { status: 'DRAFT' }), drum('B'), c40);
    assert.equal(r.result, 'UNKNOWN');
    assert.ok(r.missing.includes('Verified safety data for drum A'));
  });
  it('a RETIRED version and an expired version are ignored', () => {
    assert.equal(drumStackingEligibility(drum('A', {}, { status: 'RETIRED' }), drum('B'), c40).result, 'UNKNOWN');
    assert.equal(drumStackingEligibility(drum('A', {}, { validTo: '2026-06-01T00:00:00.000Z' }), drum('B'), c40, { at: new Date('2026-12-22T00:00:00Z') }).result, 'UNKNOWN');
  });
  it('a drum with no safety record at all is UNKNOWN', () => {
    const r = drumStackingEligibility(drum('A', {}, null), drum('B'), c40);
    assert.equal(r.result, 'UNKNOWN');
  });
  it('every missing field is named: maximum vertical load, tiers, orientation, securing method', () => {
    const r = drumStackingEligibility(
      drum('A', {}, { maxVerticalLoadKg: null, maxTiers: null, permittedOrientations: null, approvedSecuringMethod: null }),
      drum('B'),
      c40
    );
    assert.equal(r.result, 'UNKNOWN');
    for (const field of ['Maximum vertical load (drum A)', 'Maximum tiers (drum A)', 'Permitted orientation (drum A)', 'Approved securing method (drum A)']) {
      assert.ok(r.missing.includes(field), field);
    }
  });
  it('a loaded weight nobody entered is UNKNOWN naming the drum', () => {
    const r = drumStackingEligibility(drum('A'), drum('B', { loadedWeightKg: null }), c40);
    assert.equal(r.result, 'UNKNOWN');
    assert.ok(r.missing.includes('Loaded weight of drum B'));
  });
  it('a flange under any size alone never makes a drum ELIGIBLE: without verified data it is UNKNOWN', () => {
    for (const flange of [600, 900, 1000, 1049]) {
      const r = drumStackingEligibility(drum('A', { flangeMm: flange }, null), drum('B', { flangeMm: flange }, null), c40);
      assert.equal(r.result, 'UNKNOWN', `flange ${flange}`);
    }
  });
  it('no container chosen, or a container with no verified spec, is UNKNOWN', () => {
    assert.equal(drumStackingEligibility(drum('A'), drum('B'), null).result, 'UNKNOWN');
    assert.equal(drumStackingEligibility(drum('A'), drum('B'), container('40HQ', null)).result, 'UNKNOWN');
    assert.equal(drumStackingEligibility(drum('A'), drum('B'), container('40HQ', { status: 'DRAFT' })).result, 'UNKNOWN');
  });
  it('a 40OT with no spec of its own is UNKNOWN: it never borrows the 40STD values', () => {
    const forty = container('40STD');
    const ot = { typeCode: '40OT', versions: [] };
    assert.equal(drumStackingEligibility(drum('A'), drum('B'), forty).result, 'ELIGIBLE');
    const r = drumStackingEligibility(drum('A'), drum('B'), ot);
    assert.equal(r.result, 'UNKNOWN');
    assert.ok(r.missing.includes('Verified safety data for container type 40OT'));
  });
});

describe('R13-7A drum stacking eligibility: NOT_ELIGIBLE', () => {
  it('manufacturer says no stacking', () => {
    assert.equal(drumStackingEligibility(drum('A', {}, { stackingPermitted: false }), drum('B'), c40).result, 'NOT_ELIGIBLE');
    assert.equal(drumStackingEligibility(drum('A'), drum('B', {}, { stackingPermitted: false }), c40).result, 'NOT_ELIGIBLE');
  });
  it('the load on the lower drum is over its maximum vertical load', () => {
    const r = drumStackingEligibility(drum('A', {}, { maxVerticalLoadKg: 250 }), drum('B', { loadedWeightKg: 300 }), c40);
    assert.equal(r.result, 'NOT_ELIGIBLE');
    assert.match(r.violations[0], /over its maximum vertical load/);
  });
  it('a limit that is exceeded decides even when other data is missing', () => {
    const r = drumStackingEligibility(drum('A', {}, { maxVerticalLoadKg: 250, maxTiers: null }), drum('B', { loadedWeightKg: 300 }), c40);
    assert.equal(r.result, 'NOT_ELIGIBLE');
    assert.ok(r.missing.length > 0);
  });
  it('more tiers than the manufacturer allows', () => {
    assert.equal(drumStackingEligibility(drum('A', {}, { maxTiers: 2 }), drum('B'), c40, { tiers: 3 }).result, 'NOT_ELIGIBLE');
  });
  it('an orientation the manufacturer does not permit', () => {
    assert.equal(drumStackingEligibility(drum('A', {}, { permittedOrientations: ['UPRIGHT'] }), drum('B'), c40, { orientation: 'ON_SIDE' }).result, 'NOT_ELIGIBLE');
  });
  it('the upper drum is not approved to be stacked on this lower drum', () => {
    assert.equal(drumStackingEligibility(drum('A'), drum('B', {}, { canBeStackedOn: ['C'] }), c40).result, 'NOT_ELIGIBLE');
    assert.equal(drumStackingEligibility(drum('A'), drum('B', {}, { canBeStackedOn: ['A'] }), c40).result, 'ELIGIBLE');
  });
  it('a stack higher than the container inside', () => {
    const r = drumStackingEligibility(drum('A', { outerWidthMm: 1200 }), drum('B', { outerWidthMm: 1200 }), container('40HQ', { internalHeightMm: 2300, doorHeightMm: 2600 }));
    assert.equal(r.result, 'NOT_ELIGIBLE');
    assert.match(r.violations[0], /internal height/);
  });
  it('a stack that passes inside but not the door with the loading clearance', () => {
    const r = drumStackingEligibility(drum('A', { outerWidthMm: 1000 }), drum('B', { outerWidthMm: 1000 }), container('40HQ', { internalHeightMm: 2400, doorHeightMm: 2040, loadingClearanceMm: 50 }));
    assert.equal(r.result, 'NOT_ELIGIBLE');
    assert.match(r.violations[0], /door height/);
  });
});
