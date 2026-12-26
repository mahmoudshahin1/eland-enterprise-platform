import React, { useCallback, useEffect, useState } from 'react';
import type { InquiryLifecycle, LifecyclePhase } from '../../domain/inquiryLifecycle';
import { Badge, Steps, type BadgeTone, type StepItem } from '../ui';

/**
 * rc7 "Workflow status & lifecycle" of one inquiry / order: a stage track over the eight phases, who holds it now,
 * and the dated history of every step (from GET /api/inquiry-lifecycle/:id). Opened from the inquiry's Workflow tab
 * and from every sales order / release row ("Workflow").
 */
const STATE_WORD: Record<LifecyclePhase['state'], string> = { done: 'Done', current: 'Now', blocked: 'Stopped', pending: 'Upcoming', skipped: 'Not needed' };
const STATE_TONE: Record<LifecyclePhase['state'], BadgeTone> = { done: 'success', current: 'info', blocked: 'error', pending: 'neutral', skipped: 'neutral' };
const STEP_STATE: Record<LifecyclePhase['state'], StepItem['state']> = { done: 'done', current: 'now', blocked: 'now', pending: 'todo', skipped: 'todo' };

const stamp = (v: string | null) =>
  v ? new Date(v).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

function duration(from: string | null, to: string | null): string | null {
  if (!from) return null;
  const ms = (to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const h = Math.floor(ms / 3_600_000);
  if (h >= 48) return `${Math.round(h / 24)} days`;
  if (h >= 1) return `${h} h`;
  return `${Math.max(1, Math.round(ms / 60_000))} min`;
}

export function InquiryLifecyclePanel({ inquiryId, token, refreshKey = 0 }: { inquiryId: string; token: string | null; refreshKey?: number }) {
  const [data, setData] = useState<InquiryLifecycle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`/api/inquiry-lifecycle/${encodeURIComponent(inquiryId)}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
      setData((body as { lifecycle: InquiryLifecycle }).lifecycle);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lifecycle could not be loaded.');
    }
  }, [inquiryId, token]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (data && open == null) setOpen(data.currentPhase);
  }, [data, open]);

  if (error) return <p className="m-4 rounded-field border border-red-200 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600">{error}</p>;
  if (!data) return <p className="eq-muted p-4">Loading workflow status…</p>;

  const allEvents = data.phases
    .flatMap((p) => p.events.map((e) => ({ ...e, phase: p.title })))
    .sort((a, b) => (a.at < b.at ? 1 : -1));

  return (
    <div className="space-y-4 p-4 sm:p-5" data-testid="inquiry-lifecycle">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="eq-h2">Workflow status &amp; lifecycle</h2>
          <p className="mt-1 text-[14px]">
            <strong>{data.inquiryNumber}</strong> · {data.customerName}
            {data.references.quotation ? ` · ${data.references.quotation}` : ''}
            {data.references.salesOrder ? ` · ${data.references.salesOrder}` : ''}
          </p>
          {data.currentOwner && (
            <p className="text-[13px] text-muted">
              Now with <strong className="text-ink">{data.currentOwner}</strong>
            </p>
          )}
        </div>
        <div className="min-w-[200px]">
          <div className="flex justify-between text-[13px] text-muted">
            <span>Progress</span>
            <strong>{data.progressPercent}%</strong>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-brand-50">
            <div className="h-full rounded-full bg-success-500" style={{ width: `${data.progressPercent}%` }} />
          </div>
          <button type="button" className="eq-link mt-2 text-[13px]" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>

      {/* The eight phases on the shared Steps: press one to read its details below. */}
      <Steps
        label="Lifecycle phases"
        openIndex={open ? data.phases.findIndex((p) => p.key === open) : null}
        onPick={(i) => setOpen(open === data.phases[i].key ? null : data.phases[i].key)}
        items={data.phases.map((p) => ({ title: p.title, state: STEP_STATE[p.state], note: STATE_WORD[p.state] }))}
      />

      {open && (() => {
        const p = data.phases.find((x) => x.key === open);
        if (!p) return null;
        const d = duration(p.startedAt, p.finishedAt);
        return (
          <section className="rounded-panel border border-line p-4" aria-label={`${p.title} details`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="eq-h2 flex flex-wrap items-center gap-2">
                {p.title} <Badge tone={STATE_TONE[p.state]}>{STATE_WORD[p.state]}</Badge>
              </h3>
              <span className="text-[13px] text-muted">
                Owner: <strong className="text-ink">{p.owner}</strong>
                {p.startedAt ? ` · started ${stamp(p.startedAt)}` : ''}
                {p.finishedAt ? ` · finished ${stamp(p.finishedAt)}` : ''}
                {d ? ` · ${p.finishedAt ? 'took' : 'open for'} ${d}` : ''}
              </span>
            </div>
            {p.summary && <p className="mt-1 break-words text-[14px] text-ink">{p.summary}</p>}
            {p.events.length === 0 ? (
              <p className="mt-2 text-[13px] text-muted">Nothing recorded for this phase yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {p.events.map((e, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5 text-[13px]">
                    <span>{e.title}</span>
                    <span className="text-muted">
                      {e.by ? `${e.by} · ` : ''}
                      {stamp(e.at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })()}

      <details className="rounded-panel border border-line">
        <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-semibold text-brand-700">Full history ({allEvents.length} steps)</summary>
        <ul className="divide-y divide-line px-4 pb-3">
          {allEvents.map((e, i) => (
            <li key={i} className="grid gap-x-3 py-2 text-[13px] sm:grid-cols-[160px_130px_minmax(0,1fr)]">
              <span className="text-muted">{stamp(e.at)}</span>
              <span className="font-semibold text-brand-700">{e.phase}</span>
              <span>
                {e.title}
                {e.by ? <span className="text-muted"> · {e.by}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
