import React from 'react';
import { Steps, type StepItem } from './Steps';

/**
 * P1.5-02A — journey stepper contract (Doc 54 §10.6 / Doc 53).
 * Unwired: do not mount on V1 screens from this increment.
 * States are visual only — not a domain status enum.
 */
export type StepperStageState = 'not_started' | 'in_progress' | 'blocked' | 'waiting' | 'complete';

export type StepperStep = {
  id: string;
  label: string;
  state: StepperStageState;
  /** Required before a step may render as complete (Doc 53: never complete without the artifact). */
  hasArtifact?: boolean;
};

export type StepperProps = {
  steps: StepperStep[];
  className?: string;
};

/** Coerce `complete` without an artifact so UI cannot fake a finished stage. */
export function resolveStepperState(step: Pick<StepperStep, 'state' | 'hasArtifact'>): StepperStageState {
  if (step.state === 'complete' && !step.hasArtifact) return 'in_progress';
  return step.state;
}

const STATE_LABEL: Record<StepperStageState, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  blocked: 'Blocked',
  waiting: 'Waiting',
  complete: 'Complete',
};

/** The mark of each state in the shared step line: a blocked or waiting step is still the current one. */
const STEP_STATE: Record<StepperStageState, StepItem['state']> = {
  not_started: 'todo',
  in_progress: 'now',
  blocked: 'now',
  waiting: 'now',
  complete: 'done',
};

export const Stepper: React.FC<StepperProps> = ({ steps, className = '' }) => (
  <Steps
    label="Journey stages"
    className={className}
    items={steps.map((step) => {
      const state = resolveStepperState(step);
      return { title: step.label, note: STATE_LABEL[state], state: STEP_STATE[state] };
    })}
  />
);
