/** R13-15: how time reads on the new dashboards, and the three states with the lists they open. Pure rules. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatElapsed, workingDaysOfLimit } from './elapsedFormat';
import { lateState, workingMsBetween } from './quotationFlow';
import {
  dashboardStateOf,
  dayColumnOf,
  engineersToday,
  inOfficeList,
  officeListKeyOf,
  officeMovesPerDay,
  officeStateOf,
  stateOf,
  statePeriodOf,
  type OfficeMove,
  type OfficeWorkFacts,
} from './dashboardStates';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

describe('formatElapsed: minutes, then hours, then days and hours', () => {
  const cases: Array<[number, string]> = [
    [59 * MIN + 59_000, '59 min'],
    [H, '1 h'],
    [23 * H + 59 * MIN, '23 h'],
    [24 * H, '1 d 0 h'],
    [30 * H, '1 d 6 h'],
    [99 * H, '4 d 3 h'],
    [0, '0 min'],
    [-5 * H, '0 min'],
    [Number.NaN, '0 min'],
  ];
  for (const [ms, text] of cases) it(`${ms} ms reads "${text}"`, () => assert.equal(formatElapsed(ms), text));

  it('across a weekend the age passes 4 days while the working days are still under 3', () => {
    // Thursday 14:00 to the next Tuesday 10:30, Cairo (winter, +02:00).
    const from = new Date('2026-12-17T14:00:00+02:00');
    const to = new Date('2026-12-22T10:30:00+02:00');
    assert.equal(formatElapsed(to.getTime() - from.getTime()), '4 d 20 h');
    const days = workingMsBetween(from, to) / D;
    assert.ok(days < 3, `${days} working days`);
    assert.equal(workingDaysOfLimit(days, 3), `${Math.floor(days * 10) / 10} of 3 working days`);
  });

  it('working days are rounded down, so 2.99 never reads as the limit', () => {
    assert.equal(workingDaysOfLimit(2.99, 3), '2.9 of 3 working days');
    assert.equal(workingDaysOfLimit(3.01, 3), '3 of 3 working days');
  });
});

const facts = (over: Partial<OfficeWorkFacts> = {}): OfficeWorkFacts => ({ toStatus: 'IN_PROGRESS', holderUserId: 'e1', priority: 'NORMAL', late: false, closeToLimit: false, workingMs: D / 2, holdWorkingMs: null, ...over });

describe('Finished, Pending, Late', () => {
  it('2.99, 3.0 and 3.01 working days with the office: Pending, Pending, Late, by the Late rule itself', () => {
    // Sunday 09:00; the stay is inside one working week, so working time is clock time.
    const sent = new Date('2026-12-20T09:00:00+02:00');
    const at = (days: number) => {
      const now = new Date(sent.getTime() + days * D);
      const s = lateState({ createdAt: sent, events: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: sent }], now, issued: false });
      return officeStateOf(facts({ toStatus: 'IN_BOX', holderUserId: null, late: s.late, workingMs: s.workingMs }));
    };
    assert.deepEqual([2.99, 3, 3.01].map(at), ['pending', 'pending', 'late'], 'and the box with nobody on it counts');
  });

  it('on hold is always Pending; issued is always Finished', () => {
    assert.equal(stateOf({ finished: false, onHold: true, late: true }), 'pending');
    assert.equal(stateOf({ finished: true, onHold: false, late: true }), 'finished');
    assert.equal(officeStateOf(facts({ toStatus: 'ON_HOLD', late: true })), 'pending');
  });

  const work = [
    facts(),
    facts({ late: true, workingMs: 4 * D }),
    facts({ toStatus: 'IN_BOX', holderUserId: null }),
    facts({ toStatus: 'IN_BOX', holderUserId: null, late: true, workingMs: 5 * D }),
    facts({ toStatus: 'ON_HOLD', late: true, workingMs: 3.5 * D, holdWorkingMs: 3.2 * D }),
    facts({ holderUserId: 'e2', closeToLimit: true, workingMs: 2.5 * D, priority: 'URGENT' }),
  ];
  const count = (key: Parameters<typeof inOfficeList>[1], engineer: string | null = null) => work.filter((w) => inOfficeList(w, key, engineer)).length;

  it('Pending and Late together are the open work, for the office and for an engineer', () => {
    assert.equal(count('pending') + count('late'), work.length);
    assert.deepEqual([count('pending'), count('late')], [4, 2]);
    assert.equal(count('pending', 'e1') + count('late', 'e1'), work.length);
    assert.equal(count('late', 'e1'), 1, "an engineer's Late is their own");
  });

  it('the five days add up to the open work, and exactly three working days is still Day 3', () => {
    assert.equal(['day1', 'day2', 'day3', 'late', 'on_hold'].reduce((n, k) => n + work.filter((w) => dayColumnOf(w) === k).length, 0), work.length);
    assert.equal(dayColumnOf(facts({ workingMs: 0 })), 'day1');
    assert.equal(dayColumnOf(facts({ workingMs: D })), 'day2');
    assert.equal(dayColumnOf(facts({ workingMs: 3 * D })), 'day3');
  });

  it('Needs you now: the box, close to the limit, on hold over 3 days, urgent', () => {
    assert.deepEqual([count('in_box'), count('close_to_limit'), count('on_hold_long'), count('urgent')], [2, 1, 1, 1]);
    assert.equal(inOfficeList(facts({ toStatus: 'ON_HOLD', holdWorkingMs: 3 * D }), 'on_hold_long'), false, 'exactly 3 days is not over 3');
  });

  it('a list name or a period from an address is one of the known ones, or nothing', () => {
    assert.equal(officeListKeyOf('late'), 'late');
    assert.equal(officeListKeyOf('toString'), null);
    assert.equal(officeListKeyOf(['late']), null);
    assert.equal(dashboardStateOf('LATE'), null);
    assert.equal(statePeriodOf('year'), 'week');
  });
});

const move = (inquiryId: string, action: string, at: string, over: Partial<OfficeMove> = {}): OfficeMove => ({ inquiryId, action, fromStage: 'TECHNICAL_OFFICE', toStage: 'TECHNICAL_OFFICE', actorUserId: null, targetUserId: null, createdAt: new Date(at), ...over });
const sendIn = (id: string, at: string) => move(id, 'send_to_technical_office', at, { fromStage: 'SALES' });

describe("the engineers' day and what came in and went out", () => {
  it('came today, finished of those, finished but came earlier, assigned; the rows add up to the office', () => {
    const day = '2026-12-20T';
    const { byEngineer, office } = engineersToday(
      [
        sendIn('a', `${day}09:00:00Z`),
        move('a', 'assign', `${day}09:10:00Z`, { actorUserId: 'm', targetUserId: 'e1' }),
        move('a', 'release', `${day}10:00:00Z`, { actorUserId: 'e1', toStage: 'COSTING' }),
        sendIn('b', `${day}09:00:00Z`),
        move('b', 'take', `${day}09:30:00Z`, { actorUserId: 'e1' }),
        sendIn('c', `${day}11:00:00Z`),
        move('d', 'reject', `${day}08:00:00Z`, { actorUserId: 'e2', toStage: 'CLOSED' }),
        // Finished, then sent again the same day: it came again and is open.
        move('e', 'return_to_sales', `${day}08:00:00Z`, { actorUserId: 'e2', toStage: 'SALES' }),
        sendIn('e', `${day}12:00:00Z`),
      ],
      (id) => ({ b: 'e1', e: 'e2' })[id] ?? null
    );
    assert.deepEqual(byEngineer.get('e1'), { assigned: 2, came: 2, finishedOfCame: 1, finishedEarlier: 0 });
    assert.deepEqual(byEngineer.get('e2'), { assigned: 0, came: 1, finishedOfCame: 0, finishedEarlier: 1 });
    assert.deepEqual(byEngineer.get(''), { assigned: 0, came: 1, finishedOfCame: 0, finishedEarlier: 0 });
    assert.deepEqual(office, { assigned: 2, came: 4, finishedOfCame: 1, finishedEarlier: 1 });
  });

  it('per day: steps inside the office are neither; a move on a day off gets its own day; the ways out add up', () => {
    const r = officeMovesPerDay(
      [
        sendIn('a', '2026-12-20T09:00:00Z'),
        move('a', 'take', '2026-12-20T09:30:00Z'),
        move('a', 'send_to_procurement', '2026-12-20T10:00:00Z', { toStage: 'PROCUREMENT' }),
        move('a', 'procurement_reply', '2026-12-21T10:00:00Z', { fromStage: 'PROCUREMENT' }),
        move('a', 'release', '2026-12-21T11:00:00Z', { toStage: 'COSTING' }),
        move('b', 'reject', '2026-12-25T11:00:00Z', { toStage: 'CLOSED' }),
      ],
      ['2026-12-20', '2026-12-21'],
      (at) => at.toISOString().slice(0, 10)
    );
    assert.deepEqual(r.days, [
      { day: '2026-12-20', cameIn: 1, wentOut: 1 },
      { day: '2026-12-21', cameIn: 1, wentOut: 1 },
      { day: '2026-12-25', cameIn: 0, wentOut: 1 },
    ]);
    assert.equal(Object.values(r.out).reduce((n, v) => n + v, 0), r.wentOut);
    assert.deepEqual([r.cameIn, r.wentOut, r.out.procurement, r.out.costing, r.out.rejected], [2, 3, 1, 1, 1]);
  });
});
