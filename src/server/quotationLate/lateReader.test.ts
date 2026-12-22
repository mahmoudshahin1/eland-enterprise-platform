import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEPARTMENT_DUE_WORKING_DAYS, NEAR_LIMIT_WORKING_DAYS } from '../../domain/quotationFlow';
import { LATE_MIN_WALL_MS, NEAR_MIN_WALL_MS, SMALLEST_DUE_WORKING_DAYS, WALL_PREFILTER_SLACK_MS, stayWallPrefilter, technicalOfficeOnly, type LiveCounter } from './lateReader';

const DAY = 24 * 60 * 60 * 1000;

describe('R13 6L review: the clock-time pre-filters never drop a late row', () => {
  it('both pre-filters are at or below what every department needs, so a limit that drops below 3 days cannot hide a late row', () => {
    for (const [department, due] of Object.entries(DEPARTMENT_DUE_WORKING_DAYS)) {
      assert.ok(LATE_MIN_WALL_MS <= due * DAY, `late pre-filter vs ${department}`);
      assert.ok(NEAR_MIN_WALL_MS <= Math.max(0, due - NEAR_LIMIT_WORKING_DAYS) * DAY, `near pre-filter vs ${department}`);
    }
    assert.equal(SMALLEST_DUE_WORKING_DAYS, Math.min(...Object.values(DEPARTMENT_DUE_WORKING_DAYS)));
  });

  it('the pre-filter lets a row with no send date through on its stage-entry date (a draft Sales asked Costing about)', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const where = stayWallPrefilter(now) as { OR: Array<Record<string, unknown>> };
    const cutoff = new Date(now.getTime() - LATE_MIN_WALL_MS + WALL_PREFILTER_SLACK_MS);
    assert.deepEqual(where.OR[0], { sentToTechnicalOfficeAt: { lte: cutoff } });
    assert.deepEqual(where.OR[1], { sentToTechnicalOfficeAt: null, stageEnteredAt: { lte: cutoff } });
  });
});

describe('R13 6L review: the Technical Office counts keep only its own stays', () => {
  const counter = (department: LiveCounter['department'], over: Partial<LiveCounter> = {}): LiveCounter => ({
    days: 4,
    workingMs: 4 * DAY,
    tone: 'LATE',
    late: true,
    department,
    closeToLimit: false,
    ...over,
  });
  it('a stay late at the Technical Office is kept; one late or near the limit at Procurement is not counted here', () => {
    const out = technicalOfficeOnly(
      new Map<string, LiveCounter>([
        ['to', counter('TECHNICAL_OFFICE')],
        ['proc', counter('PROCUREMENT')],
        ['procNear', counter('PROCUREMENT', { late: false, tone: 'ON_TIME', closeToLimit: true })],
        ['toNear', counter('TECHNICAL_OFFICE', { late: false, tone: 'ON_TIME', closeToLimit: true })],
      ])
    );
    assert.equal(out.get('to')?.late, true);
    assert.equal(out.get('proc')?.late, false);
    assert.equal(out.get('proc')?.tone, 'ON_TIME');
    assert.equal(out.get('procNear')?.closeToLimit, false);
    assert.equal(out.get('toNear')?.closeToLimit, true);
    assert.equal(out.get('proc')?.days, 4, 'the days are still known');
  });
});
