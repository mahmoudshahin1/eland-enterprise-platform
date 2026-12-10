import React, { useCallback, useEffect, useState } from 'react';
import type { InquiryLifecycle, LifecyclePhase } from '../../domain/inquiryLifecycle';

/**
 * rc7 "Workflow status & lifecycle" of one inquiry / order: a stage track over the eight phases, who holds it now,
 * and the dated history of every step (from GET /api/inquiry-lifecycle/:id). Opened from the inquiry's Workflow tab
 * and from every sales order / release row ("Workflow").
 */
const STATE_STYLE: Record<LifecyclePhase['state'], { border: string; bg: string; chip: string; chipFg: string; label: string }> = {
  done: { border: '#0050a2', bg: '#eef4fa', chip: '#0050a2', chipFg: '#fff', label: 'Done' },
  current: { border: '#f05335', bg: '#fff', chip: '#fcddd7', chipFg: '#000', label: 'Now' },
  blocked: { border: '#b93a22', bg: '#fff', chip: '#b93a22', chipFg: '#fff', label: 'Stopped' },
  pending: { border: '#ccdcec', bg: '#fff', chip: '#eef4fa', chipFg: '#003d7c', label: 'Upcoming' },
  skipped: { border: '#ccdcec', bg: '#fafcfe', chip: '#ffffff', chipFg: '#3373b5', label: 'Not needed' },
};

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

  if (error) return <p className="m-4 border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-[13px]">{error}</p>;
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
            <p className="text-[13px] text-[#3373b5]">
              Now with <strong className="text-black">{data.currentOwner}</strong>
            </p>
          )}
        </div>
        <div className="min-w-[200px]">
          <div className="flex justify-between text-[12px] text-[#003d7c]">
            <span>Progress</span>
            <strong>{data.progressPercent}%</strong>
          </div>
          <div className="mt-1 h-2 bg-[#ccdcec]">
            <div className="h-2 bg-[#0050a2]" style={{ width: `${data.progressPercent}%` }} />
          </div>
          <button type="button" className="mt-2 text-[12px] text-[#0050a2] underline" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>

      <ol className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8" aria-label="Lifecycle phases">
        {data.phases.map((p, i) => {
          const st = STATE_STYLE[p.state];
          const on = open === p.key;
          return (
            <li key={p.key}>
              <button
                type="button"
                onClick={() => setOpen(on ? null : p.key)}
                aria-expanded={on}
                className="h-full w-full p-2.5 text-left"
                style={{ border: `${p.state === 'current' || on ? 2 : 1}px solid ${on ? '#0050a2' : st.border}`, background: st.bg }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] text-[#3373b5]">{i + 1}</span>
                  <span className="eq-chip" style={{ background: st.chip, color: st.chipFg, border: p.state === 'skipped' ? '1px dashed #99b9da' : undefined }}>
                    {st.label}
                  </span>
                </div>
                <strong className="mt-1 block text-[13px] text-[#003d7c]">{p.title}</strong>
                <span className="mt-0.5 block text-[11px] leading-snug text-black">{p.summary}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {open && (() => {
        const p = data.phases.find((x) => x.key === open);
        if (!p) return null;
        const d = duration(p.startedAt, p.finishedAt);
        return (
          <section className="border border-[#ccdcec] p-4" aria-label={`${p.title} details`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[16px] font-semibold text-[#0050a2]">{p.title}</h3>
              <span className="text-[12px] text-[#3373b5]">
                Owner: <strong className="text-black">{p.owner}</strong>
                {p.startedAt ? ` · started ${stamp(p.startedAt)}` : ''}
                {p.finishedAt ? ` · finished ${stamp(p.finishedAt)}` : ''}
                {d ? ` · ${p.finishedAt ? 'took' : 'open for'} ${d}` : ''}
              </span>
            </div>
            {p.events.length === 0 ? (
              <p className="mt-2 text-[13px] text-[#3373b5]">Nothing recorded for this phase yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-[#ccdcec]">
                {p.events.map((e, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5 text-[13px]">
                    <span>{e.title}</span>
                    <span className="text-[#3373b5]">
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

      <details className="border border-[#ccdcec]">
        <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-semibold text-[#003d7c]">Full history ({allEvents.length} steps)</summary>
        <ul className="divide-y divide-[#ccdcec] px-4 pb-3">
          {allEvents.map((e, i) => (
            <li key={i} className="grid grid-cols-[150px_120px_minmax(0,1fr)] gap-2 py-1.5 text-[12px]">
              <span className="text-[#3373b5]">{stamp(e.at)}</span>
              <span className="font-semibold text-[#003d7c]">{e.phase}</span>
              <span>
                {e.title}
                {e.by ? <span className="text-[#3373b5]"> · {e.by}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
