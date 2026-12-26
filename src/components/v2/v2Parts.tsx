/** Small pieces the V2 pages share. */
import React from 'react';
import { ExternalLink, Home, Info, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { INTERNAL_HOME_PATH } from '../../app/shellRoutes';
import { Badge, type BadgeTone } from '../ui';

const STATUS_TONE: Record<string, BadgeTone> = {
  LIVE: 'success',
  IMPLEMENTED: 'success',
  PARTIAL: 'near',
  FROZEN: 'info',
};

/** The status of a module or a surface in words. */
export function statusWords(status: string): string {
  return status === 'NOT_IMPLEMENTED' ? 'Not available yet' : status;
}

export function StatusChip({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{statusWords(status)}</Badge>;
}

/** Words that explain a page or say why something is not here, with the button to go on. */
export function Note({ title, tone = 'info', action, children }: { title?: React.ReactNode; tone?: 'info' | 'near'; action?: React.ReactNode; children?: React.ReactNode }) {
  const Icon = tone === 'near' ? TriangleAlert : Info;
  return (
    <div className={`flex flex-wrap items-start gap-3 rounded-panel px-[18px] py-4 text-[14px] text-ink ${tone === 'near' ? 'bg-near-tint' : 'bg-tint'}`}>
      <Icon className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${tone === 'near' ? 'text-near' : 'text-brand-500'}`} aria-hidden />
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        {title && <h3 className="font-semibold">{title}</h3>}
        {children}
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/** Opens the current screen that does the work; a full page load, as before. */
export function V1Bridge({ href, label, primary = false }: { href: string; label: string; primary?: boolean }) {
  return (
    <a href={href} className={`${primary ? 'eq-btn' : 'eq-btn2'} max-w-full max-sm:whitespace-normal`}>
      <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
      {label}
    </a>
  );
}

export function V1InternalLink() {
  return (
    <Link to={INTERNAL_HOME_PATH} className="eq-btn2">
      <Home className="h-4 w-4" aria-hidden />
      V1 Internal
    </Link>
  );
}
