import React, { useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Database, LayoutGrid, Shield } from 'lucide-react';
import { breadcrumbsForPath, listNavigableModulesByCategory, parseV2ModulePath } from '../../platform/moduleIa';
import { Card } from '../ui';
import { StatusChip, V1InternalLink } from './v2Parts';

/** Where the page stands: every step but the last is a link. */
export function V2Breadcrumbs() {
  const { pathname } = useLocation();
  const crumbs = breadcrumbsForPath(pathname);
  return (
    <nav className="eq-crumbs" aria-label="Breadcrumb">
      {crumbs.map((crumb, i) => (
        <span key={`${crumb.label}-${i}`} className="flex items-center gap-1">
          {i > 0 && <span aria-hidden>/</span>}
          {crumb.path && i < crumbs.length - 1 ? <Link to={crumb.path}>{crumb.label}</Link> : <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{crumb.label}</span>}
        </span>
      ))}
    </nav>
  );
}

const PLACES = [
  { to: '/v2', label: 'Modules', icon: LayoutGrid, isHere: (path: string) => path === '/v2' },
  { to: '/v2/master-data', label: 'Master Data IA', icon: Database, isHere: (path: string) => path.startsWith('/v2/master-data') },
  { to: '/v2/security', label: 'Effective Access', icon: Shield, isHere: (path: string) => path.startsWith('/v2/security') },
];

const linkClass = (here: boolean) => (here ? 'font-semibold text-ink' : 'eq-link');

function ModuleList({ pathname, wide }: { pathname: string; wide: boolean }) {
  const groups = useMemo(() => listNavigableModulesByCategory(), []);
  const parsed = parseV2ModulePath(pathname);
  return (
    <details className="border-t border-line pt-3">
      <summary className="cursor-pointer text-[14px] font-semibold text-brand-500">All modules</summary>
      <div className={`mt-3 grid gap-4 ${wide ? 'sm:grid-cols-2 xl:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-1'}`}>
        {groups.map((group) => (
          <div key={group.category} className="min-w-0">
            <h3 className="text-[12px] font-semibold text-muted">{group.label}</h3>
            <ul className="mt-1 space-y-1.5">
              {group.modules.map((mod) => {
                const entry = mod.workspaceEntry || `/v2/modules/${mod.moduleId.toLowerCase()}`;
                const here = parsed.moduleId === mod.moduleId || (pathname.startsWith(entry) && entry !== '/v2');
                return (
                  <li key={mod.moduleId} className="flex items-center justify-between gap-2 text-[14px]">
                    <Link to={entry} aria-current={here ? 'page' : undefined} className={`min-w-0 truncate ${linkClass(here)}`}>
                      {mod.displayName}
                    </Link>
                    <StatusChip status={mod.status} />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

/**
 * The way between the V2 pages. Beside the page it is a column; `wide` it closes the page as one line. The module list
 * is left out on the page that already shows every module as a card.
 */
export function V2Navigator({ wide = false, modules = true, home = false }: { wide?: boolean; modules?: boolean; home?: boolean }) {
  const { pathname } = useLocation();
  return (
    <Card title="Navigator" action={home ? <V1InternalLink /> : undefined}>
      <nav aria-label="Navigator" className="space-y-3">
        <ul className={wide ? 'flex flex-wrap gap-x-6 gap-y-3' : 'divide-y divide-line'}>
          {PLACES.map(({ to, label, icon: Icon, isHere }) => {
            const here = isHere(pathname);
            return (
              <li key={to} className={wide ? '' : 'py-2.5 first:pt-0 last:pb-0'}>
                <Link to={to} aria-current={here ? 'page' : undefined} className={`flex items-center gap-3 text-[14px] ${linkClass(here)}`}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
        {modules && <ModuleList pathname={pathname} wide={wide} />}
      </nav>
    </Card>
  );
}

/** A page with the navigator beside it; under it on a narrow screen. */
export function WithNavigator({ modules, children }: { modules?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
      <div className="min-w-0 space-y-5">{children}</div>
      <V2Navigator modules={modules} />
    </div>
  );
}
