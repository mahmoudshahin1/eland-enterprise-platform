import React, { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Card } from '../ui/Card';

/**
 * Item 16: the one collapsible section panel of the Technical Office pages (shared Card). Long sections
 * start collapsed; the request page, My work and the design workbench all use it.
 */
export const TechnicalOfficeSection: React.FC<{
  title: string;
  subtitle?: React.ReactNode;
  defaultOpen?: boolean;
  /** Right-aligned controls in the section's title bar (kept clickable when collapsed). */
  action?: React.ReactNode;
  testId?: string;
  /** Opens the section when it turns true (e.g. the BOM editor was opened from elsewhere on the page). */
  forceOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, subtitle, defaultOpen = true, action, testId, forceOpen, children }) => {
  const [open, setOpen] = useState(defaultOpen || Boolean(forceOpen));
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  const bodyId = useId();
  return (
    <Card
      interactive={false}
      flushBody
      data-testid={testId || 'to-section'}
      data-section={title}
      data-open={open ? 'true' : 'false'}
      className="overflow-visible"
    >
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
        >
          {open ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden />
          )}
          <span className="min-w-0">
            <span className="block text-sm font-bold text-slate-900 font-display">{title}</span>
            {subtitle && <span className="mt-0.5 block text-xs text-slate-500">{subtitle}</span>}
          </span>
        </button>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {open && (
        <div id={bodyId} className="border-t border-slate-100 eq-panel-pad">
          {children}
        </div>
      )}
    </Card>
  );
};
