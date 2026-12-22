import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStudyPlans } from './containerPlanBuilder';
import { drumUnit, seededSpecs } from './containerStudyFixtures';
import { optionViews } from './containerStudyView';
import { isRecommendedArrangement } from './recommendedChoice';
import type { Arrangement } from './containerStudyTypes';

const at = new Date('2026-12-22T00:00:00Z');
const units = [1, 2, 3, 4].map((i) => drumUnit(`m${i}`, 'EWD1000', 1000, 860, 420)).concat([1, 2, 3, 4].map((i) => drumUnit(`s${i}`, 'EWD900', 900, 820, 380)));

describe('R13-8A review fix 6: one rule for "is this the recommended plan" (the server sends it, the screen does not work it out)', () => {
  const plans = buildStudyPlans(units, seededSpecs(), 'Rolling', at);
  const recommended = plans.plans.find((p) => p.key === plans.recommendedKey) ?? null;
  it('the recommended plan, its stacked variant and the same containers in another distribution are the recommended plan', () => {
    assert.ok(recommended);
    assert.equal(isRecommendedArrangement(recommended!.arrangement, recommended), true);
    if (recommended!.stacked) assert.equal(isRecommendedArrangement(recommended!.stacked.arrangement, recommended), true);
    const shuffled: Arrangement = { ...recommended!.arrangement, containers: recommended!.arrangement.containers.map((c) => ({ ...c, units: [...c.units].reverse() })) };
    assert.equal(isRecommendedArrangement(shuffled, recommended), true);
  });
  it('another set of containers is not (it needs the reason); nor is anything when there is no recommended plan', () => {
    const other: Arrangement = { stuffing: 'Rolling', containers: [{ typeCode: '40OT', units: [] }, ...recommended!.arrangement.containers] };
    assert.equal(isRecommendedArrangement(other, recommended), false);
    assert.equal(isRecommendedArrangement(recommended!.arrangement, null), false);
  });
  it('each option carries rationaleRequired: false for the recommended one and for an option with the same containers, true for a different one', () => {
    const options = optionViews(plans, units, [], seededSpecs());
    const rec = options.find((o) => o.recommended)!;
    assert.equal(rec.rationaleRequired, false);
    for (const o of options) {
      const same = o.plan.mix === rec.plan.mix || (rec.stacked !== null && o.plan.mix === rec.stacked.mix);
      assert.equal(o.rationaleRequired, !same, `${o.key}: ${o.plan.mix} against ${rec.plan.mix}`);
    }
    assert.ok(options.some((o) => o.rationaleRequired), 'the fixture has an option that is not the recommended one');
  });
});
