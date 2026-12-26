import React from 'react';
import { Steps } from '../ui';
import type { InquiryLifecycleStepItem } from './customerInquiryDetailPresentation';

export interface InquiryLifecycleStepperProps {
  steps: InquiryLifecycleStepItem[];
  className?: string;
}

const STEP_STATE = { complete: 'done', current: 'now', upcoming: 'todo' } as const;

/** The four phases of a customer inquiry on the shared Steps. */
export const InquiryLifecycleStepper: React.FC<InquiryLifecycleStepperProps> = ({ steps, className = '' }) => (
  <Steps label="Inquiry lifecycle stage" className={className} items={steps.map((step) => ({ title: step.label, state: STEP_STATE[step.state] }))} />
);
