import React from 'react';
import { Check } from 'lucide-react';
import {
  customerRequestStageLine,
  customerRequestSteps,
  isCustomerRequestStage,
  type CustomerRequestStage,
} from '../../domain/customerRequestStage';
import { useCustomerRequestStage, type LoadCustomerRequestStage } from './useCustomerRequestStage';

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
    <section aria-label="Where your request is" data-testid="customer-request-stage" className="border border-[#ccdcec] bg-white px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-[0.12em] text-[#003d7c]">Where your request is</h2>
        <p className="text-xs text-slate-600" data-testid="customer-request-stage-line">
          {customerRequestStageLine(stage)}
        </p>
      </div>
      <ol className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-2">
        {steps.map((step, i) => (
          <li key={step.stage} className="flex items-center gap-1" aria-current={step.state === 'current' ? 'step' : undefined} data-state={step.state}>
            {i > 0 && <span aria-hidden className={`h-px w-4 sm:w-6 ${step.state === 'upcoming' ? 'bg-slate-200' : 'bg-[#3373b5]'}`} />}
            <span
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold ${
                step.state === 'current'
                  ? 'bg-[#003d7c] text-white'
                  : step.state === 'done'
                    ? 'bg-[#eef4fa] text-[#003d7c]'
                    : 'text-slate-400'
              }`}
            >
              {step.state === 'done' && <Check className="h-3 w-3" aria-hidden />}
              {step.label}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
