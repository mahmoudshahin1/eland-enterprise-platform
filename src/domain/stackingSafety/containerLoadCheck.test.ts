import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { containerLoadCheck, type LoadPlacement } from './containerLoadCheck';
import { container, containerVersion } from './stackingSafetyFixtures';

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

const draftDoor = (over = {}) => containerVersion({ versionNo: 2, status: 'DRAFT', doorWidthMm: 2340, doorHeightMm: 2292, loadingClearanceMm: null, floorUniformLoadRating: null, floorUniformLoadUnit: null, floorConcentratedLoadRating: null, floorConcentratedLoadUnit: null, loadTestBasis: null, concentratedLoadMethodRef: null, sourceRef: 'Hapag-Lloyd published specification, example values, not verified by Energya', validFrom: null, ...over });
const seededNoDoor = (over = {}) => containerVersion({ doorWidthMm: null, doorHeightMm: null, loadingClearanceMm: null, floorUniformLoadRating: null, floorUniformLoadUnit: null, floorConcentratedLoadRating: null, floorConcentratedLoadUnit: null, concentratedLoadMethodRef: null, internalLengthMm: 5900, internalWidthMm: 2350, internalHeightMm: 2390, payloadKg: 26000, ...over });

describe('R13-8A O32: a door size nobody has verified yet (a draft with a published specification\'s values) is a limit and is listed as not verified', () => {
  const twenty = (versions = [seededNoDoor(), draftDoor()]) => ({ typeCode: '20STD', versions });
  it('a stack too high for the published door FAILS even though no verified version gives a door; the door is listed as not verified', () => {
    const r = containerLoadCheck(twenty(), [placement({ heightMm: 2300, count: 1 })]);
    assert.equal(r.result, 'FAIL');
    assert.match(r.violations.join(' '), /does not pass the door height \(no loading clearance is entered yet, so none is taken off\)/);
    assert.ok(r.missing.some((m) => /^Door width \(container 20STD\): 2340 mm from a published specification is used as a limit; it is not verified/.test(m)));
    assert.ok(r.missing.some((m) => /^Door height \(container 20STD\): 2292 mm/.test(m)));
    assert.ok(r.missing.includes('Loading clearance (container 20STD)'));
  });
  it('a load that passes the published door is not refused, and stays UNKNOWN (not PASS): the door is not verified', () => {
    const r = containerLoadCheck(twenty(), [placement({ heightMm: 2000, widthMm: 1500, count: 1 })]);
    assert.deepEqual(r.violations, []);
    assert.equal(r.result, 'UNKNOWN');
    assert.ok(r.missing.some((m) => /Door width .* not verified/.test(m)));
  });
  it('a verified door value wins over the draft\'s; with no draft and no verified door the door is simply missing and no limit is applied', () => {
    const verified = containerLoadCheck(twenty([seededNoDoor({ doorWidthMm: 2300, doorHeightMm: 2200, loadingClearanceMm: 50 }), draftDoor({ doorHeightMm: 1000 })]), [placement({ heightMm: 2100, count: 1 })]);
    assert.deepEqual(verified.violations, [], 'the verified 2200 mm door counts, not the draft\'s 1000 mm');
    assert.ok(!verified.missing.some((m) => /Door (width|height)/.test(m)), 'a verified door is not "not verified"');
    const none = containerLoadCheck(twenty([seededNoDoor()]), [placement({ heightMm: 2300, count: 1 })]);
    assert.deepEqual(none.violations, []);
    assert.ok(none.missing.includes('Door height (container 20STD)') && none.missing.includes('Door width (container 20STD)'));
  });
  it('the door values of a retired version or of a draft that has none are not used; the newest draft with a door counts', () => {
    const r = containerLoadCheck(twenty([seededNoDoor(), draftDoor({ versionNo: 2, status: 'RETIRED' }), draftDoor({ versionNo: 3, doorHeightMm: 2100 }), draftDoor({ versionNo: 4, doorWidthMm: null, doorHeightMm: null })]), [placement({ heightMm: 2150, count: 1 })]);
    assert.match(r.violations.join(' '), /door height/, 'the newest draft that gives a door (2100 mm) is the limit');
  });
});

describe('R13-8A O44: the 40OT is open on top', () => {
  const ot = (over = {}, extra: object[] = []) => ({ typeCode: '40OT', versions: [seededNoDoor({ internalLengthMm: 12000, ...over }), ...(extra as never[])] });
  it('a single layer higher than the inside height is not refused: it is marked "Over height: needs the shipping line\'s approval" and stays UNKNOWN (PRELIMINARY)', () => {
    const r = containerLoadCheck(ot(), [placement({ heightMm: 2600, count: 1, tiers: 1 })]);
    assert.deepEqual(r.violations, []);
    assert.equal(r.result, 'UNKNOWN');
    assert.ok(r.missing.some((m) => m.startsWith("Over height: needs the shipping line's approval") && m.includes('2600 mm') && m.includes('2390 mm')), r.missing.join(' | '));
  });
  it('negative: the same drum in a 20STD or a 40STD is refused (the closed boxes keep their inside height)', () => {
    for (const type of ['20STD', '40STD']) {
      const r = containerLoadCheck({ typeCode: type, versions: [seededNoDoor()] }, [placement({ heightMm: 2600, count: 1, tiers: 1 })]);
      assert.equal(r.result, 'FAIL', type);
      assert.match(r.violations.join(' '), /higher than the container/);
    }
  });
  it('negative: a second layer above the inside height is refused on a 40OT too', () => {
    const r = containerLoadCheck(ot(), [placement({ heightMm: 2600, count: 1, tiers: 2 })]);
    assert.equal(r.result, 'FAIL');
    assert.match(r.violations.join(' '), /higher than the container/);
    assert.ok(!r.missing.some((m) => m.startsWith('Over height')));
  });
  it('a drum or pallet that fits the roof opening passes; one wider (2230 mm) or longer (11552 mm) than it is refused; the opening is listed as not verified', () => {
    const fits = containerLoadCheck(ot(), [placement({ widthMm: 2230, lengthMm: 1000, heightMm: 1000, count: 1 })]);
    assert.deepEqual(fits.violations, []);
    assert.ok(fits.missing.some((m) => /^Roof opening of the 40OT: 2230 x 11552 mm from a published specification is used as a limit; it is not verified/.test(m)));
    const wide = containerLoadCheck(ot(), [placement({ widthMm: 2300, heightMm: 1000, count: 1 })]);
    assert.equal(wide.result, 'FAIL');
    assert.match(wide.violations.join(' '), /roof opening \(2230 mm wide\)/);
    const long = containerLoadCheck(ot({ internalLengthMm: 13000 }), [placement({ lengthMm: 11600, widthMm: 800, heightMm: 1000, count: 1 })]);
    assert.match(long.violations.join(' '), /roof opening \(11552 mm long\)/);
  });
  it('the door is no limit for a 40OT: a door too small for the drum does not refuse it and no door value is asked for; the same door refuses a 40STD', () => {
    const smallDoor = { doorWidthMm: 800, doorHeightMm: 900, loadingClearanceMm: 50 };
    const otR = containerLoadCheck(ot(smallDoor), [placement({ widthMm: 1500, heightMm: 1500, count: 1 })]);
    assert.deepEqual(otR.violations, []);
    assert.ok(!otR.missing.some((m) => /Door|Loading clearance/.test(m)), otR.missing.join(' | '));
    const std = containerLoadCheck({ typeCode: '40STD', versions: [seededNoDoor({ internalLengthMm: 12000, ...smallDoor })] }, [placement({ widthMm: 1500, heightMm: 1500, count: 1 })]);
    assert.equal(std.result, 'FAIL');
    assert.match(std.violations.join(' '), /door/);
  });
});

describe('R13-8A: the door is passed one drum at a time; the inside height is for the whole stack', () => {
  it('two drums stood on each other (2350 mm together) pass a 2292 mm door when each one does, and are held by the 2390 mm inside', () => {
    const c = { typeCode: '20STD', versions: [seededNoDoor(), draftDoor()] };
    const r = containerLoadCheck(c, [placement({ heightMm: 2350, unitHeightMm: 1350, tiers: 2, count: 1 })]);
    assert.deepEqual(r.violations, []);
  });
  it('negative: one drum taller than the door is refused even alone; a stack taller than the inside is refused whatever the door says', () => {
    const c = { typeCode: '20STD', versions: [seededNoDoor(), draftDoor()] };
    assert.match(containerLoadCheck(c, [placement({ heightMm: 2300, unitHeightMm: 2300, tiers: 1, count: 1 })]).violations.join(' '), /Drum A does not pass the door height/);
    assert.match(containerLoadCheck(c, [placement({ heightMm: 2500, unitHeightMm: 1250, tiers: 2, count: 1 })]).violations.join(' '), /higher than the container/);
  });
});

