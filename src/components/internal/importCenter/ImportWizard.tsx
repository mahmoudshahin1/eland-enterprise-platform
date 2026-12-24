import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Badge, Button } from '../../ui';
import { useAuth } from '../../../context/AuthContext';
import { getBatch, getCapabilities, type BatchDetailDto, type Capabilities } from '../../../services/importCenterApiService';
import { defaultStepFor, isStepEnabled, LIFECYCLE_LABEL, lifecycleTone, shouldPoll, WIZARD_STEPS, type StepId } from './importCenterLogic';
import { ErrorBanner, errorMessage, useInterval, useWatchedJob, type StepProps } from './shared';
import { UploadStep } from './UploadStep';
import { StructureStep } from './StructureStep';
import { MappingStep } from './MappingStep';
import { RelationshipsStep } from './RelationshipsStep';
import { ValidateStep } from './ValidateStep';
import { DryRunStep } from './DryRunStep';
import { ApprovalStep } from './ApprovalStep';
import { ReportStep } from './ReportStep';

const STEP_VIEW: Record<StepId, React.FC<StepProps>> = {
  upload: UploadStep,
  structure: StructureStep,
  mapping: MappingStep,
  relationships: RelationshipsStep,
  validate: ValidateStep,
  dryrun: DryRunStep,
  approval: ApprovalStep,
  report: ReportStep,
};

export const ImportWizard: React.FC<{ batchId: string; onBack: () => void }> = ({ batchId, onBack }) => {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken ?? '';
  const [detail, setDetail] = useState<BatchDetailDto | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [step, setStep] = useState<StepId>('upload');
  const [error, setError] = useState<string | null>(null);
  const opened = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const d = await getBatch(token, batchId);
      setDetail(d);
      if (!opened.current) {
        opened.current = true;
        setStep(defaultStepFor(d));
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [token, batchId]);

  const { job: watchedJob, watch } = useWatchedJob(token, batchId, () => void refresh());
  const activeJob = watchedJob ?? detail?.job ?? null;

  useEffect(() => {
    void refresh();
    getCapabilities(token)
      .then(setCaps)
      .catch((e) => setError(errorMessage(e)));
  }, [refresh, token]);

  useInterval(() => void refresh(), 2000, shouldPoll(detail, watchedJob));

  if (!detail || !caps) {
    return (
      <div className="space-y-3">
        <Button size="sm" variant="secondary" leadingIcon={ArrowLeft} onClick={onBack}>
          Back to batches
        </Button>
        <ErrorBanner message={error} />
        {!error ? <p className="text-[13px] text-slate-600">Loading batch...</p> : null}
      </div>
    );
  }

  const View = STEP_VIEW[step];
  const stepProps: StepProps = {
    token,
    batchId,
    detail,
    caps,
    currentUserId: currentUser?.id ?? null,
    refresh,
    watchJob: watch,
    activeJob,
    goTo: setStep,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" leadingIcon={ArrowLeft} onClick={onBack}>
          Back to batches
        </Button>
        <h2 className="eq-h2">{detail.batch.batchNumber}</h2>
        <Badge tone={lifecycleTone(detail.batch.lifecycleStatus)}>{LIFECYCLE_LABEL[detail.batch.lifecycleStatus]}</Badge>
        <span className="text-[12px] text-slate-600">
          Staged against database: <strong>{detail.masterSnapshot?.databaseName ?? 'not staged yet'}</strong>
        </span>
      </div>
      <ErrorBanner message={error} />
      <ol className="flex flex-wrap gap-1" aria-label="Import steps">
        {WIZARD_STEPS.map((s, i) => {
          const enabled = isStepEnabled(s.id, detail);
          const current = s.id === step;
          return (
            <li key={s.id}>
              <button
                type="button"
                disabled={!enabled}
                aria-current={current ? 'step' : undefined}
                onClick={() => setStep(s.id)}
                className={`border px-3 py-1.5 text-[13px] ${current ? 'border-brand-500 bg-brand-50 font-bold text-brand-600' : 'border-slate-200 bg-white text-slate-700'} disabled:opacity-40`}
              >
                {i + 1}. {s.label}
              </button>
            </li>
          );
        })}
      </ol>
      <View {...stepProps} />
    </div>
  );
};
