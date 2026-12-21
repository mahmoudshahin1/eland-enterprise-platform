import React from 'react';

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical';

const TONE_CLASS: Record<StatusTone, string> = {
  neutral: 'pilot-status-neutral',
  info: 'pilot-status-info',
  success: 'pilot-status-success',
  warning: 'pilot-status-warning',
  critical: 'pilot-status-critical',
};

/** R13-2 (D9): a small, rounded status pill in one of five tones — the same tone names the rest of the app uses. */
export const StatusPill: React.FC<{ tone?: StatusTone; children: React.ReactNode }> = ({ tone = 'neutral', children }) => (
  <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-semibold rounded-full ${TONE_CLASS[tone]}`} data-tone={tone}>
    {children}
  </span>
);
