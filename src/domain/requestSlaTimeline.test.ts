import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeRequestSlaTimeline, formatDuration } from './requestSlaTimeline';

describe('requestSlaTimeline', () => {
  it('computes the three windows and formats them', () => {
    const t = computeRequestSlaTimeline(
      { openedAt: '2026-01-01T00:00:00Z', assignedAt: '2026-01-01T02:00:00Z', submittedForApprovalAt: '2026-01-02T06:20:00Z', approvedAt: '2026-01-02T08:00:00Z' },
      new Date('2026-02-01T00:00:00Z')
    );
    assert.equal(formatDuration(t.totalMs), '1d 8h');
    assert.equal(formatDuration(t.withEngineerMs), '1d 4h 20m');
    assert.equal(formatDuration(t.waitingForLeadMs), '1h 40m');
  });
  it('degrades to a dash when stamps are missing', () => {
    const t = computeRequestSlaTimeline({ openedAt: '2026-01-01T00:00:00Z' }, new Date('2026-01-01T00:30:00Z'));
    assert.equal(formatDuration(t.totalMs), '30m');
    assert.equal(formatDuration(t.withEngineerMs), '—');
    assert.equal(formatDuration(t.waitingForLeadMs), '—');
  });
});
