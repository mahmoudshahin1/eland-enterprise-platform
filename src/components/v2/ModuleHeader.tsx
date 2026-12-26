import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Database } from 'lucide-react';
import { buildModuleSurfaceNav, type ModuleSurfaceNavItem, type ModuleWorkspaceContract } from '../../platform/moduleIa';
import { getModuleById } from '../../platform/moduleRegistry';
import { Badge, PageHeader } from '../ui';
import { StatusChip, V1Bridge } from './v2Parts';

/** Tabs that are links: every surface of a module has its own address. */
function LinkTabs({ label, items, className = '' }: { label: string; items: Array<{ id: string; label: string; path: string; active: boolean }>; className?: string }) {
  return (
    <nav aria-label={label} className={`eq-tabs no-scrollbar flex overflow-x-auto border-b border-line ${className}`}>
      {items.map((item) => (
        <Link key={item.id} to={item.path} aria-current={item.active ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** An address typed with the module in capitals is the same page. */
const useModulePath = () => useLocation().pathname.toLowerCase().replace(/(.)\/+$/, '$1');

function surfaceIsOpen(item: ModuleSurfaceNavItem, pathname: string): boolean {
  return pathname === item.path || (item.surface !== 'workspace' && pathname.startsWith(`${item.path}/`));
}

/** The surfaces of a module, as tabs. */
export function ModuleTabs({ moduleId }: { moduleId: string }) {
  const pathname = useModulePath();
  const mod = getModuleById(moduleId);
  const items = mod ? buildModuleSurfaceNav(mod) : [];
  if (!mod || items.length === 0) return null;
  return (
    <LinkTabs
      label={`${mod.displayName} surfaces`}
      className="mb-5"
      items={items.map((item) => ({ id: item.surface, label: item.label, path: item.path, active: surfaceIsOpen(item, pathname) }))}
    />
  );
}

/** The records under the open surface (Master Data: Cables, Parameters, ...), as a second row of tabs. */
export function SurfaceChildTabs({ moduleId }: { moduleId: string }) {
  const pathname = useModulePath();
  const mod = getModuleById(moduleId);
  const open = mod ? buildModuleSurfaceNav(mod).find((item) => surfaceIsOpen(item, pathname)) : undefined;
  if (!open?.children?.length) return null;
  return <LinkTabs label={`${open.label} of ${mod!.displayName}`} items={open.children.map((child) => ({ id: child.id, label: child.label, path: child.path, active: pathname === child.path }))} />;
}

/** Top of a module page: name, what it is, status, its main steps and its surfaces. */
export function ModuleHeader({ contract, onWorkspace = false }: { contract: ModuleWorkspaceContract; onWorkspace?: boolean }) {
  return (
    <>
      <PageHeader
        title={contract.header.title}
        description={
          <>
            <span className="block max-w-3xl">{contract.summary}</span>
            <span className="mt-2 flex flex-wrap gap-2">
              <StatusChip status={contract.header.status} />
              <Badge>{contract.header.subtitle}</Badge>
            </span>
          </>
        }
        actions={contract.primaryActions.map((action) => {
          if (action.kind === 'v1') return <V1Bridge key={action.id} href={action.href} label={action.label} />;
          const isMaster = action.id === 'open_master';
          const Icon = isMaster ? Database : ArrowRight;
          return (
            <Link key={action.id} to={action.href} className={onWorkspace && !isMaster ? 'eq-btn' : 'eq-btn2'}>
              <Icon className="h-4 w-4" aria-hidden />
              {action.label}
            </Link>
          );
        })}
      />
      <ModuleTabs moduleId={contract.moduleId} />
    </>
  );
}
