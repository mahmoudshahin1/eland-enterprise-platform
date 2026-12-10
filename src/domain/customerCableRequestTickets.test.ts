import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupCableRequestsIntoTickets } from './customerCableRequestTickets';
import { customerCableLifecycle } from './customerCableLifecycle';
import type { CustomerCableRequestDto } from './customerCableRequestView';

const req = (id: string, inquiryId: string | null, line: number, state: string, submittedAt = '2026-12-01T10:00:00.000Z'): CustomerCableRequestDto => ({
  id,
  requestNumber: `TCR-${id}`,
  inquiryId,
  inquiryNumber: inquiryId ? `INQ-${inquiryId}` : null,
  lineNumber: line,
  construction: 'Custom cable',
  materialNumber: null,
  quantity: null,
  quantityUom: null,
  submittedAt,
  closedAt: state === 'CANCELLED' ? '2026-12-02T10:00:00.000Z' : null,
  canCancel: state === 'SUBMITTED_TO_TO',
  lifecycle: customerCableLifecycle(state),
  messageCount: 0,
  lastMessageAt: null,
});

describe('groupCableRequestsIntoTickets', () => {
  it('groups cables of one inquiry into one ticket, open while any cable is open', () => {
    const tickets = groupCableRequestsIntoTickets([
      req('3', 'A', 3, 'SUBMITTED_TO_TO'),
      req('1', 'A', 1, 'CANCELLED'),
      req('2', 'B', 1, 'CANCELLED', '2026-12-02T10:00:00.000Z'),
    ]);
    assert.equal(tickets.length, 2);
    const a = tickets.find((t) => t.inquiryId === 'A')!;
    assert.deepEqual(a.cables.map((c) => c.id), ['1', '3']);
    assert.equal(a.status, 'OPEN');
    assert.equal(a.openCount, 1);
    assert.equal(a.closedCount, 1);
    const b = tickets.find((t) => t.inquiryId === 'B')!;
    assert.equal(b.status, 'CLOSED');
    assert.equal(b.closedAt, '2026-12-02T10:00:00.000Z');
    assert.equal(tickets[0].status, 'OPEN');
  });
});
