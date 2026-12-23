import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Arrangement } from './containerStudyTypes';
import { drumUnit, fullSpecs, palletUnit, seededSpecs } from './containerStudyFixtures';
import { stackingOutlook } from './stackingOutlook';

const at = new Date('2026-12-22T00:00:00Z');
const plan = (units: Array<{ unitId: string; layer: 1 | 2; onUnitId?: string }>): Arrangement => ({ stuffing: 'Rolling', containers: [{ typeCode: '40HQ', units }] });

describe('R13-8A the stacking answer shown for each drum of a plan', () => {
  const big = drumUnit('big', 'EWD1000', 1000, 860, 500);
  const mid = drumUnit('mid', 'EWD900', 900, 820, 400);
  const huge = drumUnit('huge', 'EWD1900', 1900, 1000, 900);
  it('a drum standing on another shows its pair’s answer; the one under it shows the same pair', () => {
    const o = stackingOutlook(plan([{ unitId: 'big', layer: 1 }, { unitId: 'mid', layer: 2, onUnitId: 'big' }]), [big, mid], seededSpecs(), at);
    assert.deepEqual(o.map((x) => [x.unitId, x.role, x.result, x.withUnitId]), [['big', 'LOWER', 'CAN_STACK', 'mid'], ['mid', 'UPPER', 'CAN_STACK', 'big']]);
  });
  it('a drum on its own shows the best it would get: CAN STACK on a larger and heavier drum, CANNOT STACK where none is possible, with why', () => {
    const o = stackingOutlook(plan([{ unitId: 'big', layer: 1 }, { unitId: 'mid', layer: 1 }, { unitId: 'huge', layer: 1 }]), [big, mid, huge], seededSpecs(), at);
    const by = Object.fromEntries(o.map((x) => [x.unitId, x]));
    assert.equal(by.mid.result, 'CAN_STACK');
    assert.equal(by.mid.withUnitId, 'big', 'it would stand on a drum at least as large and heavy');
    assert.equal(by.huge.result, 'CANNOT_STACK');
    assert.match(by.huge.reasons.join(' '), /flange of drum EWD1900 \(1900 mm\) is larger/);
  });
  it('a missing weight makes it NOT CHECKED, naming the value', () => {
    const o = stackingOutlook(plan([{ unitId: 'big', layer: 1 }, { unitId: 'mid', layer: 1 }]), [big, drumUnit('mid', 'EWD900', 900, 820, null)], seededSpecs(), at);
    const mid = o.find((x) => x.unitId === 'mid')!;
    assert.equal(mid.result, 'NOT_CHECKED');
    assert.ok(mid.missing.some((m) => /Gross weight of drum EWD900/.test(m)));
  });
  it('the only drum in a container has nothing to stand on; pallets get no answer', () => {
    const o = stackingOutlook(plan([{ unitId: 'big', layer: 1 }, { unitId: 'p', layer: 1 }]), [big, palletUnit('p', 100)], fullSpecs(), at);
    assert.deepEqual(o.map((x) => [x.unitId, x.result]), [['big', 'CANNOT_STACK']]);
    assert.match(o[0].reasons.join(' '), /No other drum in this container/);
  });
});
