import React from 'react';
import { INQUIRY_STAGE_LABELS, type InquiryStage } from '../../domain/inquiryStage';

/**
 * Design-system Badge + StatusBadge.
 *
 * `Badge` renders a pill in a semantic tone. `StatusBadge` maps a raw
 * domain status string to a tone using the same heuristics already used by
 * `statusTone` in CostingUiPrimitives, so labeling stays consistent.
 */
export type BadgeTone =
  | 'neutral'
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'brand'
  | 'copper'
  | 'aluminium'
  /** Orange already means Approved; it is used for nothing else. */
  | 'approved';

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  success: 'bg-success-50 text-success-500 border-success-100',
  warning: 'bg-warning-50 text-warning-700 border-warning-100',
  error: 'bg-error-50 text-error-600 border-error-100',
  info: 'bg-info-50 text-info-700 border-info-100',
  brand: 'bg-brand-50 text-brand-600 border-brand-200',
  copper: 'bg-orange-50 text-orange-800 border-orange-200',
  aluminium: 'bg-sky-50 text-sky-800 border-sky-200',
  approved: 'bg-accent-50 text-accent-700 border-accent-200',
};

export interface BadgeProps {
  tone?: BadgeTone;
  className?: string;
  children: React.ReactNode;
}

export const Badge: React.FC<BadgeProps> = ({ tone = 'neutral', className = '', children }) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 border text-[11px] font-semibold ${toneClasses[tone]} ${className}`}
  >
    {children}
  </span>
);

/** Same classification heuristics as CostingUiPrimitives.statusTone. */
export function statusToTone(status?: string): BadgeTone {
  const s = (status || '').toUpperCase();
  if (['ACTIVE', 'APPROVED', 'READY', 'PASS', 'COMPLETED'].some((x) => s.includes(x))) return 'success';
  if (['PENDING', 'DRAFT', 'UNDER_CREATION', 'UNDER_REVIEW', 'SUBMITTED'].some((x) => s.includes(x)))
    return 'warning';
  if (['BLOCKED', 'REJECTED', 'FAILED', 'EXPIRED', 'INACTIVE', 'NOT_READY'].some((x) => s.includes(x)))
    return 'error';
  return 'neutral';
}

export interface StatusBadgeProps {
  status?: string;
  /** Override the displayed label (defaults to the raw status). */
  label?: React.ReactNode;
  className?: string;
  /**
   * Item 9.2 / 9.5: the inquiry stage, shown as a dot in the stage tint before the pill, so a status
   * cell, a card and the dashboard chart read the same colour for the same inquiry.
   */
  stage?: InquiryStage | null;
  /** Item 9.5: show a dot in the status tone before the pill, for status cells with no inquiry stage. */
  dot?: boolean;
}

/** Item 9.2: the stage dot, coloured by the stage tokens in src/index.css. */
export const StageDot: React.FC<{ stage: InquiryStage | null | undefined; className?: string }> = ({
  stage,
  className = '',
}) => (
  <span
    className={`eq-stage-dot ${className}`}
    data-stage={stage || undefined}
    role="img"
    aria-label={stage ? `Stage: ${INQUIRY_STAGE_LABELS[stage]}` : 'No stage'}
    title={stage ? INQUIRY_STAGE_LABELS[stage] : undefined}
  />
);

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, label, className, stage, dot }) => {
  const tone = statusToTone(status);
  const pill = (
    <Badge tone={tone} className={className}>
      {label ?? status ?? '\u2014'}
    </Badge>
  );
  if (stage === undefined && dot) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="eq-status-dot" data-tone={tone} aria-hidden="true" />
        {pill}
      </span>
    );
  }
  if (stage === undefined) return pill;
  return (
    <span className="inline-flex items-center gap-1.5">
      <StageDot stage={stage} />
      {pill}
    </span>
  );
};
