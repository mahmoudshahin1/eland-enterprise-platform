import React, { useEffect, useRef, useState } from 'react';
import { Badge, Button, StatCard, type BadgeTone } from '../../ui';
import { Note } from '../masterData/MasterParts';
import { sentence } from '../masterData/masterDataWords';
import { ImportCenterApiError, getJob, type BatchDetailDto, type Capabilities, type JobDto } from '../../../services/importCenterApiService';

/** What every wizard step receives. `detail` is the single polled batch record. */
export interface StepProps {
  token: string;
  batchId: string;
  detail: BatchDetailDto;
  caps: Capabilities;
  currentUserId: string | null;
  refresh: () => Promise<void>;
  /** Watch a job the step just started; the wizard polls it and refreshes the batch when it ends. */
  watchJob: (jobId: string) => void;
  activeJob: JobDto | null;
  goTo: (step: import('./importCenterLogic').StepId) => void;
  /** Back to the list of batches, and to the Master Data page (the path above the title). */
  onBack?: () => void;
  onMasterData?: () => void;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ImportCenterApiError) return e.message || sentence(e.code ?? 'REQUEST_FAILED');
  return e instanceof Error ? e.message : String(e);
}

export const ErrorBanner: React.FC<{ message: string | null }> = ({ message }) => (message ? <Note tone="error">{message}</Note> : null);

const STAT_TONE = { neutral: 'info', error: 'late', warning: 'near', success: 'done' } as const;

/** One figure of a run. Red only when rows are wrong, amber when some wait. */
export const Stat: React.FC<{ label: string; value: number; tone?: keyof typeof STAT_TONE }> = ({ label, value, tone = 'neutral' }) => (
  <StatCard size="compact" label={label} value={value.toLocaleString('en-US')} tone={value === 0 && (tone === 'error' || tone === 'warning') ? 'info' : STAT_TONE[tone]} />
);

export const ProgressBar: React.FC<{ percent: number; label?: string }> = ({ percent, label }) => (
  <div>
    <div className="h-2 w-full overflow-hidden rounded-chip bg-tint" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label={label || 'Progress'}>
      <div className="h-2 rounded-chip bg-brand-500 transition-all" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
    {label ? <p className="eq-muted mt-1">{label}</p> : null}
  </div>
);

export const Pager: React.FC<{ page: number; pageSize: number; total: number; onPage: (p: number) => void }> = ({ page, pageSize, total, onPage }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
      <span>
        {total.toLocaleString('en-US')} item(s) - page {page} of {pages}
      </span>
      <span className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </span>
    </div>
  );
};

export function jobProgress(job: JobDto | null): { percent: number; label: string } {
  if (!job) return { percent: 0, label: '' };
  const p = job.progressJson ?? {};
  const percent = typeof p.percent === 'number' ? p.percent : job.status === 'SUCCEEDED' ? 100 : 0;
  const parts = [sentence(p.stage ?? job.status)];
  if (typeof p.processed === 'number' && typeof p.total === 'number' && p.total > 0) parts.push(`${p.processed.toLocaleString('en-US')} / ${p.total.toLocaleString('en-US')}`);
  if (job.lastError && job.status !== 'SUCCEEDED') parts.push(`last error: ${job.lastError}`);
  return { percent, label: parts.join(' - ') };
}

export const JobStatus: React.FC<{ job: JobDto | null }> = ({ job }) => {
  if (!job) return null;
  const { percent, label } = jobProgress(job);
  const tone: BadgeTone = job.status === 'FAILED' ? 'error' : job.status === 'SUCCEEDED' ? 'success' : 'info';
  return (
    <div className="space-y-1.5" data-testid="job-status">
      <Badge tone={tone}>{sentence(job.type.replace('IMPORT_', ''))}: {sentence(job.status).toLowerCase()}</Badge>
      <ProgressBar percent={percent} label={label} />
    </div>
  );
};

/** Poll `fn` every `ms` while `active`; stops on unmount. */
export function useInterval(fn: () => void, ms: number, active: boolean) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => saved.current(), ms);
    return () => clearInterval(id);
  }, [ms, active]);
}

/** Tracks one watched job: polls it every 2 s and calls `onSettled` once it reaches a terminal state. */
export function useWatchedJob(token: string, batchId: string, onSettled: () => void) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<JobDto | null>(null);
  const settled = useRef(false);
  const active = Boolean(jobId) && !(job && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(job.status));

  const poll = async () => {
    if (!jobId) return;
    try {
      const { job: j } = await getJob(token, batchId, jobId);
      setJob(j);
      if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(j.status) && !settled.current) {
        settled.current = true;
        onSettled();
      }
    } catch {
      /* transient poll failure: next tick retries */
    }
  };
  useInterval(poll, 2000, active);
  useEffect(() => {
    if (jobId) void poll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  return {
    job,
    watch: (id: string) => {
      settled.current = false;
      setJob(null);
      setJobId(id);
    },
  };
}
