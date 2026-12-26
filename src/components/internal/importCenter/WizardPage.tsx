import React from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import { Badge, Button, Card, PageHeader } from '../../ui';
import { defaultStepFor, isStepEnabled, LIFECYCLE_LABEL, lifecycleTone, WIZARD_STEPS, type StepId } from './importCenterLogic';
import { ErrorBanner, type StepProps } from './shared';

/**
 * The page of one step of an import: the batch as its title, the path, what the step does, its buttons, the state of the batch and
 * the eight steps. Every step draws its own content inside it. A step nobody can open yet is shown and cannot be pressed.
 */
export const WizardPage: React.FC<{
  step: StepId;
  props: StepProps;
  hint: string;
  actions?: React.ReactNode;
  error?: string | null;
  children: React.ReactNode;
}> = ({ step, props, hint, actions, error, children }) => {
  const { detail, goTo, onBack, onMasterData } = props;
  const { batch } = detail;
  const current = WIZARD_STEPS.findIndex((s) => s.id === step);
  const reached = WIZARD_STEPS.findIndex((s) => s.id === defaultStepFor(detail));
  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        breadcrumbs={[{ label: 'Master data', onClick: onMasterData }, { label: 'Import Center', onClick: onBack }, { label: WIZARD_STEPS[current].label }]}
        title={batch.batchNumber}
        description={hint}
        actions={
          <>
            {actions}
            <Button variant="secondary" leadingIcon={ArrowLeft} onClick={onBack}>Back to batches</Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={lifecycleTone(batch.lifecycleStatus)}>{LIFECYCLE_LABEL[batch.lifecycleStatus]}</Badge>
        <Badge>Staged against database: {detail.masterSnapshot?.databaseName ?? 'not staged yet'}</Badge>
      </div>
      <Card>
        <nav className="eq-steps">
          <ol aria-label="Import steps">
            {WIZARD_STEPS.map((s, i) => {
              const state = i === current ? 'now' : i < reached ? 'done' : 'todo';
              return (
                <li key={s.id} className="eq-step" data-state={state}>
                  <i aria-hidden className="text-[12px] font-semibold not-italic">{state === 'done' ? <Check strokeWidth={3} /> : i + 1}</i>
                  <button
                    type="button"
                    disabled={!isStepEnabled(s.id, detail)}
                    aria-current={i === current ? 'step' : undefined}
                    className="rounded-btn text-start hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                    onClick={() => goTo(s.id)}
                  >
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </Card>
      <ErrorBanner message={error ?? null} />
      {children}
    </div>
  );
};
