import React, { useEffect, useRef, useState } from 'react';
import { Badge } from '../../ui';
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
}

export function errorMessage(e: unknown): string {
  if (e instanceof ImportCenterApiError) return e.code ? `${e.message} (${e.code})` : e.message;
  return e instanceof Error ? e.message : String(e);
}

export const ErrorBanner: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <p role="alert" className="border border-error-100 bg-error-50 px-3 py-2 text-[13px] text-error-600">
      {message}
    </p>
  ) : null;

export const Section: React.FC<{ title: string; hint?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  hint,
  actions,
  children,
}) => (
  <section className="eq-card p-0" aria-label={title}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ccdcec] px-4 py-3">
      <div>
        <h2 className="eq-h2">{title}</h2>
        {hint ? <p className="text-[13px] text-[#3373b5]">{hint}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
    <div className="space-y-3 p-4">{children}</div>
  </section>
);

export const Stat: React.FC<{ label: string; value: React.ReactNode; tone?: 'neutral' | 'error' | 'warning' | 'success' }> = ({ label, value, tone = 'neutral' }) => (
  <div className="border border-[#ccdcec] bg-white px-3 py-2">
    <div className="text-[12px] text-[#3373b5]">{label}</div>
    <div
      className={`text-[22px] font-bold ${tone === 'error' ? 'text-error-600' : tone === 'warning' ? 'text-warning-700' : tone === 'success' ? 'text-success-500' : 'text-slate-900'}`}
    >
      {value}
    </div>
  </div>
);

export const ProgressBar: React.FC<{ percent: number; label?: string }> = ({ percent, label }) => (
  <div>
    <div className="h-2 w-full bg-slate-100" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-2 bg-brand-500 transition-all" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
    {label ? <p className="mt-1 text-[12px] text-slate-600">{label}</p> : null}
  </div>
);

export const Pager: React.FC<{ page: number; pageSize: number; total: number; onPage: (p: number) => void }> = ({ page, pageSize, total, onPage }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between text-[13px] text-slate-600">
      <span>
        {total.toLocaleString('en-US')} item(s) - page {page} of {pages}
      </span>
      <span className="flex gap-2">
        <button type="button" className="border border-slate-200 px-2 py-1 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <button type="button" className="border border-slate-200 px-2 py-1 disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </span>
    </div>
  );
};

export function jobProgress(job: JobDto | null): { percent: number; label: string } {
  if (!job) return { percent: 0, label: '' };
  const p = job.progressJson ?? {};
  const percent = typeof p.percent === 'number' ? p.percent : job.status === 'SUCCEEDED' ? 100 : 0;
  const parts = [p.stage ?? job.status];
  if (typeof p.processed === 'number' && typeof p.total === 'number' && p.total > 0) parts.push(`${p.processed.toLocaleString('en-US')} / ${p.total.toLocaleString('en-US')}`);
  if (job.lastError && job.status !== 'SUCCEEDED') parts.push(`last error: ${job.lastError}`);
  return { percent, label: parts.join(' - ') };
}

export const JobStatus: React.FC<{ job: JobDto | null }> = ({ job }) => {
  if (!job) return null;
  const { percent, label } = jobProgress(job);
  const tone = job.status === 'FAILED' ? 'error' : job.status === 'SUCCEEDED' ? 'success' : 'info';
  return (
    <div className="space-y-1" data-testid="job-status">
      <Badge tone={tone}>{job.type.replace('IMPORT_', '').replace(/_/g, ' ')}: {job.status}</Badge>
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
