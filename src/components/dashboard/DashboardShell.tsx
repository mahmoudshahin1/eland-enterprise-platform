/**
 * The frame every role dashboard shares (item 18): one line with when it was updated and a Refresh
 * button, the error banner, a "needs attention" strip, then the dashboard's own content. Each role
 * fills it from its own data hook.
 */
import React from 'react';
import { AlertOctagon, AlertTriangle, Info, RefreshCw } from 'lucide-react';
import { ErrorState } from '../ui/ErrorState';
import { agoText } from '../quotation-flow/ToFlowModel';

export type AttentionTone = 'critical' | 'warning' | 'info';

export interface AttentionChip {
  key: string;
  label: string;
  detail?: string;
  count: number;
  tone: AttentionTone;
  onPick?: () => void;
}

const TONE: Record<AttentionTone, { icon: React.ComponentType<{ className?: string }>; word: string; box: string; dot: string }> = {
  critical: { icon: AlertOctagon, word: 'Critical', box: 'border-[#dc3c3d] bg-[#fdf1f1]', dot: 'text-[#b42324]' },
  warning: { icon: AlertTriangle, word: 'Warning', box: 'border-[#f2a600] bg-[#fff8e6]', dot: 'text-[#8a5a00]' },
  info: { icon: Info, word: 'For information', box: 'border-[#ccdcec] bg-[#f4f8fc]', dot: 'text-[#0050a2]' },
};

/** Items that need someone now; each opens the list it counts. Nothing to show: a short "all clear" line. */
export const NeedsAttentionStrip: React.FC<{ items: AttentionChip[]; testId?: string }> = ({ items, testId = 'needs-attention' }) => (
  <section aria-label="Needs attention" data-testid={testId}>
    {items.length === 0 ? (
      <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#0050a2]">Nothing needs attention right now.</p>
    ) : (
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => {
          const tone = TONE[item.tone];
          const Icon = tone.icon;
          const body = (
            <>
              <Icon className={`h-4 w-4 shrink-0 ${tone.dot} ${item.tone === 'critical' ? 'eq-attention-dot' : ''}`} aria-hidden />
              <span className="sr-only">{tone.word}: </span>
              <span className="font-semibold tabular-nums text-slate-900">{item.count}</span>
              <span className="text-slate-800">{item.label}</span>
              {item.detail && <span className="hidden text-[12px] text-slate-600 md:inline">· {item.detail}</span>}
            </>
          );
          return (
            <li key={item.key}>
              {item.onPick ? (
                <button type="button" className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-[13px] hover:shadow ${tone.box}`} onClick={item.onPick} data-testid={`attention-${item.key}`}>
                  {body}
                </button>
              ) : (
                <span className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-[13px] ${tone.box}`} data-testid={`attention-${item.key}`}>
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    )}
  </section>
);

export const DashboardShell: React.FC<{
  generatedAt: string | null | undefined;
  nowMs: number;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  /** A short line under "Updated …": how often it refreshes, how days count. */
  note?: string;
  attention?: AttentionChip[] | null;
  actions?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}> = ({ generatedAt, nowMs, loading, error, onRefresh, note, attention, actions, children, testId }) => (
  <div className="space-y-4" data-testid={testId}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-[13px] text-slate-700" aria-live="polite">
        {generatedAt ? <>Updated {agoText(generatedAt, nowMs)}</> : loading ? 'Loading…' : 'Not loaded yet'}
        {note && <span className="ml-2 text-[12px] text-[#3373b5]">{note}</span>}
      </p>
      <div className="flex items-center gap-2">
        {actions}
        <button type="button" className="eq-btn2" onClick={onRefresh} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden /> Refresh
        </button>
      </div>
    </div>
    {error && <ErrorState title="The dashboard could not be loaded" message={error} next="Press Refresh to try again." />}
    {attention && <NeedsAttentionStrip items={attention} />}
    {children}
  </div>
);
