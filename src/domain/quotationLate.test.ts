import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEPARTMENT_DUE_WORKING_DAYS, computeFlowCounters, lateState, type FlowEventLike } from './quotationFlow';

/**
 * Step 6L: one Late rule for every department. 13 Dec 2026 is a Sunday; Cairo is UTC+2 in December, so
 * T06:00Z is 08:00 in Cairo. The week is Sunday to Thursday.
 */
const at = (iso: string) => new Date(iso);
const ev = (id: string, action: string, toStage: string, toStatus: string, createdAt: string): FlowEventLike => ({ id, action, toStage, toStatus, createdAt });
const sendToTo = (iso: string) => ev('e-send', 'send_to_technical_office', 'TECHNICAL_OFFICE', 'IN_BOX', iso);
const state = (events: FlowEventLike[], now: string, over: { issued?: boolean; createdAt?: string } = {}) =>
  lateState({ createdAt: over.createdAt ?? '2026-12-13T06:00:00Z', events, now: at(now), issued: over.issued ?? false });

describe('lateState: the limit', () => {
  it('3 working days in each department, the Technical Office value unchanged', () => {
    assert.deepEqual(DEPARTMENT_DUE_WORKING_DAYS, { TECHNICAL_OFFICE: 3, PROCUREMENT: 3, COSTING: 3, SALES: 3 });
  });

  it('2.99 working days is not late, exactly 3.0 is not late, 3.01 is late (unrounded milliseconds)', () => {
    const events = [sendToTo('2026-12-13T06:00:00Z')];
    // Sunday 06:00Z to Wednesday 06:00Z is exactly 3 working days.
    assert.equal(state(events, '2026-12-16T05:59:00Z').late, false, '2.999 days, which the screens round to 3.00');
    assert.equal(state(events, '2026-12-16T06:00:00Z').late, false, 'exactly 3.0');
    assert.equal(state(events, '2026-12-16T06:00:01Z').late, true, 'a second more');
    const late = state(events, '2026-12-16T06:15:00Z');
    assert.equal(late.late, true);
    assert.equal(late.department, 'TECHNICAL_OFFICE');
    assert.equal(late.dueWorkingDays, 3);
  });

  it('Thursday 14:00 to Sunday 14:00 is one working day: Friday and Saturday do not count', () => {
    const events = [sendToTo('2026-12-17T12:00:00Z')];
    const s = state(events, '2026-12-20T12:00:00Z', { createdAt: '2026-12-17T10:00:00Z' });
    assert.equal(s.workingMs, 24 * 60 * 60 * 1000);
    assert.equal(s.late, false);
  });

  it('a quotation sent on Thursday is not late on Sunday morning however long the weekend is', () => {
    const events = [sendToTo('2026-12-17T08:00:00Z')];
    assert.equal(state(events, '2026-12-20T06:00:00Z', { createdAt: '2026-12-17T07:00:00Z' }).late, false);
  });
});

describe('lateState: what counts', () => {
  it('waiting in the box with nobody on it counts', () => {
    const events = [sendToTo('2026-12-13T06:00:00Z')];
    const s = state(events, '2026-12-17T06:00:00Z');
    assert.equal(s.late, true, 'in the box for 4 working days');
    assert.equal(s.department, 'TECHNICAL_OFFICE');
  });

  it('hold time is left out', () => {
    const events = [
      sendToTo('2026-12-13T06:00:00Z'),
      ev('e-take', 'take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', '2026-12-13T06:00:00Z'),
      ev('e-hold', 'hold', 'TECHNICAL_OFFICE', 'ON_HOLD', '2026-12-14T06:00:00Z'),
      ev('e-resume', 'resume', 'TECHNICAL_OFFICE', 'IN_PROGRESS', '2026-12-16T06:00:00Z'),
    ];
    // Sunday to Monday (1 day) + Wednesday 06:00Z to 18:00Z (0.5 day); Monday to Wednesday on hold. One stay, not three.
    const s = state(events, '2026-12-16T18:00:00Z');
    assert.equal(s.workingMs, 1.5 * 24 * 60 * 60 * 1000);
    assert.equal(s.late, false);
    assert.equal(s.stayKey, 'TECHNICAL_OFFICE:e-send', 'hold and resume stay in the same stay');
  });

  it('a draft that was never sent is never late', () => {
    const s = state([], '2026-12-31T06:00:00Z');
    assert.equal(s.late, false);
    assert.equal(s.closeToLimit, false);
    assert.equal(s.department, 'SALES');
  });

  it('an issued quotation is never late', () => {
    const events = [sendToTo('2026-12-13T06:00:00Z'), ev('e-rel', 'release', 'COSTING', 'RELEASED', '2026-12-14T06:00:00Z'), ev('e-done', 'costing_complete', 'SALES', 'RELEASED', '2026-12-15T06:00:00Z')];
    assert.equal(state(events, '2026-12-30T06:00:00Z').late, true, 'back with Sales for a long time, not issued');
    assert.equal(state(events, '2026-12-30T06:00:00Z', { issued: true }).late, false, 'issued');
  });

  it('a rejected (closed) quotation is never late', () => {
    const events = [sendToTo('2026-12-13T06:00:00Z'), ev('e-rej', 'reject', 'CLOSED', 'REJECTED', '2026-12-20T06:00:00Z')];
    const s = state(events, '2026-12-30T06:00:00Z');
    assert.equal(s.late, false);
    assert.equal(s.department, null);
    assert.equal(s.stayKey, null);
  });
});

describe('lateState: every department has its own stay and limit', () => {
  it('Procurement: late after 3 working days there, with its own stay key', () => {
    const events = [
      sendToTo('2026-12-13T06:00:00Z'),
      ev('e-proc', 'send_to_procurement', 'PROCUREMENT', 'AT_PROCUREMENT', '2026-12-13T12:00:00Z'),
    ];
    const s = state(events, '2026-12-16T13:00:00Z');
    assert.equal(s.department, 'PROCUREMENT');
    assert.equal(s.late, true);
    assert.equal(s.stayKey, 'PROCUREMENT:e-proc');
    assert.equal(state(events, '2026-12-16T11:00:00Z').late, false);
  });

  it('Costing: stage COSTING and the question from Sales (COSTING_QUESTION) are one department', () => {
    const question = [ev('e-q', 'send_to_costing', 'COSTING_QUESTION', 'NOT_SENT', '2026-12-13T06:00:00Z')];
    const q = state(question, '2026-12-17T06:00:00Z');
    assert.equal(q.department, 'COSTING');
    assert.equal(q.late, true);
    const released = [sendToTo('2026-12-13T06:00:00Z'), ev('e-rel', 'release', 'COSTING', 'RELEASED', '2026-12-14T06:00:00Z')];
    const c = state(released, '2026-12-17T07:00:00Z');
    assert.equal(c.department, 'COSTING');
    assert.equal(c.late, true);
    assert.equal(c.stayKey, 'COSTING:e-rel');
  });

  it('Sales: late after 3 working days with the quotation back from the Technical Office, or priced and waiting to be issued', () => {
    const returned = [sendToTo('2026-12-13T06:00:00Z'), ev('e-ret', 'return_to_sales', 'SALES', 'RETURNED_TO_SALES', '2026-12-14T06:00:00Z')];
    const r = state(returned, '2026-12-17T07:00:00Z');
    assert.equal(r.department, 'SALES');
    assert.equal(r.late, true);
    assert.equal(state(returned, '2026-12-16T05:00:00Z').late, false);
    const priced = [
      sendToTo('2026-12-13T06:00:00Z'),
      ev('e-rel', 'release', 'COSTING', 'RELEASED', '2026-12-13T08:00:00Z'),
      ev('e-done', 'costing_complete', 'SALES', 'RELEASED', '2026-12-13T09:00:00Z'),
    ];
    assert.equal(state(priced, '2026-12-17T10:00:00Z').late, true, 'the time after Costing is done counts toward Sales until it is issued');
  });

  it('a draft Sales copied from a returned quotation (a new version, never sent) does not count', () => {
    const events = [
      sendToTo('2026-12-13T06:00:00Z'),
      ev('e-ret', 'return_to_sales', 'SALES', 'RETURNED_TO_SALES', '2026-12-14T06:00:00Z'),
      ev('e-new', 'new_version', 'SALES', 'NOT_SENT', '2026-12-14T09:00:00Z'),
    ];
    assert.equal(state(events, '2026-12-30T06:00:00Z').late, false);
  });
});

describe('lateState: one stay at a time', () => {
  it('a return to the same department starts a new stay with a new key and a fresh count', () => {
    const events = [
      sendToTo('2026-12-13T06:00:00Z'),
      ev('e-rel', 'release', 'COSTING', 'RELEASED', '2026-12-14T06:00:00Z'),
      ev('e-back', 'costing_return_to_technical_office', 'TECHNICAL_OFFICE', 'IN_BOX', '2026-12-15T06:00:00Z'),
    ];
    const first = state(events.slice(0, 1), '2026-12-14T00:00:00Z');
    const second = state(events, '2026-12-15T18:00:00Z');
    assert.equal(first.stayKey, 'TECHNICAL_OFFICE:e-send');
    assert.equal(second.stayKey, 'TECHNICAL_OFFICE:e-back');
    assert.notEqual(first.stayKey, second.stayKey);
    assert.equal(second.workingMs, 0.5 * 24 * 60 * 60 * 1000, 'the earlier time at the Technical Office does not carry over');
  });

  it('the key does not change while the stay runs, and without an event id it is the time of the step', () => {
    const noIds: FlowEventLike[] = [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' }];
    const a = state(noIds, '2026-12-14T06:00:00Z');
    const b = state(noIds, '2026-12-20T06:00:00Z');
    assert.equal(a.stayKey, 'TECHNICAL_OFFICE:2026-12-13T06:00:00.000Z');
    assert.equal(a.stayKey, b.stayKey);
  });

  it('a Technical Office round that visits Procurement: the live answer follows the stay, the round figure keeps the round', () => {
    const events = [
      sendToTo('2026-12-13T06:00:00Z'),
      ev('e-proc', 'send_to_procurement', 'PROCUREMENT', 'AT_PROCUREMENT', '2026-12-14T06:00:00Z'),
      ev('e-reply', 'procurement_reply', 'TECHNICAL_OFFICE', 'IN_PROGRESS', '2026-12-15T06:00:00Z'),
    ];
    const now = '2026-12-17T12:00:00Z';
    const live = state(events, now);
    // Back at the Technical Office since Tuesday 06:00Z: 2.25 working days in this stay.
    assert.equal(live.department, 'TECHNICAL_OFFICE');
    assert.equal(live.late, false);
    assert.equal(live.stayKey, 'TECHNICAL_OFFICE:e-reply');
    // The round counts the Technical Office time before and after the Procurement visit: 1 + 2.25 = 3.25, which the reports call late.
    const round = computeFlowCounters({ createdAt: '2026-12-13T06:00:00Z', events, now: at(now) });
    assert.equal(round.technicalOfficeTone, 'LATE');
    assert.equal(round.technicalOfficeWorkingDays, 3.25);
  });
});

describe('lateState: close to the limit', () => {
  const events = [sendToTo('2026-12-13T06:00:00Z')];
  it('within one working day of the limit and not late yet', () => {
    assert.equal(state(events, '2026-12-14T05:00:00Z').closeToLimit, false, '0.96 days');
    assert.equal(state(events, '2026-12-15T06:00:00Z').closeToLimit, true, 'exactly 2.0 days');
    assert.equal(state(events, '2026-12-16T05:00:00Z').closeToLimit, true);
    assert.equal(state(events, '2026-12-16T07:00:00Z').closeToLimit, false, 'late is not "close"');
  });

  it('not while the quotation is on hold', () => {
    const held = [...events, ev('e-hold', 'hold', 'TECHNICAL_OFFICE', 'ON_HOLD', '2026-12-15T06:00:00Z')];
    const s = state(held, '2026-12-15T12:00:00Z');
    assert.equal(s.closeToLimit, false);
    assert.equal(s.late, false);
  });
});
