import React from 'react';

/** Shared look for the CRM module (Energya square-corner style). */
export const money = (v: number | null | undefined, currency = 'USD') =>
  v == null ? '—' : `${currency} ${Math.round(v).toLocaleString()}`;
export const moneyK = (v: number | null | undefined) => (v == null ? '—' : `USD ${Math.round(v / 1000).toLocaleString()}k`);
export const day = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const dayTime = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const STAGE_COLOR: Record<string, string> = {
  QUALIFYING: '#99b9da',
  TECHNICAL_REVIEW: '#3373b5',
  QUOTING: '#0050a2',
  NEGOTIATION: '#003d7c',
  WON: '#f05335',
  LOST: '#ccdcec',
};

export const field = 'border border-[#99b9da] px-3 py-2 text-sm bg-white text-black min-w-0';
export const lbl = 'flex flex-col gap-1 text-xs text-[#003d7c]';

export function Btn({ kind = 'primary', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'accent' | 'link' }) {
  const k =
    kind === 'primary'
      ? 'bg-[#0050a2] text-white border-[#0050a2] hover:bg-[#3373b5]'
      : kind === 'accent'
        ? 'bg-[#f05335] text-black border-[#f05335]'
        : kind === 'link'
          ? 'border-transparent text-[#0050a2] underline-offset-2 hover:underline px-1'
          : 'bg-white text-[#0050a2] border-[#0050a2] hover:bg-[#eef4fa]';
  return <button type="button" {...p} className={`border px-3 py-2 text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${k} ${className}`} />;
}

export function Card({ title, actions, children, className = '', accent }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; accent?: string }) {
  return (
    <section className={`border border-[#ccdcec] bg-white min-w-0 ${className}`} style={accent ? { borderTop: `4px solid ${accent}` } : undefined}>
      {title || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ccdcec] px-4 py-2.5">
          {title ? <h2 className="text-[13px] font-bold tracking-[0.1em] text-[#0050a2] uppercase">{title}</h2> : <span />}
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Kpi({ label, value, hint, color = '#0050a2', onClick }: { label: string; value: React.ReactNode; hint?: React.ReactNode; color?: string; onClick?: () => void }) {
  const C = onClick ? 'button' : 'div';
  return (
    <C type={onClick ? 'button' : undefined} onClick={onClick} className="border border-[#ccdcec] bg-white p-3 text-left" style={{ borderTop: `4px solid ${color}` }}>
      <span className="block text-xs text-[#3373b5]">{label}</span>
      <span className="block text-2xl text-black">{value}</span>
      {hint ? <span className="block text-xs text-slate-700">{hint}</span> : null}
    </C>
  );
}

export function Chip({ children, bg = '#eef4fa', fg = '#003d7c' }: { children: React.ReactNode; bg?: string; fg?: string }) {
  return (
    <span className="inline-block whitespace-nowrap px-2 py-0.5 text-[11px] font-semibold" style={{ background: bg, color: fg }}>
      {children}
    </span>
  );
}

export function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="border border-red-200 bg-red-50 p-2 text-sm text-red-700">
      {error}
    </p>
  ) : null;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="p-6 text-center text-sm text-slate-600">{children}</p>;
}

export function Bar({ pct, color = '#0050a2' }: { pct: number; color?: string }) {
  return (
    <span className="block h-2 w-full bg-[#eef4fa]">
      <span className="block h-2" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} />
    </span>
  );
}

export const th = 'p-2 text-left text-xs font-semibold text-[#003d7c] bg-[#eef4fa] whitespace-nowrap';
export const td = 'p-2 align-top border-t border-[#ccdcec]';
