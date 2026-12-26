import React from 'react';
import { Steps } from '../ui';
import {
  customerRequestStageLine,
  customerRequestSteps,
  isCustomerRequestStage,
  type CustomerRequestStage,
} from '../../domain/customerRequestStage';
import { useCustomerRequestStage, type LoadCustomerRequestStage } from './useCustomerRequestStage';

const STEP_STATE = { done: 'done', current: 'now', upcoming: 'todo' } as const;

/**
 * "Where your request is": the five stages of an Eland (VIP) request, by department only (owner decision 18 Dec).
 * The stage comes from the server (customerStage); nothing is shown while the request is still a draft. After an
 * action whose answer carries no stage, `loadStage` reads it again (see useCustomerRequestStage).
 */
export function CustomerRequestStageTrack({
  inquiryId,
  stage: given,
  refreshKey,
  loadStage,
}: {
  inquiryId: string;
  stage: CustomerRequestStage | string | null | undefined;
  refreshKey?: unknown;
  loadStage?: LoadCustomerRequestStage;
}) {
  const stage = useCustomerRequestStage({ inquiryId, given, refreshKey, loadStage });
  if (!isCustomerRequestStage(stage)) return null;
  const steps = customerRequestSteps(stage);
  return (
    <section aria-label="Where your request is" data-testid="customer-request-stage" className="eq-panel eq-panel-pad flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="eq-h2">Where your request is</h2>
        <p className="text-[14px] text-muted" data-testid="customer-request-stage-line">
          {customerRequestStageLine(stage)}
        </p>
      </div>
      <Steps label="Where your request is" items={steps.map((step) => ({ title: step.label, state: STEP_STATE[step.state] }))} />
    </section>
  );
}
