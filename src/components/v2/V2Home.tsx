import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  Cable,
  Calculator,
  ClipboardList,
  Cpu,
  Database,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  LifeBuoy,
  Shield,
  ShoppingCart,
  Tags,
  Truck,
  UserRound,
  Users,
  Workflow,
} from 'lucide-react';
import { listInformationalModules, listNavigableModulesByCategory, MODULE_CATEGORY_LABELS } from '../../platform/moduleIa';
import type { PlatformModuleDefinition } from '../../platform/moduleRegistry';
import { Badge, Card, Field, Input, PageHeader, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { StatusChip, V1InternalLink } from './v2Parts';
import { WithNavigator } from './V2Navigator';

const MODULE_ICONS: Record<string, React.ElementType> = {
  PLATFORM: LayoutGrid,
  ADMIN: UserRound,
  SECURITY: Shield,
  MASTER_DATA: Database,
  WORKFLOW: Workflow,
  REPORTING: FileText,
  ANALYTICS: BarChart3,
  CUSTOMER: Users,
  SALES: ShoppingCart,
  INQUIRY_QUOTATION: FileSpreadsheet,
  PRICING: Tags,
  COMMERCIAL: ClipboardList,
  ENGINEERING: Cpu,
  CABLE_MASTER: Cable,
  BOM: Boxes,
  COSTING: Calculator,
  LOGISTICS: Truck,
  SUPPORT: LifeBuoy,
};

function ModuleCard({ mod }: { mod: PlatformModuleDefinition }) {
  const Icon = MODULE_ICONS[mod.moduleId] ?? LayoutGrid;
  const facts = [String(mod.catalogNumber).padStart(2, '0'), mod.category, mod.moduleId, mod.workspaceEntry].filter(Boolean);
  return (
    <Link to={mod.workspaceEntry || '/v2'} className="eq-panel eq-panel-in eq-lift eq-panel-pad flex h-full items-start gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1 space-y-1.5">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <b className="font-semibold text-brand-500">{mod.displayName}</b>
          <StatusChip status={mod.status} />
        </span>
        <span className="block break-words text-[13px] text-muted">{facts.join(' · ')}</span>
      </span>
    </Link>
  );
}

function CatalogTable({ modules }: { modules: PlatformModuleDefinition[] }) {
  return (
    <Table>
      <THead>
        <Tr>
          <Th>Module</Th>
          <Th>Status</Th>
        </Tr>
      </THead>
      <TBody>
        {modules.map((mod) => (
          <Tr key={mod.moduleId}>
            <Td>{mod.displayName}</Td>
            <Td>
              <StatusChip status={mod.status} />
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

/** Modules that are only listed: planned, or with no screen yet. */
function CatalogOnly() {
  const modules = useMemo(() => listInformationalModules(), []);
  const areas = [...new Set(modules.map((mod) => MODULE_CATEGORY_LABELS[mod.category]))];
  const areaWords = areas.length > 1 ? `${areas.slice(0, -1).join(', ')} and ${areas[areas.length - 1]}` : areas.join('');
  const half = Math.ceil(modules.length / 2);
  return (
    <section className="space-y-3">
      <div>
        <h2 className="eq-h2">Catalog only (not navigable)</h2>
        <p className="eq-muted mt-0.5">
          {modules.length} modules are planned or not available yet: {areaWords}.
        </p>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <CatalogTable modules={modules.slice(0, half)} />
        <CatalogTable modules={modules.slice(half)} />
      </div>
    </section>
  );
}

/** Every module of the platform, by area. `filter` stays while the person moves between the V2 pages. */
export function V2Home({ filter, onFilter }: { filter: string; onFilter: (text: string) => void }) {
  const groups = useMemo(() => listNavigableModulesByCategory(), []);
  const q = filter.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!q) return groups;
    return groups
      .map((group) => ({ ...group, modules: group.modules.filter((mod) => [mod.displayName, mod.moduleId, mod.category].some((text) => text.toLowerCase().includes(q))) }))
      .filter((group) => group.modules.length > 0);
  }, [groups, q]);

  return (
    <>
      <PageHeader
        title="Module navigator"
        description={
          <>
            Operational modules only (LIVE / PARTIAL / FROZEN). Each module follows Workspace | Master Data | Transactions | Setup | Workflows | Reports | Dashboards. Planned, stub, and
            not-implemented modules stay catalogued — never mounted as fake screens.
            <span className="mt-2 block">
              <Badge tone="info">Energya Quotation V2</Badge>
            </span>
          </>
        }
        actions={<V1InternalLink />}
      />
      <WithNavigator modules={false}>
        <Card>
          <Field label="Search modules…" htmlFor="v2-module-search">
            <Input id="v2-module-search" type="search" value={filter} onChange={(event) => onFilter(event.target.value)} />
          </Field>
        </Card>
        {shown.map((group) => (
          <section key={group.category} className="space-y-3">
            <h2 className="eq-h2">{group.label}</h2>
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {group.modules.map((mod) => (
                <ModuleCard key={mod.moduleId} mod={mod} />
              ))}
            </div>
          </section>
        ))}
        {shown.length === 0 && <p className="eq-muted">No modules match your search.</p>}
        {!q && <CatalogOnly />}
      </WithNavigator>
    </>
  );
}
