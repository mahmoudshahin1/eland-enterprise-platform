import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CANCEL_REASON_MIN_LENGTH,
  cancelReasonProblem,
  customerCancelRequestNotice,
  isCancelRequestPending,
  normalizeCancelReason,
  readCancelNote,
  readCancelRequest,
  salesOrderExistsForCancel,
} from './inquiryCancelRequest';
import { planWorkflowNotification } from './workflowNotificationPlan';

const pending = {
  cancelRequest: {
    requestedAt: '2026-12-16T09:00:00.000Z',
    requestedBy: 'Buyer',
    requestedById: 'u1',
    reason: 'The end client postponed the project.',
    status: 'PENDING',
  },
};

describe('customer cancel: reason and request helpers', () => {
  it('a reason is required: empty, blank or shorter than the minimum is refused', () => {
    assert.equal(CANCEL_REASON_MIN_LENGTH, 10);
    assert.match(cancelReasonProblem(undefined) ?? '', /Please write the reason/);
    assert.match(cancelReasonProblem('   ') ?? '', /Please write the reason/);
    assert.match(cancelReasonProblem('too short') ?? '', /at least 10 characters/);
    assert.match(cancelReasonProblem('  a      b  ') ?? '', /at least 10 characters/, 'blank space does not count');
    assert.equal(cancelReasonProblem('Project postponed'), null);
    assert.equal(normalizeCancelReason('  Project \n postponed  '), 'Project postponed');
  });

  it('reads the request, its pending state and the cancel note', () => {
    assert.equal(isCancelRequestPending(pending), true);
    assert.equal(readCancelRequest(pending)?.reason, 'The end client postponed the project.');
    assert.equal(isCancelRequestPending({ cancelRequest: { ...pending.cancelRequest, status: 'DECLINED' } }), false);
    assert.equal(readCancelRequest({ cancelRequest: { status: 'PENDING' } }), null, 'a request without a reason is ignored');
    assert.equal(readCancelRequest(null), null);
    assert.equal(readCancelNote({ cancelNote: 'Budget cut by the owner' }), 'Budget cut by the owner');
    assert.equal(readCancelNote({}), null);
  });

  it('a sales order exists when it was released on the inquiry or a confirmed order row exists', () => {
    assert.equal(salesOrderExistsForCancel({}, false), false);
    assert.equal(salesOrderExistsForCancel({}, true), true);
    assert.equal(salesOrderExistsForCancel({ releasedSalesOrderId: 'so-1' }, false), true);
    assert.equal(salesOrderExistsForCancel({ productionStatus: 'RELEASED_TO_PRODUCTION' }, false), true);
  });

  it('the customer reads "Cancel requested, waiting for Sales" with their reason, then Sales\' reply when declined', () => {
    const waiting = customerCancelRequestNotice(pending);
    assert.equal(waiting?.title, 'Cancel requested, waiting for Sales');
    assert.match(waiting?.body ?? '', /The end client postponed the project/);
    const declined = customerCancelRequestNotice({
      cancelRequest: { ...pending.cancelRequest, status: 'DECLINED', replyReason: 'Production has already started.' },
    });
    assert.equal(declined?.title, 'Sales declined your cancel request');
    assert.match(declined?.body ?? '', /Production has already started/);
    assert.equal(customerCancelRequestNotice({ cancelRequest: { ...pending.cancelRequest, status: 'CONFIRMED' } }), null);
    assert.equal(customerCancelRequestNotice({}), null);
  });

  it('Sales is told about a cancel and a cancel request; the customer is told the answer', () => {
    const ctx = { inquiryId: 'inq-1', inquiryNumber: 'INQ-1', customerName: 'Acme', customerMasterId: 'cm-1', reason: 'Project postponed' };
    const request = planWorkflowNotification('CUSTOMER_CANCEL_REQUESTED', ctx);
    assert.deepEqual(request.audience, { kind: 'roles', roleCodes: ['SALES_REPRESENTATIVE', 'SALES_MANAGER'] });
    assert.match(request.message, /Reason: Project postponed/);
    assert.equal(request.link, '/internal/quotations?request=inq-1');
    const cancelled = planWorkflowNotification('CUSTOMER_CANCELLED_INQUIRY', ctx);
    assert.equal(cancelled.audience.kind, 'roles');
    const confirmed = planWorkflowNotification('SALES_CANCEL_REQUEST_CONFIRMED', ctx);
    assert.deepEqual(confirmed.audience, { kind: 'customer', customerMasterId: 'cm-1' });
    const declined = planWorkflowNotification('SALES_CANCEL_REQUEST_DECLINED', { ...ctx, reason: 'Production has started' });
    assert.match(declined.message, /Sales replied: Production has started/);
    assert.equal(declined.link, '/customer/inquiries/inq-1');
  });
});
