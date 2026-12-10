import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoDrumScheduleFromPlan,
  drumCountLabel,
  parseAutoOptimizeTotalLength,
} from './inquiryAutoDrumSchedule';
import {
  DEFAULT_ASSUMED_CLEARANCE_MM,
  optimizeDrumPlan,
  type DrumMasterForOptimization,
} from './drumOptimizationService';

const drum = (over: Partial<DrumMasterForOptimization> = {}): DrumMasterForOptimization => ({
  id: 'd1',
  drumCode: 'EWD1200-T',
  flange: 1200,
  barrel: 600,
  innerWidth: 800,
  clearanceMm: 15,
  maxWeight: 800,
  emptyDrumNetWeightKg: 140,
  status: 'ACTIVE',
  ...over,
});
const cable = { cableDiameterMm: 20, approxWeightKgKm: 1000 };

describe('inquiryAutoDrumSchedule', () => {
  it('parses the typed total length and rejects empty / zero / negative / junk', () => {
    assert.equal(parseAutoOptimizeTotalLength('2,000'), 2000);
    assert.equal(parseAutoOptimizeTotalLength(1500), 1500);
    assert.equal(parseAutoOptimizeTotalLength(''), null);
    assert.equal(parseAutoOptimizeTotalLength('0'), null);
    assert.equal(parseAutoOptimizeTotalLength('-5'), null);
    assert.equal(parseAutoOptimizeTotalLength('abc'), null);
    assert.equal(parseAutoOptimizeTotalLength(null), null);
  });

  it('turns a valid single-drum plan into one confirmed-ready schedule row', () => {
    const plan = optimizeDrumPlan({ drums: [drum({ maxWeight: 2000 })], cable, totalOrderLengthM: 1000, cableTolerancePercent: 0 });
    const result = autoDrumScheduleFromPlan(plan, 1000);
    assert.equal(result.ok, true);
    assert.deepEqual(result.rows, [
      { drumCode: 'EWD1200-T', noOfDrums: 1, cuttingLengthM: 1000, drumTolerancePercent: 0, drumTolerancePositivePercent: 0, drumToleranceNegativePercent: 0 },
    ]);
    assert.equal(result.summary.drumCount, 1);
    assert.equal(drumCountLabel(result.summary.drumCount), '1 Drum');
  });

  it('a multi-drum split allocates every requested metre (2000 m on an 800 m drum)', () => {
    const plan = optimizeDrumPlan({ drums: [drum()], cable, totalOrderLengthM: 2000, cableTolerancePercent: 0 });
    const result = autoDrumScheduleFromPlan(plan, 2000);
    assert.equal(result.ok, true);
    assert.equal(result.summary.totalLengthM, 2000);
    assert.equal(result.summary.drumCount, 3);
    assert.equal(drumCountLabel(3), '3 Drums');
    assert.match(result.summary.expression, /2 × 800 m \(EWD1200-T\) \+ 1 × 400 m \(EWD1200-T\)/);
  });

  it('refuses when no drum is suitable and surfaces the engine reason instead of inventing a plan', () => {
    const plan = optimizeDrumPlan({ drums: [], cable, totalOrderLengthM: 1000, cableTolerancePercent: 0 });
    const result = autoDrumScheduleFromPlan(plan, 1000);
    assert.equal(result.ok, false);
    assert.match(result.reason, /No suitable drums/i);
  });

  it('refuses a plan whose allocation does not equal the requested total', () => {
    const plan = optimizeDrumPlan({ drums: [drum()], cable, totalOrderLengthM: 2000, cableTolerancePercent: 0 });
    const result = autoDrumScheduleFromPlan(plan, 2500);
    assert.equal(result.ok, false);
    assert.match(result.reason, /2000 m, not the requested 2500 m/);
  });

  it('carries the assumed-clearance warning through to the caller', () => {
    const plan = optimizeDrumPlan({
      drums: [drum({ clearanceMm: null, maxWeight: 2000 })],
      cable,
      totalOrderLengthM: 800,
      cableTolerancePercent: 0,
      assumeDefaultClearanceMm: DEFAULT_ASSUMED_CLEARANCE_MM,
    });
    const result = autoDrumScheduleFromPlan(plan, 800);
    assert.equal(result.ok, true);
    assert.ok(result.warnings.some((w) => /Assumed drum clearance of 50 mm/.test(w)));
  });

  it('a Ø ≤ 50 mm cable on a drum without clearance is not auto-planned unless the fallback is requested', () => {
    const plan = optimizeDrumPlan({ drums: [drum({ clearanceMm: null })], cable, totalOrderLengthM: 800, cableTolerancePercent: 0 });
    const result = autoDrumScheduleFromPlan(plan, 800);
    assert.equal(result.ok, false);
  });
});
