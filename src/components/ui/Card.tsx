import React from 'react';
import type { InquiryStage } from '../../domain/inquiryStage';

/**
 * Design-system Card. Its corner radius, padding and shadow come from the panel tokens in
 * src/index.css (--panel-radius, --panel-padding, --panel-shadow), so every card follows them
 * (item 9.3). It fades in with an 8px rise on mount, a clickable card lifts on hover (item 9.4),
 * and a card for an inquiry can carry its stage tint as a top band (item 9.2).
 */
export interface CardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  /** Remove inner body padding (e.g. when embedding a full-bleed table). */
  flushBody?: boolean;
  /** The inquiry stage whose tint runs along the top edge (item 9.2). */
  stage?: InquiryStage | null;
  /** Lift on hover. Defaults to true when the card itself is clickable. */
  interactive?: boolean;
}

export const Card: React.FC<CardProps> = ({
  title,
  subtitle,
  action,
  footer,
  flushBody = false,
  stage,
  interactive,
  className = '',
  children,
  ...props
}) => {
  const lift = interactive ?? Boolean(props.onClick);
  const classes = ['eq-panel', 'eq-panel-in', lift ? 'eq-lift' : '', stage ? 'eq-stage-band' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} data-stage={stage || undefined} {...props}>
      {(title || action) && (
        <div className="px-4 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h3 className="text-sm font-bold text-slate-900 font-display truncate">{title}</h3>}
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={flushBody ? '' : 'eq-panel-pad'}>{children}</div>
      {footer && <div className="px-4 py-3 border-t border-slate-100">{footer}</div>}
    </div>
  );
};
