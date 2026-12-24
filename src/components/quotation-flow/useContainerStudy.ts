import { useCallback, useEffect, useMemo, useState } from 'react';
import { HttpError } from '../../api/httpClient';
import { flowErrorMessage, quotationFlowApi, type ContainerStudyView, type StudyOptionView, type StudyPlanView } from '../../services/quotationFlowApiService';

/**
 * R13-8A: the container study of one quotation on the Technical Office page. The server works the study out and decides every state
 * and every stacking answer; this hook only holds what the engineer chose (which plan, whether to stack it two high, whether the
 * stacking was confirmed, the reason for a plan that is not the recommended one) and sends it to be saved.
 */

export interface ContainerStudyControl {
  view: ContainerStudyView | null;
  loading: boolean;
  error: string | null;
  stuffing: 'Rolling' | 'Forklifting';
  setStuffing: (s: 'Rolling' | 'Forklifting') => void;
  option: StudyOptionView | null;
  /** The plan on screen: the chosen option, or its stacked variant when the engineer chose to stack. */
  plan: StudyPlanView | null;
  choose: (key: string) => void;
  stackedOn: boolean;
  setStackedOn: (on: boolean) => void;
  confirmed: boolean;
  confirmStacking: () => void;
  rationale: string;
  setRationale: (s: string) => void;
  rationaleNeeded: boolean;
  saving: boolean;
  saveError: string | null;
  saveMissing: string[];
  saveNotice: string | null;
  save: () => Promise<void>;
  /** R13-8B: the arranging panel saved a plan and hands back the study as the server now sees it. */
  adoptView: (v: ContainerStudyView) => void;
}

export function useContainerStudy(token: string, inquiryId: string, enabled: boolean, onSaved: () => Promise<void> | void): ContainerStudyControl {
  const [view, setView] = useState<ContainerStudyView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stuffing, setStuffing] = useState<'Rolling' | 'Forklifting'>('Rolling');
  const [optionKey, setOptionKey] = useState<string | null>(null);
  const [stackedOn, setStackedOnState] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [rationale, setRationale] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMissing, setSaveMissing] = useState<string[]>([]);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled || !token) return;
    setLoading(true);
    try {
      const v = await quotationFlowApi.containerStudy(token, inquiryId, stuffing);
      setView(v);
      setError(null);
      setOptionKey((k) => (k && v.options.some((o) => o.key === k) ? k : v.recommendedKey));
    } catch (e) {
      setError(flowErrorMessage(e, 'The container study could not be worked out.'));
    } finally {
      setLoading(false);
    }
  }, [enabled, token, inquiryId, stuffing]);

  useEffect(() => {
    void load();
  }, [load]);

  const option = useMemo(() => view?.options.find((o) => o.key === optionKey) ?? null, [view, optionKey]);
  const plan = option ? (stackedOn && option.stacked ? option.stacked : option.plan) : null;
  // The server decides whether a reason is needed (rationaleRequired); the screen only asks for it.
  const rationaleNeeded = Boolean(option?.rationaleRequired);

  const choose = (key: string) => {
    setOptionKey(key);
    setStackedOnState(false);
    setConfirmed(false);
    setSaveError(null);
    setSaveMissing([]);
    setSaveNotice(null);
  };
  const setStackedOn = (on: boolean) => {
    setStackedOnState(on);
    setConfirmed(false);
    setSaveError(null);
    setSaveNotice(null);
  };

  const save = async () => {
    if (!plan || !option) return;
    setSaving(true);
    setSaveError(null);
    setSaveMissing([]);
    setSaveNotice(null);
    try {
      const v = await quotationFlowApi.saveContainerPlan(token, inquiryId, {
        arrangement: plan.arrangement,
        confirmStacking: plan.stacked ? confirmed : false,
        ...(rationaleNeeded && rationale.trim() ? { rationale: rationale.trim() } : {}),
        requestedState: plan.state,
      });
      setView(v);
      setSaveNotice(`Plan saved: ${v.saved?.mix ?? ''} (${(v.saved?.state ?? '').toLowerCase()}).`);
      await onSaved();
    } catch (e) {
      setSaveError(flowErrorMessage(e, 'The plan was not saved.'));
      const details = e instanceof HttpError ? (e.body as { details?: { missingData?: string[]; violations?: string[] } } | undefined)?.details : undefined;
      setSaveMissing([...(details?.missingData ?? []), ...(details?.violations ?? [])]);
    } finally {
      setSaving(false);
    }
  };

  return {
    view,
    loading,
    error,
    stuffing,
    setStuffing,
    option,
    plan,
    choose,
    stackedOn,
    setStackedOn,
    confirmed,
    confirmStacking: () => setConfirmed(true),
    rationale,
    setRationale,
    rationaleNeeded,
    saving,
    saveError,
    saveMissing,
    saveNotice,
    save,
    adoptView: (v) => setView(v),
  };
}
