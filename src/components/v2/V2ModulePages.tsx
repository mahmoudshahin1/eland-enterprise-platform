/**
 * V2 module surface pages — wrap / deep-link existing V1 screens (no rebuild).
 */

import React, { useCallback } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  buildModuleWorkspaceContract,
  isOperationalModule,
  masterEntityLinksForModule,
  MODULE_SURFACE_LABELS,
  type ModuleSurfaceKind,
} from '../../platform/moduleIa';
import { getModuleById } from '../../platform/moduleRegistry';
import { Card, PageHeader, PermissionState } from '../ui';
import { ModuleHeader, ModuleTabs, SurfaceChildTabs } from './ModuleHeader';
import { ModuleWorkspaceView } from './ModuleWorkspace';
import { V2Navigator, WithNavigator } from './V2Navigator';
import { Note, statusWords, V1Bridge } from './v2Parts';
import { AdministrationCustomersPanel } from '../internal/AdministrationCustomersPanel';
import { ErpListPanel } from './ErpListPanel';
import { PlatformFieldMetadataAdmin } from './PlatformFieldMetadataAdmin';
import { CUSTOMER_MASTER_BOUNDARY } from '../../platform/services/customerMasterService';
import { ENGINEERING_MASTER_BOUNDARY } from '../../platform/services/engineeringMasterService';
import { COSTING_MASTER_BOUNDARY } from '../../platform/services/costingMasterService';
import { PRICING_MASTER_BOUNDARY } from '../../platform/services/pricingMasterService';
import { BOM_MASTER_BOUNDARY } from '../../platform/services/bomMasterService';

function authHeaders(token: string | null) {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function SurfaceShell({
  moduleId,
  surface,
  children,
}: {
  moduleId: string;
  surface: ModuleSurfaceKind;
  children?: React.ReactNode;
}) {
  const contract = buildModuleWorkspaceContract(moduleId);
  if (!contract) return <Navigate to="/v2" replace />;
  const availability = getModuleById(moduleId)?.surfaces[surface];
  const surfaceTitle = `${contract.displayName} · ${MODULE_SURFACE_LABELS[surface]}`;
  if (availability === 'N_A' || availability === 'PLANNED') {
    return (
      <>
        <PageHeader title={surfaceTitle} />
        <ModuleTabs moduleId={moduleId} />
        <WithNavigator>
          <Note tone="near" action={contract.v1Entry && <V1Bridge href={contract.v1Entry} label="Open V1 screen" />}>
            <p>Surface status: {availability || 'N_A'}. No fake screen is mounted.</p>
          </Note>
        </WithNavigator>
      </>
    );
  }
  return (
    <>
      <ModuleHeader contract={contract} />
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="eq-h2">{surfaceTitle}</h2>
            <p className="eq-muted mt-0.5">
              Availability {availability} · Module {moduleId}
            </p>
          </div>
          {contract.v1Entry && <V1Bridge href={contract.v1Entry} label="Open full V1 workspace" />}
        </div>
        <SurfaceChildTabs moduleId={moduleId} />
        {children}
        <V2Navigator wide home />
      </div>
    </>
  );
}

function CustomerMasterEmbed({ sub }: { sub: 'customers' | 'users' }) {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const token = jwtToken || (typeof localStorage !== 'undefined' ? localStorage.getItem('jwt_access_token') : null);
  const canView =
    currentUser?.role === 'SYSTEM_ADMIN' ||
    currentUser?.roles?.includes('SYSTEM_ADMIN') ||
    hasPermission('userManagement');

  const api = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(path, {
        ...init,
        headers: { ...authHeaders(token), ...(init?.headers || {}) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }
      return data;
    },
    [token]
  );

  if (!canView) {
    return <PermissionState moduleName="the customer master data" requiredRole="Administration" />;
  }

  return (
    <div className="space-y-4">
      <p className="eq-muted">
        Boundary: {CUSTOMER_MASTER_BOUNDARY.moduleId} owns{' '}
        {CUSTOMER_MASTER_BOUNDARY.entities.join(', ')}. Writes via{' '}
        {CUSTOMER_MASTER_BOUNDARY.writeApiPrefixes.join(', ')}.
      </p>
      <AdministrationCustomersPanel api={api} jwtToken={token} initialSub={sub} />
    </div>
  );
}

function EngineeringMasterIndex() {
  const links = masterEntityLinksForModule('ENGINEERING');
  return (
    <div className="space-y-4">
      <p className="text-[14px]">
        Engineering Master Data organizes Cables, Parameters, BOM, and Drums under Engineering —
        not separate top-level Cable/Drum apps. {ENGINEERING_MASTER_BOUNDARY.invariants[1]}
      </p>
      <ErpListPanel
        title="Engineering master entities"
        rows={links}
        rowKey={(r) => r.entityCode}
        columns={[
          {
            id: 'label',
            header: 'Entity',
            accessor: (r) => (
              <Link to={r.path} className="eq-link">
                {r.label}
              </Link>
            ),
          },
          { id: 'owner', header: 'Owner', accessor: (r) => r.ownerModuleId },
          { id: 'scope', header: 'Scope', accessor: (r) => r.scope },
          {
            id: 'v1',
            header: 'V1',
            accessor: (r) =>
              r.v1Path ? (
                <a href={r.v1Path} className="eq-link">
                  {r.v1Path}
                </a>
              ) : (
                '—'
              ),
          },
        ]}
      />
    </div>
  );
}

function EntityBridgePage({
  moduleId,
  entitySlug,
  title,
  boundaryNote,
  v1Path,
}: {
  moduleId: string;
  entitySlug: string;
  title: string;
  boundaryNote: string;
  v1Path: string;
}) {
  return (
    <SurfaceShell moduleId={moduleId} surface="master">
      <Note title={title} action={<V1Bridge href={v1Path} label={`Open ${title} in V1`} primary />}>
        <p>{boundaryNote}</p>
        <p className="break-words text-[13px] text-muted">
          /v2/modules/{moduleId.toLowerCase()}/master/{entitySlug}
        </p>
      </Note>
    </SurfaceShell>
  );
}

export function V2ModuleWorkspacePage() {
  const { moduleId: raw } = useParams();
  const moduleId = (raw || '').toUpperCase();
  if (!moduleId || !getModuleById(moduleId)) return <Navigate to="/v2" replace />;
  if (!isOperationalModule(moduleId) && getModuleById(moduleId)?.status !== 'FROZEN') {
    // Allow FROZEN operational; block informational-only
    const mod = getModuleById(moduleId);
    if (mod && !mod.navDefault) {
      return (
        <>
          <PageHeader title={mod.displayName} />
          <ModuleTabs moduleId={moduleId} />
          <WithNavigator>
            <Note
              tone="near"
              action={
                <Link to="/v2" className="eq-btn2">
                  Modules
                </Link>
              }
            >
              <p>Module status {statusWords(mod.status)} — informational only; no fake operational workspace.</p>
            </Note>
          </WithNavigator>
        </>
      );
    }
  }
  const contract = buildModuleWorkspaceContract(moduleId);
  if (!contract) return <Navigate to="/v2" replace />;
  return <ModuleWorkspaceView contract={contract} />;
}

export function V2ModuleSurfacePage() {
  const { moduleId: raw, surface: surfaceRaw, entity: entityRaw } = useParams();
  const moduleId = (raw || '').toUpperCase();
  const surface = (surfaceRaw || 'workspace') as ModuleSurfaceKind;
  const entity = (entityRaw || '').toLowerCase();

  if (!getModuleById(moduleId)) return <Navigate to="/v2" replace />;

  // Customer Management → Master Data → Customers / Customer Users
  if (moduleId === 'CUSTOMER' && surface === 'master') {
    if (entity === 'customers' || !entity) {
      return (
        <SurfaceShell moduleId={moduleId} surface="master">
          <CustomerMasterEmbed sub="customers" />
        </SurfaceShell>
      );
    }
    if (entity === 'customer-users') {
      return (
        <SurfaceShell moduleId={moduleId} surface="master">
          <CustomerMasterEmbed sub="users" />
        </SurfaceShell>
      );
    }
  }

  if ((moduleId === 'ENGINEERING' || moduleId === 'CABLE_MASTER') && surface === 'master') {
    if (!entity) {
      return (
        <SurfaceShell moduleId={moduleId} surface="master">
          <EngineeringMasterIndex />
        </SurfaceShell>
      );
    }
    const link = masterEntityLinksForModule('ENGINEERING').find(
      (l) => l.path.endsWith(`/master/${entity}`) || l.entityCode.toLowerCase() === entity
    );
    if (link) {
      return (
        <EntityBridgePage
          moduleId={moduleId}
          entitySlug={entity}
          title={link.label}
          boundaryNote={`Owned by ${link.ownerModuleId}. ${ENGINEERING_MASTER_BOUNDARY.invariants.join(' · ')}`}
          v1Path={link.v1Path || '/internal/master-data'}
        />
      );
    }
  }

  if (moduleId === 'BOM' && surface === 'master') {
    return (
      <EntityBridgePage
        moduleId="BOM"
        entitySlug={entity || 'boms'}
        title={entity === 'conflicts' ? 'Governed BOM / Conflicts' : 'Approved BOM'}
        boundaryNote={BOM_MASTER_BOUNDARY.invariants.join(' · ')}
        v1Path="/internal/technical-office"
      />
    );
  }

  if (moduleId === 'COSTING') {
    if (surface === 'master') {
      return (
        <EntityBridgePage
          moduleId="COSTING"
          entitySlug={entity || 'formulas'}
          title="Costing master"
          boundaryNote={`${COSTING_MASTER_BOUNDARY.freezes.join(' · ')} Writes: ${COSTING_MASTER_BOUNDARY.writeApiPrefixes.join(', ')}`}
          v1Path="/internal/costing"
        />
      );
    }
    return (
      <SurfaceShell moduleId="COSTING" surface={surface}>
        <Note action={<V1Bridge href="/internal/costing" label="Open Costing V1 workspace" primary />}>
          <p>
            Costing IA wraps the existing Costing workspace without business-rule changes. Option B /
            Decision 5 metal semantics remain frozen.
          </p>
        </Note>
      </SurfaceShell>
    );
  }

  if (moduleId === 'PRICING') {
    return (
      <SurfaceShell moduleId="PRICING" surface={surface}>
        <Note action={<V1Bridge href="/internal/quotations" label="Open Inquiry & Quotation (pricing context)" primary />}>
          <p>
            Pricing Engine boundary ({PRICING_MASTER_BOUNDARY.moduleId}) — distinct from Costing.
            Rules UX remains on V1 quotations / technical office pricing queues.
          </p>
        </Note>
      </SurfaceShell>
    );
  }

  if (moduleId === 'INQUIRY_QUOTATION') {
    return (
      <SurfaceShell moduleId="INQUIRY_QUOTATION" surface={surface}>
        <Note action={<V1Bridge href="/internal/quotations" label="Open Sales Quotations V1" primary />}>
          <p>
            Inquiry & Quotation integrated into V2 IA without commercial rule changes. Customer scope
            remains mandatory on all commercial APIs.
          </p>
        </Note>
      </SurfaceShell>
    );
  }

  if (moduleId === 'PLATFORM' && (surface === 'setup' || surface === 'master')) {
    return (
      <SurfaceShell moduleId="PLATFORM" surface={surface}>
        <PlatformFieldMetadataAdmin />
      </SurfaceShell>
    );
  }

  if (moduleId === 'SALES' || moduleId === 'COMMERCIAL') {
    return (
      <SurfaceShell moduleId={moduleId} surface={surface}>
        <Note action={<V1Bridge href="/internal/fulfillment" label="Open Fulfillment V1 (frozen domain)" primary />}>
          <p>
            Phase 1 commercial fulfillment domain is <strong>FROZEN</strong>. V2 exposes IA
            navigation only — no semantic changes to Commitment / SO / Agreement / Release.
          </p>
        </Note>
      </SurfaceShell>
    );
  }

  if (moduleId === 'SECURITY' && surface === 'workspace') {
    return <Navigate to="/v2/security" replace />;
  }

  if (moduleId === 'ADMIN' && surface === 'master') {
    return (
      <SurfaceShell moduleId="ADMIN" surface="master">
        <Note action={<V1Bridge href="/internal/administration" label="Open Administration V1" primary />}>
          <p>Administration users/roles remain on V1 Administration hub.</p>
        </Note>
      </SurfaceShell>
    );
  }

  if (moduleId === 'MASTER_DATA') {
    return (
      <SurfaceShell moduleId="MASTER_DATA" surface={surface}>
        <Note
          action={
            <>
              <V1Bridge href="/internal/master-data" label="Open Master Data Hub V1" primary />
              <Link to="/v2/master-data" className="eq-btn2">
                Ownership matrix
              </Link>
            </>
          }
        >
          <p>
            Shared import / RM reference hub. Domain masters stay owned by Customer / Cable /
            Engineering / BOM / Costing.
          </p>
        </Note>
      </SurfaceShell>
    );
  }

  if (moduleId === 'REPORTING' || moduleId === 'ANALYTICS') {
    return (
      <SurfaceShell moduleId={moduleId} surface={surface}>
        <Note action={<V1Bridge href="/internal/analytics" label="Open Analytics V1" primary />}>
          <p>
            Reports / Dashboards appear only when backed by real whitelist data — no fake ERP
            connectivity tiles.
          </p>
        </Note>
      </SurfaceShell>
    );
  }

  // Generic surface
  return (
    <SurfaceShell moduleId={moduleId} surface={surface}>
      <Card>
        <p className="text-[14px]">
          Use primary actions or V1 bridge for operational work. Workflows expose existing status machines only — no generic workflow engine.
        </p>
      </Card>
    </SurfaceShell>
  );
}
