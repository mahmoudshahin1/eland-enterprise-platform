import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WORKFLOW_HANDOFF_NOTIFICATION_EVENTS } from './notificationCatalog';
import { planWorkflowNotification, type WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';

describe('workflow handoff notification catalog', () => {
  it('lists exactly the events the planner can emit, so the catalog and delivery never drift', () => {
    const catalogued = WORKFLOW_HANDOFF_NOTIFICATION_EVENTS.map((e) => e.code).sort();
    assert.deepEqual(catalogued, [
      'COSTING_RETURNED_TO_TO',
      'COSTING_TO_SALES',
      'CUSTOMER_ACCEPTED_TO_SALES',
      'CUSTOMER_TO_SALES',
      'CUSTOMER_TO_TO',
      'SALES_ORDER_AMENDED_TO_PLANNING',
      'SALES_ORDER_CREATED',
      'SALES_ORDER_CREATED_TO_PLANNING',
      'SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE',
      'SALES_ORDER_DOCUMENT_APPROVED',
      'SALES_TO_CUSTOMER',
      'TO_REJECTED',
      'TO_TO_COSTING',
    ]);
    for (const code of catalogued) {
      const plan = planWorkflowNotification(code as WorkflowNotificationEvent, { inquiryNumber: 'INQ-1' });
      assert.equal(plan.eventCode, code);
    }
  });
});
