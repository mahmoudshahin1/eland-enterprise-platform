import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { elapsedMs, eventsFromRows, formatDurationHm, summarizeTickets } from './technicalOfficeKpi';

const cal = { timeZone: 'Africa/Cairo', workDays: [0, 1, 2, 3, 4], startHour: 8, endHour: 16 };

describe('technicalOfficeKpi', () => {
  it('business hours skip the night and the weekend', () => {
    // Thu 2026-11-26 15:00 Cairo -> Sun 2026-11-29 09:00 Cairo = 1h (Thu) + 1h (Sun)
    assert.equal(elapsedMs(new Date('2026-11-26T13:00:00Z'), new Date('2026-11-29T07:00:00Z'), 'business', cal), 2 * 3600_000);
  });
  it('calendar hours are wall-clock', () => {
    assert.equal(elapsedMs(new Date('2026-11-26T13:00:00Z'), new Date('2026-11-29T07:00:00Z'), 'calendar', cal), 66 * 3600_000);
  });
  it('a full working day is 8 business hours', () => {
    assert.equal(elapsedMs(new Date('2026-11-29T00:00:00Z'), new Date('2026-11-29T23:00:00Z'), 'business', cal), 8 * 3600_000);
  });
  it('engineer vs manager time and close', () => {
    const ev = [
      { requestId: 'r1', at: new Date('2026-11-29T06:00:00Z'), toState: 'SUBMITTED_TO_TO', holderUserId: null, action: 'submit' },
      { requestId: 'r1', at: new Date('2026-11-29T07:00:00Z'), toState: 'TO_IN_REVIEW', holderUserId: 'e1', action: 'take' },
      { requestId: 'r1', at: new Date('2026-11-29T09:00:00Z'), toState: 'CABLE_CREATED', holderUserId: 'e1', action: 'mark_cable_created' },
      { requestId: 'r1', at: new Date('2026-11-29T10:00:00Z'), toState: 'COSTING_IN_PROGRESS', holderUserId: null, action: 'approve' },
    ];
    const s = summarizeTickets(ev, new Date('2026-11-30T00:00:00Z'), 'calendar', cal);
    assert.deepEqual(s.perTicket[0], { requestId: 'r1', openToCloseMs: 4 * 3600_000, engineerMs: 2 * 3600_000, managerMs: 3600_000 });
    assert.deepEqual(s.closedPerDay, [{ day: '2026-11-29', count: 1 }]);
    assert.deepEqual(s.perUser, [{ userId: 'e1', engineerMs: 2 * 3600_000, tickets: 1 }]);
  });
  it('open ticket has null openToCloseMs', () => {
    const ev = [{ requestId: 'r2', at: new Date('2026-11-29T06:00:00Z'), toState: 'SUBMITTED_TO_TO', holderUserId: null, action: 'submit' }];
    assert.equal(summarizeTickets(ev, new Date('2026-11-29T08:00:00Z'), 'calendar', cal).perTicket[0].openToCloseMs, null);
  });
  it('eventsFromRows prefers metadata and falls back to notes for old rows', () => {
    const rows = [
      { requestId: 'r', createdAt: new Date('2026-11-29T06:00:00Z'), fromCanonicalStatus: null, notes: 'Submitted to the Technical Office from inquiry X line 1' },
      { requestId: 'r', createdAt: new Date('2026-11-29T07:00:00Z'), notes: 'take', changedByUserId: 'e1' },
      { requestId: 'r', createdAt: new Date('2026-11-29T08:00:00Z'), notes: 'Created customer-only cable M1 with 3 BOM line(s)' },
      { requestId: 'r', createdAt: new Date('2026-11-29T09:00:00Z'), notes: 'x', metadata: { action: 'approve', toState: 'COSTING_IN_PROGRESS', holderUserId: null } },
    ];
    assert.deepEqual(eventsFromRows(rows).map((e) => e.toState), ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'COSTING_IN_PROGRESS']);
    assert.equal(eventsFromRows(rows)[1].holderUserId, 'e1');
  });
  it('formats h:mm', () => {
    assert.equal(formatDurationHm(90 * 60_000), '1:30');
  });
});
