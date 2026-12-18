import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  customerRequestStage,
  customerRequestStageEnded,
  customerRequestStageLine,
  customerRequestStageListLabel,
  customerRequestSteps,
} from './customerRequestStage';
import { planWorkflowNotifications } from './workflowNotificationPlan';

const base = { sentToSales: false, salesHasIt: false, offerIssued: false, customCableStates: [] as string[] };

describe('customer request stage (Eland / VIP)', () => {
  it('is null while the request is a draft, Received once sent, Preparing your offer once Sales has it', () => {
    assert.equal(customerRequestStage(base), null);
    assert.equal(customerRequestStage({ ...base, sentToSales: true }), 'RECEIVED');
    assert.equal(customerRequestStage({ ...base, sentToSales: true, salesHasIt: true }), 'PREPARING_OFFER');
    assert.equal(customerRequestStage({ ...base, salesHasIt: true }), null, 'a Sales holder alone does not make a draft sent');
  });

  it('follows the custom cables: Technical review, then Costing, then Preparing your offer', () => {
    for (const s of ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO']) {
      assert.equal(customerRequestStage({ ...base, customCableStates: [s] }), 'TECHNICAL_REVIEW', s);
    }
    assert.equal(customerRequestStage({ ...base, customCableStates: ['COSTING_IN_PROGRESS'] }), 'COSTING');
    assert.equal(customerRequestStage({ ...base, customCableStates: ['COSTING_APPROVAL', 'SALES_READY'] }), 'COSTING');
    assert.equal(customerRequestStage({ ...base, customCableStates: ['SALES_READY'] }), 'PREPARING_OFFER');
    // The earliest open work decides: one cable with the Technical Office holds the request there.
    assert.equal(customerRequestStage({ ...base, customCableStates: ['SALES_READY', 'TO_IN_REVIEW'] }), 'TECHNICAL_REVIEW');
  });

  it('Offer sent once issued, unless new cable work is still open; rejected and cancelled cables are left out', () => {
    assert.equal(customerRequestStage({ ...base, sentToSales: true, salesHasIt: true, offerIssued: true }), 'OFFER_SENT');
    assert.equal(customerRequestStage({ ...base, customCableStates: ['CUSTOMER_NOTIFIED'] }), 'OFFER_SENT');
    assert.equal(customerRequestStage({ ...base, offerIssued: true, customCableStates: ['TO_IN_REVIEW'] }), 'TECHNICAL_REVIEW');
    assert.equal(customerRequestStage({ ...base, customCableStates: ['REJECTED', 'CANCELLED'] }), null);
    assert.equal(customerRequestStage({ ...base, sentToSales: true, customCableStates: ['REJECTED'] }), 'RECEIVED');
    assert.equal(customerRequestStage({ ...base, customCableStates: [null, 'UNKNOWN'] }), null);
  });

  it('shows no stage once the request is over: cancelled, closed, or a version the customer cancelled and replaced', () => {
    assert.equal(customerRequestStageEnded({ status: 'CANCELLED' }), true);
    assert.equal(customerRequestStageEnded({ status: 'CLOSED' }), true);
    assert.equal(customerRequestStageEnded({ status: 'closed' }), true);
    assert.equal(customerRequestStageEnded({ status: 'SUBMITTED', salesOutcome: 'CANCELLED_BY_CUSTOMER' }), true);
    assert.equal(customerRequestStageEnded({ status: 'SUBMITTED', salesOutcome: null }), false);
    assert.equal(customerRequestStageEnded({ status: 'QUOTED', salesOutcome: 'WON' }), false);
    assert.equal(customerRequestStageEnded({}), false);
  });

  it('marks the steps and names departments only', () => {
    const steps = customerRequestSteps('COSTING');
    assert.deepEqual(steps.map((s) => [s.label, s.state]), [
      ['Received', 'done'],
      ['Technical review', 'done'],
      ['Costing', 'current'],
      ['Preparing your offer', 'upcoming'],
      ['Offer sent', 'upcoming'],
    ]);
    assert.deepEqual([...new Set(steps.map((s) => s.department))].sort(), ['Costing', 'Sales', 'Technical Office']);
    assert.ok(customerRequestSteps('OFFER_SENT').every((s) => s.state === 'done'));
    assert.equal(customerRequestStageLine('TECHNICAL_REVIEW'), 'With Technical Office now.');
    assert.equal(customerRequestStageLine('OFFER_SENT'), 'Your offer has been sent.');
    assert.equal(customerRequestStageListLabel('COSTING'), 'Costing');
    assert.equal(customerRequestStageListLabel('OFFER_SENT'), null);
    assert.equal(customerRequestStageListLabel(undefined), null);
  });
});

describe('engineer assignment never reaches the customer', () => {
  const ctx = {
    requestId: 'r1',
    requestNumber: 'TCR-2026-000001',
    inquiryId: 'i1',
    inquiryNumber: 'INQ-1',
    customerName: 'Eland',
    customerMasterId: 'cust-1',
    engineerUserId: 'eng-2',
    previousEngineerUserId: 'eng-1',
  };
  for (const event of ['TO_ASSIGNED_TO_ENGINEER', 'TO_REASSIGNED_FROM_ENGINEER'] as const) {
    it(`${event}: only the engineers hear, never the customer (no bell, no email)`, () => {
      const plans = planWorkflowNotifications(event, ctx);
      assert.ok(plans.length > 0);
      for (const plan of plans) {
        assert.notEqual(plan.audience.kind, 'customer');
        assert.equal(plan.audience.kind, 'users');
        assert.ok(plan.audience.kind === 'users' && plan.audience.userIds.every((id) => id === 'eng-1' || id === 'eng-2'));
      }
    });
  }
});
