import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateDrumCapacity } from './drumCapacityCalculator';
import { DEFAULT_ASSUMED_CLEARANCE_MM, optimizeDrumPlan, type DrumMasterForOptimization } from './drumOptimizationService';

/**
 * Parity vectors from the legacy CostSheet drum capacity tests (tests/v440.js §0).
 * Legacy units: flange/barrel/width mm, cable Ø mm, weight kg/km, MaxLoad kg.
 */
describe('drum capacity — legacy CostSheet parity', () => {
  it('1200/600/800 drum, clearance 15, Ø20 mm, 1000 kg/km, MaxLoad 2000 → 38 windings × 14 layers, 1470 m', () => {
    const r = calculateDrumCapacity(
      { drumCode: 'EWD1200-T', flange: 1200, barrel: 600, innerWidth: 800, clearanceMm: 15, maxLoadKg: 2000 },
      { cableDiameterMm: 20, approxWeightKgKm: 1000 }
    );
    assert.equal(r.status, 'OK');
    assert.equal(r.windingsPerLayer, Math.floor(800 / (20 * 1.03)));
    assert.equal(r.windingsPerLayer, 38);
    assert.equal(r.layers, Math.floor((1200 - 600 - 30) / 40));
    assert.equal(r.layers, 14);
    const geo = (38 * Math.PI * 14 * (600 + 14 * 20)) / 1000;
    assert.ok(Math.abs((r.geometricalCapacityMeters ?? 0) - geo) < 1e-6);
    assert.equal(r.loadLimitedCapacityMeters, 2000);
    assert.equal(r.maximumUsableLengthMeters, Math.floor(Math.min(geo, 2000) / 10) * 10);
    assert.equal(r.maximumUsableLengthMeters, 1470);
  });

  it('Ø > 50 mm uses the cable diameter as clearance', () => {
    const r = calculateDrumCapacity(
      { drumCode: 'EWD2200', flange: 2200, barrel: 1200, innerWidth: 1300, maxLoadKg: 8000 },
      { cableDiameterMm: 55, approxWeightKgKm: 4000 }
    );
    assert.equal(r.status, 'OK');
    assert.equal(r.clearanceUsedMm, 55);
    assert.equal(r.layers, Math.floor((2200 - 1200 - 110) / 110));
  });

  it('a cable too big for the drum is refused (no usable length)', () => {
    const r = calculateDrumCapacity(
      { drumCode: 'Y', flange: 630, barrel: 375, innerWidth: 400, maxLoadKg: 250 },
      { cableDiameterMm: 200, approxWeightKgKm: 9000 }
    );
    assert.notEqual(r.status, 'OK');
    assert.equal(r.maximumUsableLengthMeters, null);
  });

  it('missing clearance on a Ø ≤ 50 mm cable stays INCOMPLETE in the raw calculator (no silent default)', () => {
    const r = calculateDrumCapacity(
      { drumCode: 'X', flange: 1200, barrel: 600, innerWidth: 800, maxLoadKg: 2000 },
      { cableDiameterMm: 20, approxWeightKgKm: 1000 }
    );
    assert.equal(r.status, 'MISSING_CLEARANCE');
  });
});

function drum(over: Partial<DrumMasterForOptimization> = {}): DrumMasterForOptimization {
  return {
    id: 'd1',
    drumCode: 'EWD1200-NOCLR',
    flange: 1200,
    barrel: 600,
    innerWidth: 800,
    maxWeight: 2000,
    emptyDrumNetWeightKg: 140,
    status: 'ACTIVE',
    ...over,
  };
}

describe('optimizeDrumPlan — assumed default clearance (legacy DEFAULT_CLEARANCE = 50 mm)', () => {
  const cable = { cableDiameterMm: 20, approxWeightKgKm: 1000 };

  it('without the option, a drum with no clearance is not used (existing behaviour)', () => {
    const plan = optimizeDrumPlan({ drums: [drum()], cable, totalOrderLengthM: 800, cableTolerancePercent: 0 });
    assert.equal(plan.isValid, false);
    assert.equal(plan.outcome, 'NO_SUITABLE_WITH_INCOMPLETE_CANDIDATES');
  });

  it('with the option, a 50 mm clearance is assumed and the plan carries an explicit warning', () => {
    assert.equal(DEFAULT_ASSUMED_CLEARANCE_MM, 50);
    const plan = optimizeDrumPlan({
      drums: [drum()],
      cable,
      totalOrderLengthM: 800,
      cableTolerancePercent: 0,
      assumeDefaultClearanceMm: DEFAULT_ASSUMED_CLEARANCE_MM,
    });
    assert.equal(plan.isValid, true, plan.blockingReasons.join('; '));
    assert.equal(plan.lines[0].engineering?.clearanceUsedMm, 50);
    assert.ok(plan.warnings?.some((w) => /Assumed drum clearance of 50 mm for EWD1200-NOCLR/.test(w)));
  });

  it('a configured clearance is never overridden and produces no warning', () => {
    const plan = optimizeDrumPlan({
      drums: [drum({ clearanceMm: 15 })],
      cable,
      totalOrderLengthM: 800,
      cableTolerancePercent: 0,
      assumeDefaultClearanceMm: 50,
    });
    assert.equal(plan.isValid, true);
    assert.equal(plan.lines[0].engineering?.clearanceUsedMm, 15);
    assert.equal(plan.warnings, undefined);
  });

  it('the assumption does not apply to cables above Ø 50 mm (clearance = Ø there)', () => {
    const plan = optimizeDrumPlan({
      drums: [drum({ flange: 2200, barrel: 1200, innerWidth: 1300, maxWeight: 8000 })],
      cable: { cableDiameterMm: 55, approxWeightKgKm: 4000 },
      totalOrderLengthM: 500,
      cableTolerancePercent: 0,
      assumeDefaultClearanceMm: 50,
    });
    assert.equal(plan.isValid, true, plan.blockingReasons.join('; '));
    assert.equal(plan.lines[0].engineering?.clearanceUsedMm, 55);
    assert.equal(plan.warnings, undefined);
  });

  it('every allocated metre is accounted for and the longest drum still fits with the + tolerance', () => {
    const plan = optimizeDrumPlan({
      drums: [drum({ clearanceMm: 15 })],
      cable,
      totalOrderLengthM: 3100,
      cableTolerancePercent: 5,
    });
    assert.equal(plan.isValid, true, plan.blockingReasons.join('; '));
    assert.equal(plan.totalLengthM, 3100);
    for (const line of plan.lines) {
      assert.ok(line.maximumAllowedLengthM <= (line.maximumUsableLengthM ?? 0), `${line.cuttingLengthM} m must leave room for +5 %`);
    }
  });
});
