import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatNotificationTime } from './formatNotificationTime';

// Local-time constructors keep the expectations independent of the machine's time zone.
const at = (y: number, m: number, d: number, hh = 0, mm = 0, ss = 0) => new Date(y, m - 1, d, hh, mm, ss);
const NOW = at(2026, 11, 26, 14, 30, 0);

describe('formatNotificationTime', () => {
  it('under one minute is "Just now" (also for slight clock skew into the future)', () => {
    assert.equal(formatNotificationTime(at(2026, 11, 26, 14, 29, 30), NOW), 'Just now');
    assert.equal(formatNotificationTime(at(2026, 11, 26, 14, 30, 0), NOW), 'Just now');
    assert.equal(formatNotificationTime(at(2026, 11, 26, 14, 30, 20), NOW), 'Just now');
  });

  it('under one hour is "N min ago"', () => {
    assert.equal(formatNotificationTime(at(2026, 11, 26, 14, 29, 0), NOW), '1 min ago');
    assert.equal(formatNotificationTime(at(2026, 11, 26, 14, 18, 0), NOW), '12 min ago');
    assert.equal(formatNotificationTime(at(2026, 11, 26, 13, 31, 0), NOW), '59 min ago');
  });

  it('same calendar day, an hour or more ago, is "Today, HH:mm" on a 24 hour clock', () => {
    assert.equal(formatNotificationTime(at(2026, 11, 26, 13, 30, 0), NOW), 'Today, 13:30');
    assert.equal(formatNotificationTime(at(2026, 11, 26, 0, 5, 0), NOW), 'Today, 00:05');
  });

  it('the previous calendar day is "Yesterday, HH:mm"; under an hour it is still relative', () => {
    assert.equal(formatNotificationTime(at(2026, 11, 25, 20, 58, 0), NOW), 'Yesterday, 20:58');
    assert.equal(formatNotificationTime(at(2026, 11, 25, 23, 59, 0), at(2026, 11, 26, 0, 30, 0)), '31 min ago');
    assert.equal(formatNotificationTime(at(2026, 11, 25, 22, 0, 0), at(2026, 11, 26, 0, 30, 0)), 'Yesterday, 22:00');
  });

  it('older dates read "25 Nov 2026, 20:58"', () => {
    assert.equal(formatNotificationTime(at(2026, 11, 25, 20, 58, 53), at(2026, 11, 28, 9, 0, 0)), '25 Nov 2026, 20:58');
    assert.equal(formatNotificationTime(at(2025, 1, 3, 7, 4, 0), NOW), '3 Jan 2025, 07:04');
    assert.equal(formatNotificationTime(at(2026, 9, 9, 12, 0, 0), NOW), '9 Sep 2026, 12:00');
  });

  it('accepts ISO strings and epoch milliseconds (the API sends ISO strings)', () => {
    const iso = at(2026, 11, 25, 20, 58, 53).toISOString();
    assert.equal(formatNotificationTime(iso, NOW), 'Yesterday, 20:58');
    assert.equal(formatNotificationTime(at(2026, 11, 26, 14, 18, 0).getTime(), NOW), '12 min ago');
  });

  it('midnight renders as 00:xx, never 24:xx', () => {
    assert.equal(formatNotificationTime(at(2026, 11, 26, 0, 0, 0), NOW), 'Today, 00:00');
  });

  it('invalid input returns an empty string', () => {
    assert.equal(formatNotificationTime('not a date', NOW), '');
    assert.equal(formatNotificationTime('', NOW), '');
    assert.equal(formatNotificationTime(null, NOW), '');
    assert.equal(formatNotificationTime(undefined, NOW), '');
    assert.equal(formatNotificationTime(new Date('x'), NOW), '');
    assert.equal(formatNotificationTime(NOW, new Date('x')), '');
  });
});
