import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DAY_MS,
  HOUR_MS,
  cairoMonthStartYmd,
  cairoWeekStartYmd,
  finishedRounds,
  holdMsBetween,
  lastWorkingDays,
  loadBalance,
  summarizeRounds,
  todayForecast,
  type MetricEvent,
} from './technicalOfficeMetrics';
import { compareAssignRows, salesListArgsForView, salesTimer, vipAssignRows, vipRowMatchesFilter, vipRowMatchesView, type VipRequestRef } from './technicalOfficeAssign';
import { isOpenForSales, salesWhereNow } from './salesDashboard';

const ev = (action: string, iso: string, extra: Partial<MetricEvent> = {}): MetricEvent => {
  const to: Record<string, [string, string]> = {
    send_to_technical_office: ['TECHNICAL_OFFICE', 'IN_BOX'],
    take: ['TECHNICAL_OFFICE', 'IN_PROGRESS'],
    assign: ['TECHNICAL_OFFICE', 'IN_PROGRESS'],
    hold: ['TECHNICAL_OFFICE', 'ON_HOLD'],
    resume: ['TECHNICAL_OFFICE', 'IN_PROGRESS'],
    release: ['COSTING', 'RELEASED'],
    return_to_sales: ['SALES', 'RETURNED_TO_SALES'],
    reject: ['CLOSED', 'REJECTED'],
  };
  const [toStage, toStatus] = to[action];
  return { action, toStage, toStatus, createdAt: new Date(iso), inquiryId: 'Q1', versionNo: 1, actorUserId: 'e1', targetUserId: null, ...extra };
};

describe('Technical Office metrics (item 32): Sunday to Thursday, Cairo time', () => {
  it('week starts on Sunday and month on the 1st, in Cairo time', () => {
    assert.equal(cairoWeekStartYmd(new Date('2026-12-17T12:00:00Z')), '2026-12-13');
    // Saturday 23:30 UTC is already Sunday in Cairo: a new week.
    assert.equal(cairoWeekStartYmd(new Date('2026-12-19T23:30:00Z')), '2026-12-20');
    assert.equal(cairoMonthStartYmd(new Date('2026-11-30T23:00:00Z')), '2026-12-01');
  });

  it('the trend days skip Friday and Saturday', () => {
    assert.deepEqual(lastWorkingDays(new Date('2026-12-19T10:00:00Z'), 3), ['2026-12-15', '2026-12-16', '2026-12-17']);
    assert.equal(lastWorkingDays(new Date('2026-12-17T10:00:00Z'), 20).length, 20);
  });

  it('a round over a weekend counts only working days and leaves hold out', () => {
    // Thursday 10:00 Cairo to Sunday 10:00 Cairo: 14 working hours on Thursday, 10 on Sunday.
    const [r] = finishedRounds([ev('send_to_technical_office', '2026-12-10T08:00:00Z'), ev('take', '2026-12-10T09:00:00Z'), ev('release', '2026-12-13T08:00:00Z')]);
    assert.equal(r.workingMs, 1 * DAY_MS);
    assert.equal(r.msToTake, 1 * HOUR_MS);
    assert.equal(r.late, false);
    assert.equal(r.firstRound, true);
    const [held] = finishedRounds([
      ev('send_to_technical_office', '2026-12-13T08:00:00Z'),
      ev('take', '2026-12-13T08:00:00Z'),
      ev('hold', '2026-12-13T20:00:00Z'),
      ev('resume', '2026-12-14T08:00:00Z'),
      ev('return_to_sales', '2026-12-14T20:00:00Z'),
    ]);
    assert.equal(held.workingMs, 1 * DAY_MS, '12 h before the hold + 12 h after it');
    assert.equal(held.finish, 'return_to_sales');
  });

  it('a release that comes back is not right first time; the second round is not a first round', () => {
    const rounds = finishedRounds([
      ev('send_to_technical_office', '2026-12-01T08:00:00Z'),
      ev('take', '2026-12-01T08:00:00Z'),
      ev('release', '2026-12-02T08:00:00Z'),
      ev('send_to_technical_office', '2026-12-03T08:00:00Z'),
      ev('assign', '2026-12-03T10:00:00Z'),
      ev('release', '2026-12-03T14:00:00Z'),
    ]);
    assert.deepEqual(
      rounds.map((r) => [r.firstRound, r.cameBack]),
      [
        [true, true],
        [false, false],
      ]
    );
    const s = summarizeRounds(rounds, () => 2);
    assert.equal(s.rightFirstTimePct, 0);
    assert.equal(s.cameBack, 1);
    assert.equal(s.avgHoursToTake, 1, '0 h and 2 h');
    assert.equal(s.avgWorkingHoursPerCable, 7.5, '(24 + 6) h over 4 cables');
    assert.equal(s.onTimePct, 100);
  });

  it('a round over 3 working days is late', () => {
    const [r] = finishedRounds([ev('send_to_technical_office', '2026-12-13T08:00:00Z'), ev('reject', '2026-12-16T20:00:00Z')]);
    assert.equal(r.late, true);
    assert.equal(r.msToTake, null);
    assert.equal(summarizeRounds([r], () => 1).latePct, 100);
  });

  it('hold hours are clipped to the window and to the people asked for', () => {
    const steps = [ev('hold', '2026-12-10T20:00:00Z'), ev('resume', '2026-12-13T08:00:00Z'), ev('hold', '2026-12-14T08:00:00Z', { actorUserId: 'e2' })];
    const from = new Date('2026-12-12T22:00:00Z'); // Sunday 00:00 Cairo
    const to = new Date('2026-12-14T10:00:00Z');
    assert.equal(holdMsBetween(steps, from, to, new Set(['e1'])), 10 * HOUR_MS);
    assert.equal(holdMsBetween(steps, from, to, null), 12 * HOUR_MS);
  });

  it('load balance: overloaded, room and the next engineer to assign', () => {
    const b = loadBalance([
      { id: 'a', name: 'Amal', open: 9, late: 2 },
      { id: 'b', name: 'Bassem', open: 3, late: 1 },
      { id: 'c', name: 'Carim', open: 1, late: 0 },
      { id: 'd', name: 'Dina', open: 3, late: 0 },
    ]);
    assert.equal(b.averageOpen, 4);
    assert.deepEqual(
      b.rows.map((r) => r.state),
      ['overloaded', 'balanced', 'room', 'balanced']
    );
    assert.equal(b.next?.id, 'c');
    assert.equal(loadBalance([]).next, null);
  });

  it("today's forecast follows the pace since 08:00 Cairo and is empty on a weekend", () => {
    // Thursday 13:00 Cairo: 5 hours in, 10 finished = 2 an hour, 4 hours left = 8 more.
    const f = todayForecast({ now: new Date('2026-12-17T11:00:00Z'), receivedToday: 12, finishedOfReceivedToday: 3, finishedToday: 10 });
    assert.equal(f.workingDay, true);
    assert.equal(f.hoursElapsed, 5);
    assert.equal(f.pacePerHour, 2);
    assert.equal(f.projectedFinishedToday, 18);
    assert.equal(f.projectedOfReceivedToday, 11);
    assert.equal(f.projectedLeftOpen, 1);
    const early = todayForecast({ now: new Date('2026-12-17T06:30:00Z'), receivedToday: 4, finishedOfReceivedToday: 0, finishedToday: 0 });
    assert.equal(early.pacePerHour, null, 'before 09:00 the pace is not known');
    assert.equal(early.projectedLeftOpen, 4);
    const friday = todayForecast({ now: new Date('2026-12-18T10:00:00Z'), receivedToday: 0, finishedOfReceivedToday: 0, finishedToday: 0 });
    assert.equal(friday.workingDay, false);
    assert.equal(friday.hoursLeft, 0);
  });
});

describe('Assign screen rules (items 1, 19, 34)', () => {
  const now = new Date('2026-12-17T12:00:00Z');
  const vip = (over: Partial<VipRequestRef>): VipRequestRef => ({
    id: 'r1',
    requestNumber: 'TCR-1',
    state: 'SUBMITTED_TO_TO',
    inquiryId: 'I1',
    inquiryNumber: 'INQ-1',
    versionNo: 1,
    customerName: 'VIP Co',
    projectName: null,
    marketRegion: 'LOCAL',
    priority: 'NORMAL',
    description: 'NYY 3x10',
    sentByName: 'Buyer',
    createdAt: new Date('2026-12-17T08:00:00Z'),
    updatedAt: new Date('2026-12-17T08:00:00Z'),
    assignedToUserId: null,
    assignedToName: null,
    ...over,
  });

  it('VIP requests of one inquiry make one row; status and timer come from the open ones', () => {
    const rows = vipAssignRows(
      [
        vip({}),
        vip({ id: 'r2', requestNumber: 'TCR-2', state: 'TO_IN_REVIEW', assignedToUserId: 'e1', assignedToName: 'Eng One' }),
        vip({ id: 'r3', requestNumber: 'TCR-3', inquiryId: null, inquiryNumber: null, state: 'COSTING_IN_PROGRESS' }),
      ],
      now
    );
    assert.equal(rows.length, 2);
    const grouped = rows.find((r) => r.key === 'V:I1')!;
    assert.equal(grouped.cableCount, 2);
    assert.equal(grouped.status, 'unassigned');
    assert.equal(grouped.assigneeName, 'Eng One');
    assert.match(grouped.timer.label, /h left of 24 h/);
    assert.ok(vipRowMatchesView(grouped, 'unassigned') && vipRowMatchesView(grouped, 'open'));
    const alone = rows.find((r) => r.key === 'V:r3')!;
    assert.equal(alone.status, 'done');
    assert.ok(vipRowMatchesView(alone, 'done_today') && !vipRowMatchesView(alone, 'open'));
    assert.ok(!vipRowMatchesView(grouped, 'on_hold'), 'VIP requests are never on hold');
  });

  it('a VIP request past 24 hours is late', () => {
    const [row] = vipAssignRows([vip({ updatedAt: new Date('2026-12-15T08:00:00Z'), createdAt: new Date('2026-12-15T08:00:00Z') })], now);
    assert.equal(row.timer.tone, 'LATE');
    assert.ok(vipRowMatchesView(row, 'late'));
  });

  it('Sales-only filters keep VIP rows out; search reads the cables and numbers', () => {
    const [row] = vipAssignRows([vip({})], now);
    assert.equal(vipRowMatchesFilter(row, { salesOnly: true }), false);
    assert.equal(vipRowMatchesFilter(row, { search: 'tcr-1' }), true);
    assert.equal(vipRowMatchesFilter(row, { search: 'nyy 3x10' }), true);
    assert.equal(vipRowMatchesFilter(row, { search: 'nothing' }), false);
  });

  it('urgent first, then the oldest; done today newest first', () => {
    const [a] = vipAssignRows([vip({ id: 'a', inquiryId: 'A', createdAt: new Date('2026-12-16T08:00:00Z') })], now);
    const [b] = vipAssignRows([vip({ id: 'b', inquiryId: 'B', priority: 'URGENT' })], now);
    const [c] = vipAssignRows([vip({ id: 'c', inquiryId: 'C', createdAt: new Date('2026-12-15T08:00:00Z') })], now);
    assert.deepEqual([a, b, c].sort(compareAssignRows('open')).map((r) => r.key), ['V:B', 'V:C', 'V:A']);
  });

  it('each card maps to the Technical Office list filter, and the Sales timer warns a day before the limit', () => {
    assert.deepEqual(salesListArgsForView('unassigned'), { scope: 'box' });
    assert.deepEqual(salesListArgsForView('late'), { scope: 'all', lateOnly: true });
    assert.deepEqual(salesListArgsForView('near_limit'), { scope: 'all', nearOnly: true });
    assert.equal(salesTimer({ technicalOfficeWorkingDays: 2.2, technicalOfficeTone: 'ON_TIME' }).tone, 'NEAR');
    assert.equal(salesTimer({ technicalOfficeWorkingDays: 1.2, technicalOfficeTone: 'ON_TIME' }).tone, 'ON_TIME');
    assert.equal(salesTimer({ technicalOfficeWorkingDays: 3.4, technicalOfficeTone: 'LATE' }).tone, 'LATE');
  });
});

describe('Sales dashboard rule (item 18)', () => {
  it('where a quotation is now, in Sales words', () => {
    assert.equal(salesWhereNow(null), 'DRAFT');
    assert.equal(salesWhereNow({ stage: 'SALES', toStatus: 'NOT_SENT' }), 'DRAFT');
    assert.equal(salesWhereNow({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' }), 'TECHNICAL_OFFICE');
    assert.equal(salesWhereNow({ stage: 'COSTING_QUESTION', toStatus: 'RELEASED' }), 'COSTING');
    assert.equal(salesWhereNow({ stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }), 'RETURNED');
    assert.equal(salesWhereNow({ stage: 'SALES', toStatus: 'RELEASED' }), 'PRICED');
    assert.equal(salesWhereNow({ stage: 'CLOSED', toStatus: 'REJECTED' }), 'REJECTED');
    assert.equal(isOpenForSales('PRICED'), false);
    assert.equal(isOpenForSales('RETURNED'), true);
  });
});
