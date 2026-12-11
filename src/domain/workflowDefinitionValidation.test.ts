import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateWorkflowDefinition } from './workflowRuntimeService';

const base = {
  steps: [
    { stepCode: 'SUBMITTED', isTerminal: false },
    { stepCode: 'REVIEW', isTerminal: false, approvalLevel: 'SINGLE', approverRoleCodes: ['SALES_MANAGER'] },
    { stepCode: 'DONE', isTerminal: true },
  ],
  transitions: [
    { transitionCode: 'START', fromStepCode: 'SUBMITTED', toStepCode: 'REVIEW' },
    { transitionCode: 'COMPLETE', fromStepCode: 'REVIEW', toStepCode: 'DONE' },
  ],
};

describe('workflow definition validation', () => {
  it('accepts a reachable definition with explicit approval ownership', () => {
    assert.doesNotThrow(() => validateWorkflowDefinition(base));
  });

  it('rejects approval steps without approver roles', () => {
    assert.throws(
      () => validateWorkflowDefinition({
        ...base,
        steps: base.steps.map((step) => step.stepCode === 'REVIEW' ? { ...step, approverRoleCodes: [] } : step),
      }),
      (error: Error & { code?: string }) => error.code === 'INVALID_WORKFLOW_APPROVAL'
    );
  });

  it('rejects unreachable steps and outgoing transitions from terminal steps', () => {
    assert.throws(() => validateWorkflowDefinition({
      ...base,
      steps: [...base.steps, { stepCode: 'ORPHAN', isTerminal: false }],
    }), /unreachable/i);
    assert.throws(() => validateWorkflowDefinition({
      ...base,
      transitions: [...base.transitions, { transitionCode: 'BAD', fromStepCode: 'DONE', toStepCode: 'REVIEW' }],
    }), /terminal/i);
  });

  it('rejects invalid conditions and dead-end paths', () => {
    assert.throws(() => validateWorkflowDefinition({
      ...base,
      transitions: base.transitions.map((transition) => transition.transitionCode === 'START'
        ? { ...transition, conditionJson: { type: 'unknown' } }
        : transition),
    }), /invalid condition/i);
    assert.throws(() => validateWorkflowDefinition({
      ...base,
      steps: [...base.steps, { stepCode: 'DEAD_END', isTerminal: false }],
      transitions: [...base.transitions, { transitionCode: 'TO_DEAD_END', fromStepCode: 'REVIEW', toStepCode: 'DEAD_END' }],
    }), /cannot reach a terminal/i);
  });
});
