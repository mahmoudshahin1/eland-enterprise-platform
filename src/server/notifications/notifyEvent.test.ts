import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeclarativeWorkflowEvent } from './notifyEvent';

describe('notifyEvent gateway', () => {
  it('routes declarative workflow events through the workflow plan catalog', () => {
    assert.equal(isDeclarativeWorkflowEvent('WORKFLOW_EMERGENCY_PUBLICATION'), true);
    assert.equal(isDeclarativeWorkflowEvent('CUSTOMER_TO_SALES'), true);
    assert.equal(isDeclarativeWorkflowEvent('STANDARD_TO_REQUIRED'), false);
  });
});
