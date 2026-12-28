import React from 'react';
import { Eye, MoreHorizontal } from 'lucide-react';
import { Badge } from '../ui';
import type { BadgeTone } from '../ui/Badge';
import type { CustomerInquiryRowAction } from './customerInquiryListPresentation';

/** Small pieces shared by the customer inquiry and quotation register views (split out of CustomerInquiryList.tsx). */
export function IconButton({
  label,
  onClick,
  menuOpen,
  children,
}: {
  label: string;
  onClick: () => void;
  /** Set on a button that opens a menu: whether the menu is open. */
  menuOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-haspopup={menuOpen === undefined ? undefined : 'menu'}
      aria-expanded={menuOpen}
      onClick={onClick}
      className="inline-flex h-9 w-9 items-center justify-center rounded-btn text-brand-500 hover:bg-tint"
    >
      {children}
    </button>
  );
}

const MENU_LABELS: Array<{ action: CustomerInquiryRowAction; label: string }> = [
  { action: 'edit', label: 'Edit' },
  { action: 'continue', label: 'Continue Inquiry' },
  { action: 'copy', label: 'Copy as new draft' },
  { action: 'view_quotation', label: 'View Quotation' },
];

export function RowActions({
  actions,
  open,
  menuRef,
  onView,
  onToggleMenu,
  onAction,
  hideView = false,
}: {
  /** A card already has its View button. */
  hideView?: boolean;
  actions: CustomerInquiryRowAction[];
  open: boolean;
  menuRef?: React.Ref<HTMLDivElement>;
  onView: () => void;
  onToggleMenu: () => void;
  onAction: (action: CustomerInquiryRowAction) => void;
}) {
  const extra: CustomerInquiryRowAction[] = actions.filter((action) => action !== 'view' && action !== 'download_pdf');
  return (
    <div className="relative flex justify-end gap-0.5" ref={menuRef}>
      {!hideView && (
        <IconButton label="View inquiry" onClick={onView}>
          <Eye className="h-4 w-4" />
        </IconButton>
      )}
      {extra.length > 0 && (
        <>
          <IconButton label="More actions" onClick={onToggleMenu} menuOpen={open}>
            <MoreHorizontal className="h-4 w-4" />
          </IconButton>
          {open && (
            <div
              data-row-click="ignore"
              className="absolute end-0 top-10 z-20 min-w-[12rem] rounded-field border border-line-strong bg-white p-1 shadow-[var(--panel-shadow)]"
            >
              {MENU_LABELS.filter((item) => extra.includes(item.action)).map((item) => (
                <button
                  key={item.action}
                  type="button"
                  className="block w-full rounded-field px-3 py-2 text-start text-[13px] font-semibold text-brand-500 hover:bg-tint"
                  onClick={() => onAction(item.action)}
                >
                  {item.label}
                </button>
              ))}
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
      {detail ? <span className="text-[12px] leading-tight text-muted">{detail}</span> : null}
    </span>
  );
}
