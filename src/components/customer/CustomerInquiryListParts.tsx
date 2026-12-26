import React from 'react';
import { Eye, MoreHorizontal } from 'lucide-react';
import { Badge } from '../ui';
import type { BadgeTone } from '../ui/Badge';
import type { CustomerInquiryRowAction } from './customerInquiryListPresentation';

/** Small pieces shared by the customer inquiry and quotation register views (split out of CustomerInquiryList.tsx). */
export function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="h-8 w-8 inline-flex items-center justify-center rounded-btn text-slate-500 hover:bg-brand-50 hover:text-brand-700"
    >
      {children}
    </button>
  );
}

export function RowActions({
  actions,
  open,
  menuRef,
  onView,
  onToggleMenu,
  onAction,
}: {
  actions: CustomerInquiryRowAction[];
  open: boolean;
  menuRef?: React.Ref<HTMLDivElement>;
  onView: () => void;
  onToggleMenu: () => void;
  onAction: (action: CustomerInquiryRowAction) => void;
}) {
  const extra = actions.filter((action) => action !== 'view' && action !== 'download_pdf');
  return (
    <div className="relative flex justify-end gap-0.5" ref={menuRef}>
      <IconButton label="View inquiry" onClick={onView}>
        <Eye className="h-4 w-4" />
      </IconButton>
      {extra.length > 0 && (
        <>
          <IconButton label="More actions" onClick={onToggleMenu}>
            <MoreHorizontal className="h-4 w-4" />
          </IconButton>
          {open && (
            <div data-row-click="ignore" className="absolute end-0 top-9 z-20 min-w-[11rem] rounded-panel border border-slate-200 bg-white py-1 shadow-lg">
              {extra.includes('edit') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('edit')}>
                  Edit
                </button>
              )}
              {extra.includes('continue') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('continue')}>
                  Continue Inquiry
                </button>
              )}
              {extra.includes('copy') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('copy')}>
                  Copy as new draft
                </button>
              )}
              {extra.includes('view_quotation') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('view_quotation')}>
                  View Quotation
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function InquiryStatusBadge({
  label,
  tone,
  detail,
}: {
  label: string;
  tone: BadgeTone;
  detail?: string | null;
}) {
  return (
    <span className="inline-flex flex-col items-start gap-0.5" title={detail ? `${label} · ${detail}` : undefined}>
      <Badge tone={tone}>{label}</Badge>
      {detail ? <span className="text-[10px] leading-tight text-slate-500">{detail}</span> : null}
    </span>
  );
}

export function ExpandField({ label, value, className = '' }: { label: string; value: string; className?: string }) {
  return (
    <div className={className}>
      <p className="text-slate-400">{label}</p>
      <p className="text-slate-800 font-medium mt-0.5">{value}</p>
    </div>
  );
}
