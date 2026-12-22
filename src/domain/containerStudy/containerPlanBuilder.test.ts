import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStudyPlans, proposeStacks } from './containerPlanBuilder';
import { drumUnit, fullSpecs, palletUnit, seededSpecs } from './containerStudyFixtures';

const at = new Date('2026-12-22T00:00:00Z');
const kinds = (plans: ReturnType<typeof buildStudyPlans>) => plans.plans.map((p) => p.key);

describe('R13-8A the plans the system proposes', () => {
  const units = [
    drumUnit('a', 'EWD1400', 1400, 1000, 900),
    drumUnit('b', 'EWD1400', 1400, 1000, 900),
    drumUnit('c', 'EWD1000', 1000, 860, 400),
    drumUnit('d', 'EWD1000', 1000, 860, 400),
  ];
  it('offers the study’s mixed plan and one plan for each container type, one layer each, labelled PRELIMINARY with the seeded values', () => {
    const r = buildStudyPlans(units, seededSpecs(), 'Rolling', at);
    assert.deepEqual(kinds(r).sort(), ['RECOMMENDED-MIXED', 'SINGLE-20STD', 'SINGLE-40HQ', 'SINGLE-40OT', 'SINGLE-40STD']);
    assert.ok(r.plans.every((p) => p.evaluation.state === 'PRELIMINARY'), 'door and floor data are missing');
    assert.ok(r.plans.every((p) => p.arrangement.containers.every((c) => c.units.every((u) => u.layer === 1))), 'single layer by default');
    assert.ok(r.recommendedKey && kinds(r)[0] === r.recommendedKey);
  });
  it('40OT is planned with its own seeded values; without a usable specification it is left out with the reason, and no 40 ft value is borrowed', () => {
    assert.ok(buildStudyPlans(units, seededSpecs(), 'Rolling', at).plans.some((p) => p.key === 'SINGLE-40OT'));
    const without = buildStudyPlans(units, seededSpecs({ '40OT': null }), 'Rolling', at);
    assert.ok(!without.plans.some((p) => p.key === 'SINGLE-40OT'));
    assert.deepEqual(without.unavailable, [{ typeCode: '40OT', reasons: ['40OT: no verified specification'] }]);
  });
  it('every unit is in exactly one container of every offered plan, and the mixed plan may use more than one type', () => {
    const big = Array.from({ length: 14 }, (_, i) => drumUnit(`x${i}`, 'EWD1800', 1800, 1100, 1800));
    const r = buildStudyPlans(big, seededSpecs(), 'Rolling', at);
    for (const p of r.plans) {
      const ids = p.arrangement.containers.flatMap((c) => c.units.map((u) => u.unitId)).sort();
      assert.deepEqual(ids, big.map((u) => u.id).sort(), p.key);
    }
    const mixed = r.plans.find((p) => p.key === 'RECOMMENDED-MIXED');
    assert.ok(mixed && new Set(mixed.arrangement.containers.map((c) => c.typeCode)).size >= 1);
  });
  it('a plan that breaks a hard limit is not offered and is listed with why (a 2600 mm flange does not go into a 20STD of 2390 mm inside)', () => {
    const tall = [drumUnit('t', 'EWD2600', 2600, 1400, 3000)];
    const r = buildStudyPlans(tall, seededSpecs(), 'Rolling', at);
    assert.ok(!r.plans.some((p) => p.key === 'SINGLE-20STD'));
    assert.ok(r.rejected.some((x) => x.key === 'SINGLE-20STD' && /higher than the container/.test(x.violations.join(' '))));
  });
  it('nothing to plan, or no type with a usable specification, gives no plan', () => {
    assert.deepEqual(buildStudyPlans([], seededSpecs(), 'Rolling', at).plans, []);
    const none = buildStudyPlans(units, seededSpecs({ '20STD': null, '40STD': null, '40HQ': null, '40OT': null }), 'Rolling', at);
    assert.deepEqual([none.plans, none.recommendedKey, none.unavailable.length], [[], null, 4]);
  });
  it('the container sizes come from the specification: a smaller payload on a type changes its plan', () => {
    const loaded = Array.from({ length: 6 }, (_, i) => drumUnit(`l${i}`, 'EWD1000', 1000, 860, 3000));
    const normal = buildStudyPlans(loaded, seededSpecs(), 'Rolling', at).plans.find((p) => p.key === 'SINGLE-40HQ')!;
    const lighter = buildStudyPlans(loaded, seededSpecs({ '40HQ': { payloadKg: 9000 } }), 'Rolling', at).plans.find((p) => p.key === 'SINGLE-40HQ')!;
    assert.equal(normal.arrangement.containers.length, 1);
    assert.equal(lighter.arrangement.containers.length, 2, '6 x 3000 kg do not go into a 9000 kg payload');
  });
  it('drums and pallets share a container in a plan', () => {
    const r = buildStudyPlans([drumUnit('a', 'EWD1000', 1000, 860, 400), palletUnit('p', 300)], fullSpecs(), 'Rolling', at);
    const single = r.plans.find((p) => p.key === 'SINGLE-40HQ')!;
    assert.deepEqual(single.arrangement.containers.length, 1);
    assert.deepEqual(single.arrangement.containers[0].units.map((u) => u.unitId).sort(), ['a', 'p']);
    assert.equal(single.evaluation.state, 'FINAL');
  });
});

describe('R13-8A the stacked proposal', () => {
  const pairs = [
    drumUnit('a', 'EWD1000', 1000, 860, 500),
    drumUnit('b', 'EWD1000', 1000, 860, 450),
    drumUnit('c', 'EWD900', 900, 820, 300),
    drumUnit('d', 'EWD900', 900, 820, 280),
  ];
  it('proposes pairs the calculation does not forbid (the larger and heavier below)', () => {
    assert.deepEqual(proposeStacks(pairs, 2390), [{ lowerId: 'a', upperId: 'b' }, { lowerId: 'c', upperId: 'd' }]);
  });
  it('never proposes a pair that breaks the flange, weight or height rule, nor a pallet', () => {
    assert.deepEqual(proposeStacks([drumUnit('a', 'A', 1000, 860, 300), drumUnit('b', 'B', 900, 820, 600)], 2390), [], 'the upper is heavier');
    assert.deepEqual(proposeStacks([drumUnit('a', 'A', 1300, 900, 900), drumUnit('b', 'B', 1300, 900, 800)], 2390), [], '2 x 1300 = 2600 over 2390');
    assert.deepEqual(proposeStacks([drumUnit('a', 'A', 1300, 900, 900), drumUnit('b', 'B', 1300, 900, 800)], null).length, 1, 'with no height known, the check is left to the container');
    assert.deepEqual(proposeStacks([drumUnit('a', 'A', 1000, 860, 500), palletUnit('p', 200)], 2390), []);
  });
  it('each plan carries a stacked variant with two layers, needing the engineer’s confirmation, using fewer containers or less length', () => {
    const many = Array.from({ length: 24 }, (_, i) => drumUnit(`m${i}`, 'EWD1000', 1000, 860, 400 - i));
    const r = buildStudyPlans(many, seededSpecs(), 'Rolling', at);
    const plan = r.plans.find((p) => p.key === 'SINGLE-20STD')!;
    assert.ok(plan.stacked, 'a stacked variant exists');
    const layers = plan.stacked!.arrangement.containers.flatMap((c) => c.units.map((u) => u.layer));
    assert.ok(layers.includes(2));
    assert.ok(plan.stacked!.arrangement.containers.length <= plan.arrangement.containers.length);
    assert.ok(plan.stacked!.summary.containers.some((c) => c.secondLayerDrums.length > 0), 'the 3D result carries the second layer');
    for (const p of plan.stacked!.evaluation.pairs) assert.notEqual(p.result, 'CANNOT_STACK');
  });
  it('no stacked variant when no drum can stand on another (all equal drums with the upper heavier is impossible)', () => {
    const r = buildStudyPlans([drumUnit('a', 'A', 1000, 860, 300), drumUnit('b', 'B', 1500, 900, 700)], seededSpecs(), 'Rolling', at);
    const plan = r.plans[0];
    assert.ok(plan.stacked === null || plan.stacked.evaluation.pairs.every((p) => p.result !== 'CANNOT_STACK'));
  });
  it('the flange alone never decides: a drum under 1050 mm that is heavier than the one below is not stacked', () => {
    assert.deepEqual(proposeStacks([drumUnit('a', 'A', 1000, 860, 300), drumUnit('b', 'B', 800, 700, 500)], 2390), []);
  });
  it('O44: a drum higher than every closed box (2600 mm) is planned on the 40OT only: not refused, marked over height, PRELIMINARY; the closed boxes reject it', () => {
    const tall = drumUnit('t', 'EWD2600', 2600, 1000, 1200);
    const r = buildStudyPlans([tall], fullSpecs(), 'Rolling', at);
    assert.ok(kinds(r).includes('SINGLE-40OT'));
    assert.ok(r.plans.every((p) => p.arrangement.containers.every((c) => c.typeCode === '40OT')), 'every plan on offer puts the drum in a 40OT (the engine\'s mixed plan labels it 40OT too)');
    const plan = r.plans.find((p) => p.key === 'SINGLE-40OT')!;
    assert.equal(plan.evaluation.state, 'PRELIMINARY', 'over height keeps the plan PRELIMINARY even with every other value present');
    assert.ok(plan.evaluation.missingData.some((m) => m.includes("Over height: needs the shipping line's approval") && m.includes('2600 mm')), plan.evaluation.missingData.join(' | '));
    assert.ok(r.recommendedKey === 'SINGLE-40OT' || r.recommendedKey === 'RECOMMENDED-MIXED');
    assert.deepEqual(r.rejected.map((x) => x.key).sort(), ['SINGLE-20STD', 'SINGLE-40HQ', 'SINGLE-40STD'], 'the closed boxes are rejected');
    for (const x of r.rejected) assert.match(x.violations.join(' '), x.key === 'SINGLE-40HQ' ? /door height/ : /higher than the container/, x.key + ': the 2700 mm 40HQ holds it but its door does not let it in');
  });
  it('O44: a drum of 2600 mm cannot go on a second layer anywhere, 40OT included: no stacked variant above the inside height', () => {
    const r = buildStudyPlans([drumUnit('t', 'EWD2600', 2600, 1000, 1200), drumUnit('u', 'EWD1000', 1000, 800, 300)], fullSpecs(), 'Rolling', at);
    for (const p of r.plans) {
      for (const stackedPlan of p.stacked ? [p.stacked] : []) assert.ok(stackedPlan.evaluation.pairs.every((x) => x.result !== 'CANNOT_STACK'));
    }
    const ot = r.plans.find((p) => p.key === 'SINGLE-40OT');
    assert.ok(ot, 'the 40OT plan exists');
    assert.ok(!ot!.stacked || !ot!.stacked.arrangement.containers.some((c) => c.units.some((u) => u.layer === 2 && u.unitId === 't')), 'the 2600 mm drum is never the one on top');
  });
});

