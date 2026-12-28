import React from 'react';
import { Check, MoreHorizontal, Search } from 'lucide-react';
import { Badge, Card, FormModal, type BadgeTone } from '../../ui';

/* The costing panels' names for the shared pieces (docs/design/SHAPE_A.md). */

export function CostingBadge({
  tone = 'neutral',
  children,
}: {
  tone?: 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'copper' | 'aluminium';
  children: React.ReactNode;
}) {
  const shared: BadgeTone = tone === 'danger' ? 'error' : tone;
  return <Badge tone={shared}>{children}</Badge>;
}

export function CostingCard({
  title,
  subtitle,
  children,
  action,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card title={title} subtitle={subtitle} action={action} className={className}>
      {children}
    </Card>
  );
}

/** The title the workspace already shows at the top of the page: a panel does not say it again. */
export const CostingPageTitle = React.createContext('');

/** The head of a panel inside the workspace. The path and the page title are the workspace's own. */
export function CostingPageHeader({
  title,
  actions,
}: {
  title: string;
  breadcrumb?: string;
  actions?: React.ReactNode;
}) {
  const shown = React.useContext(CostingPageTitle);
  const repeated = shown === title;
  if (repeated && !actions) return null;
  return (
    <div className={`flex flex-wrap items-center gap-3 mb-4 ${repeated ? 'justify-end' : 'justify-between'}`}>
      {!repeated && <h2 className="eq-h2">{title}</h2>}
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CostingToolbar({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3">
      <div className="flex flex-wrap items-center gap-2 flex-1 basis-[300px] min-w-0">{children}</div>
      {actions && <div className="flex flex-wrap items-center gap-2 ml-auto">{actions}</div>}
    </div>
  );
}

export function CostingLabeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 eq-muted font-semibold">
      {label}
      {children}
    </label>
  );
}

export function CostingSplit({ table, panel }: { table: React.ReactNode; panel?: React.ReactNode }) {
  return (
    <div className="flex flex-col lg:flex-row gap-4 items-start">
      <div className="flex-1 min-w-0 w-full">{table}</div>
      {panel}
    </div>
  );
}

export function CostingSearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative min-w-[220px] flex-1 max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        className="eq-input w-full !pl-9"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

export function CostingBtn({
  variant = 'secondary',
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'accent' }) {
  const look = variant === 'primary' ? 'eq-btn' : variant === 'accent' ? 'eq-btn3' : variant === 'ghost' ? 'eq-btn2 !border-transparent !bg-transparent' : 'eq-btn2';
  return (
    <button type="button" className={`${look} ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

/** stackOnPhone: every cell carries a label, and on a phone each row reads as a card of "name: value" lines. */
export function CostingTable({ children, stackOnPhone = false }: { children: React.ReactNode; stackOnPhone?: boolean }) {
  return (
    <div className={`eq-panel overflow-auto ${stackOnPhone ? 'eq-stack-phone eq-stack-plain max-sm:px-3' : ''}`}>
      <table className={`eq-table min-w-full ${stackOnPhone ? 'max-sm:!block max-sm:[&_td]:!px-0 max-sm:[&_td]:!h-auto' : ''}`}>{children}</table>
    </div>
  );
}

export function CostingTh({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <th scope="col" className={className || undefined}>
      {children}
    </th>
  );
}

export function CostingTd({ children, className = '', title, label }: { children: React.ReactNode; className?: string; title?: string; label?: string }) {
  return <td data-label={label} title={title} className={`text-ink ${className}`.trim()}>{children}</td>;
}

/** A form of the Costing screens: a window in the middle of the page (final design), never a panel beside the table. */
export function CostingWindow({
  title,
  open,
  onClose,
  children,
  footer,
  wide,
}: {
  title: React.ReactNode;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Its groups have two columns of fields. */
  wide?: boolean;
}) {
  return (
    <FormModal title={title} open={open} onClose={onClose} footer={footer} widthClassName={wide ? 'max-w-3xl' : 'max-w-lg'}>
      {children}
    </FormModal>
  );
}

/** One group of a Costing form: what it is about at the start, its fields beside it. */
export function CostingFormGroup({ title, wide, children }: { title: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <h3 className="text-[13px] font-bold text-ink">{title}</h3>
      <div className={`grid content-start gap-3 ${wide ? 'sm:grid-cols-2' : ''}`}>{children}</div>
    </section>
  );
}

/** The two buttons at the foot of a form, in the design's order. */
export function CostingFormButtons({ onSave, onCancel, busy, label = 'Save' }: { onSave: () => void; onCancel: () => void; busy?: boolean; label?: string }) {
  return (
    <>
      <CostingBtn variant="primary" onClick={onSave} disabled={busy}>
        <Check className="h-4 w-4" aria-hidden /> {label}
      </CostingBtn>
      <CostingBtn onClick={onCancel}>Cancel</CostingBtn>
    </>
  );
}

/** A record that is read, not edited: one line per field, its value at the end of the line. */
export function CostingFacts({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="eq-panel eq-panel-pad space-y-2 text-[13px]">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4">
          <dt className="text-muted">{label}</dt>
          <dd className="min-w-0 break-words text-end font-semibold text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What was done to a record, as a line of dots. */
export function CostingTimeline({ title, events }: { title: string; events: Array<{ id: string; what: string; detail: string }> }) {
  return (
    <section className="eq-panel eq-panel-pad">
      <h3 className="mb-2 text-[13px] font-bold text-ink">{title}</h3>
      <ol className="space-y-3 border-s border-line ps-4">
        {events.map((event) => (
          <li key={event.id} className="relative text-[12px]">
            <span className="absolute -start-[21px] top-1 h-2.5 w-2.5 rounded-full bg-brand-500" aria-hidden />
            <p className="font-bold text-ink">{event.what}</p>
            <p className="text-muted">{event.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CostingField({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[13px] font-semibold text-ink">
        {label}
        {required && <span className="text-late"> *</span>}
      </span>
      {children}
      {hint}
    </label>
  );
}

/** Full width unless the caller gives its own. */
const fieldClass = (className = '') => `eq-input ${/(^|\s)w-/.test(className) ? '' : 'w-full'} ${className}`;

export function CostingInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={fieldClass(props.className)} />;
}

export function CostingSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={fieldClass(props.className)} />;
}

export function pricingCategoryHint(category: string) {
  if (category === 'MARKET_METAL_COPPER') {
    return (
      <p className="text-[12px] text-muted">
        ✓ Inquiry Header Copper Price — this material uses the copper price entered on the inquiry header.
      </p>
    );
  }
  if (category === 'MARKET_METAL_ALUMINIUM') {
    return (
      <p className="text-[12px] text-muted">
        ✓ Inquiry Header Aluminium Price — this material uses the aluminium price entered on the inquiry header.
      </p>
    );
  }
  return (
    <p className="text-[12px] text-muted">
      ✓ Raw Material Master Price — approved price from Raw Material Price master.
    </p>
  );
}

export function statusTone(status?: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  const s = (status || '').toUpperCase();
  // Looked for first: "INACTIVE" holds "ACTIVE" and "NOT_READY" holds "READY".
  if (['BLOCKED', 'REJECTED', 'FAILED', 'EXPIRED', 'INACTIVE', 'NOT_READY'].some((x) => s.includes(x))) return 'danger';
  if (['ACTIVE', 'APPROVED', 'READY', 'PASS', 'COMPLETED'].some((x) => s.includes(x))) return 'success';
  if (['PENDING', 'DRAFT', 'UNDER_CREATION', 'UNDER_REVIEW', 'SUBMITTED'].some((x) => s.includes(x))) return 'warning';
  return 'neutral';
}

export function CostingPagination({
  page,
  pageCount,
  total,
  from,
  to,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  from: number;
  to: number;
  onPage: (p: number) => void;
}) {
  if (total === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 mt-3 eq-muted">
      <span>
        Showing {from} to {to} of {total} entries
      </span>
      <div className="flex items-center gap-2">
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className="eq-btn2">
          Previous page
        </button>
        <span className="tabular-nums">Page {page} of {pageCount}</span>
        <button type="button" disabled={page >= pageCount} onClick={() => onPage(page + 1)} className="eq-btn2">
          Next page
        </button>
      </div>
    </div>
  );
}

export function CostingEmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="eq-card py-12 px-4 text-center">
      <p className="eq-h2">{title}</p>
      {hint && <p className="eq-muted mt-1">{hint}</p>}
    </div>
  );
}

export function CostingTableSkeleton({ rows = 5, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="border border-slate-200 rounded-panel bg-white overflow-hidden animate-pulse">
      <div className="h-10 bg-slate-100 border-b border-slate-200" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex gap-3 px-3 py-3 border-b border-slate-100">
          {Array.from({ length: cols }).map((__, j) => (
            <div key={j} className="h-3 bg-slate-100 rounded-field flex-1" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function CostingRowMenu({
  items,
}: {
  items: Array<{ label: string; onClick: () => void; danger?: boolean }>;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="relative inline-block">
      <button
        type="button"
        className="px-1.5 py-0.5 text-slate-500 hover:text-slate-800 rounded-btn hover:bg-slate-100"
        onClick={() => setOpen((v) => !v)}
        aria-label="Actions"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <>
          <button type="button" className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-label="Close menu" />
          <div className="absolute right-0 z-20 mt-1 w-40 bg-white border border-slate-200 rounded-panel shadow-lg py-1 text-xs">
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                className={`w-full text-left px-3 py-1.5 hover:bg-slate-50 ${
                  item.danger ? 'text-red-700' : 'text-slate-700'
                }`}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function CostingOptionBBanner({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-start gap-2.5 rounded-panel bg-tint px-4 py-3 text-[14px] text-ink ${className}`}>
      <span className="font-bold shrink-0">Option B</span>
      <p>
        LME / Base Metal Price Only. Premium, Shipping and Clearance are <strong>not</strong> included in Direct Raw
        Material Cost. Landed reference columns are display-only.
      </p>
    </div>
  );
}

export function CostingKpiCard({
  label,
  value,
  icon: Icon,
  tone = 'blue',
  subtitle,
  breakdown,
}: {
  label: string;
  value: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: 'blue' | 'orange' | 'green' | 'purple' | 'red';
  subtitle?: string;
  breakdown?: React.ReactNode;
}) {
  const tones: Record<string, string> = {
    blue: 'bg-tint text-brand-500',
    orange: 'bg-near-tint text-near',
    green: 'bg-success-50 text-success-700',
    purple: 'bg-brand-50 text-brand-500',
    red: 'bg-late-tint text-late',
  };
  return (
    <div className="eq-card p-4 flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <p className="eq-muted font-semibold leading-tight">{label}</p>
        {Icon && (
          <span className={`h-8 w-8 rounded-chip inline-flex items-center justify-center shrink-0 ${tones[tone]}`} aria-hidden>
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <p className="text-[24px] font-bold text-ink mt-2 leading-none">{value}</p>
      {subtitle && <p className="eq-muted mt-1.5 !text-[12px]">{subtitle}</p>}
      {breakdown}
    </div>
  );
}

export function CostingInfoPanel({
  icon,
  title,
  children,
  tone = 'info',
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  tone?: 'info' | 'success' | 'warning';
}) {
  const tones = {
    info: 'border-blue-100 bg-blue-50/50',
    success: 'border-emerald-100 bg-emerald-50/50',
    warning: 'border-amber-100 bg-amber-50/50',
  };
  return (
    <div className={`rounded-panel border p-4 ${tones[tone]}`}>
      <div className="flex items-center gap-2 mb-2">
        {icon}
        <h4 className="text-sm font-bold text-slate-800">{title}</h4>
      </div>
      <div className="text-xs text-slate-600 leading-relaxed">{children}</div>
    </div>
  );
}

export function gateStatusBadge(status: 'PASS' | 'BLOCKED' | 'WARN' | 'WARNING' | 'FAIL' | 'NOT_VERIFIED' | 'UNSIGNED') {
  if (status === 'PASS') return <CostingBadge tone="success">PASS</CostingBadge>;
  if (status === 'NOT_VERIFIED') return <CostingBadge tone="neutral">Not verified</CostingBadge>;
  if (status === 'UNSIGNED') return <CostingBadge tone="warning">Unsigned</CostingBadge>;
  if (status === 'WARN' || status === 'WARNING') return <CostingBadge tone="warning">WARNING</CostingBadge>;
  return <CostingBadge tone="danger">{status === 'FAIL' ? 'FAIL' : 'BLOCKED'}</CostingBadge>;
}
