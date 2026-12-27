import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Database } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOrgMe } from '../technical-office/useOrgMe';
import { isTechnicalOfficeEngineerOnly } from '../../domain/technicalOfficeLanding';
import { TechnicalOfficeDashboardS1 } from '../technical-office/TechnicalOfficeDashboardS1';
import { TechnicalOfficeDispatchQueueS2 } from '../technical-office/TechnicalOfficeDispatchQueueS2';
import { TechnicalManagerOverviewS5 } from '../technical-office/TechnicalManagerOverviewS5';
import { TechnicalOfficeMyWorkS6 } from '../technical-office/TechnicalOfficeMyWorkS6';
import { TechnicalOfficeQuotationBox } from '../quotation-flow/TechnicalOfficeQuotationBox';
import { TechnicalOfficeManagerDashboard } from '../quotation-flow/TechnicalOfficeManagerDashboard';
import { TechnicalOfficeIncomingPage } from '../quotation-flow/TechnicalOfficeIncomingPage';
import { SharedBoxTracking } from '../quotation-flow/SharedBoxTracking';
import { SharedBoxPage } from '../quotation-flow/SharedBoxPage';
import { managerLegacyLink, overviewLinkAccess } from '../dashboard/dashboardLinks';
import { flowActorRoles } from '../../domain/quotationFlow';
import {
  canOpenTechnicalOfficeTab,
  initialTechnicalOfficeTab,
  technicalOfficeManagerHomeRedirect,
  technicalOfficeTabPage,
  technicalOfficeTabRedirect,
  technicalOfficeTabs,
  vipRequestBuildPath,
  type TechnicalOfficeTabId,
  type TechnicalOfficeViewer,
} from '../../domain/technicalOfficeTabs';
import { internalPathForTab } from '../../app/shellRoutes';
import { PageHeader } from '../ui/PageHeader';
import { Tabs } from '../ui/Tabs';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { TechnicalOfficePackingData } from './packing/TechnicalOfficePackingData';
import { TechnicalOfficeCableImport } from '../technical-office/cable-import/TechnicalOfficeCableImport';

type V3Tab = TechnicalOfficeTabId;

export const TechnicalOffice: React.FC = () => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const orgMe = useOrgMe(jwtToken);
  const roleCodes = [...(currentUser?.roles || []), currentUser?.role || ''].map((r) => String(r).toUpperCase());
  const engineerOnly = isTechnicalOfficeEngineerOnly(roleCodes, orgMe);
  const isSystemAdmin = roleCodes.includes('SYSTEM_ADMINISTRATOR');
  const isDeptHead = Boolean((currentUser as any)?.isTechnicalOfficeDepartmentHead);
  const canSeeS5 = isSystemAdmin || (roleCodes.includes('TECHNICAL_OFFICE_MANAGER') && isDeptHead);
  // Technical Office path for Sales quotations: every TO role sees the box; the manager (or an admin) his Dashboard and Incoming pages.
  const flowRoles = flowActorRoles({ roles: roleCodes });
  const canSeeQuotationBox = flowRoles.technicalOffice;
  const canSeeLiveDashboard = flowRoles.technicalOfficeManager;
  const viewer: TechnicalOfficeViewer = {
    engineerOnly,
    manager: roleCodes.includes('TECHNICAL_OFFICE_MANAGER') && !isSystemAdmin,
    systemAdmin: isSystemAdmin,
    canSeeManagerView: canSeeS5,
    canSeeQuotationBox,
    canSeeLiveDashboard,
  };
  const can = (tab: V3Tab) => canOpenTechnicalOfficeTab(tab, viewer);

  const rawTab = (searchParams.get('tab') || '').trim();
  const rawRequest = (searchParams.get('request') || '').trim();

  const resolveInitialTab = (): V3Tab => initialTechnicalOfficeTab(rawTab, viewer);

  const [activeTab, setActiveTab] = useState<V3Tab>(resolveInitialTab);

  useEffect(() => {
    setActiveTab(resolveInitialTab());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawTab, engineerOnly, viewer.manager, canSeeS5, canSeeQuotationBox, canSeeLiveDashboard]);

  // Links that name another page redirect (after the hooks, so a link followed while the page is open is safe).
  // Legacy Governance/Request deep links (PLAN.md Section 2B):
  if (rawTab === 'mapping') {
    return <Navigate to="/internal/master-data?tab=engineering-mapping" replace />;
  }
  if (rawTab === 'bom') {
    return <Navigate to="/internal/master-data?tab=bom-governance" replace />;
  }
  // The retired Design Workbench (?tab=design[&request=<id>]) and VIP Custom Cables are pages of their own.
  const pageRedirect = technicalOfficeTabRedirect(rawTab, rawRequest || null);
  if (pageRedirect) return <Navigate to={pageRedirect} replace />;
  if (rawRequest) {
    return <Navigate to={`/internal/technical-office/requests/${encodeURIComponent(rawRequest)}`} replace />;
  }
  // The manager's retired screens (the Assign tab, the Live dashboard and its follow-up pages) open
  // the Dashboard, its follow-up pages or Incoming with the same filters (R3); "Returned to Sales" the
  // Sales list for a reader who may open it.
  const legacy = canSeeLiveDashboard ? managerLegacyLink(searchParams.toString(), overviewLinkAccess(roleCodes, hasPermission).sales) : null;
  if (legacy) return <Navigate to={legacy} replace />;
  // R5: the manager's Dashboard (and its follow-up pages) is on his home page.
  const managerHome = technicalOfficeManagerHomeRedirect(searchParams.toString(), viewer);
  if (managerHome) return <Navigate to={managerHome} replace />;

  // Shared Box and Tracking on a page of its own, for whoever may open Incoming or the box.
  if (searchParams.get('page') === 'shared-box' && (can('incoming') || can('quotations'))) return <SharedBoxPage />;

  const selectTab = (next: V3Tab) => {
    const page = technicalOfficeTabPage(next);
    if (page) {
      navigate(page);
      return;
    }
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  // The manager's Incoming page stands alone, with its own title: the menu holds Home, so no workspace title or tabs.
  const incomingAlone = activeTab === 'incoming' && viewer.manager;

  // The engineer's box is a page of its own in the design: it draws its own title, and the workspace's other pages
  // are in its More menu instead of a tab strip.
  const engineerBox = engineerOnly && activeTab === 'quotations';
  // A follow-up page draws its own title and way back.
  const followUp = activeTab === 'quotations' && ['me', 'team'].includes(searchParams.get('follow') ?? '');
  return (
    <div className="space-y-5">
      {!incomingAlone && !engineerBox && !followUp && (
        <>
      {/* Item 10.1: the shared page skeleton (PageHeader, then the shared tab bar, then the page). */}
      <PageHeader
        className="mb-0"
        breadcrumbs={[
          { label: 'Technical Office' },
          { label: engineerOnly ? 'Engineer workspace' : 'Operations & dispatch' },
        ]}
        title="Technical Office Workspace"
        description={
          engineerOnly
            ? 'View and process custom cable requests assigned or actively delegated to you.'
            : 'Monitor Technical Office SLAs, assign or delegate requests, and manage escalations.'
        }
        actions={
          !engineerOnly && hasPermission('masterData') ? (
            <button type="button" className="eq-btn2" onClick={() => navigate(internalPathForTab('master_data'))}>
              <Database className="h-4 w-4" aria-hidden /> Cable Master &amp; Governance
            </button>
          ) : undefined
        }
      />

      <Tabs
        label="Technical Office sections"
        activeId={activeTab}
        onChange={(id) => selectTab(id as V3Tab)}
        items={technicalOfficeTabs(viewer)}
      />
        </>
      )}

      {/* Administrators and team supervisors keep S1; the manager's Dashboard is its own page (R3). */}
      {activeTab === 'dashboard' && can('dashboard') && <TechnicalOfficeDashboardS1 />}
      {activeTab === 'queue' && can('queue') && <TechnicalOfficeDispatchQueueS2 />}
      {activeTab === 'overview' && can('overview') && <TechnicalManagerOverviewS5 />}
      {activeTab === 'my-work' && can('my-work') && (
        <TechnicalOfficeMyWorkS6 onOpenDesign={(reqId) => navigate(vipRequestBuildPath(reqId))} />
      )}
      {activeTab === 'quotations' && can('quotations') && (
        <TechnicalOfficeQuotationBox
          page={engineerBox ? { links: technicalOfficeTabs(viewer).filter((t) => t.id !== 'quotations'), onOpen: (id) => selectTab(id as V3Tab) } : undefined}
        />
      )}
      {activeTab === 'manager-dashboard' && can('manager-dashboard') && <TechnicalOfficeManagerDashboard />}
      {/* R13-7A: the packing list and the drum and container safety data, to read (engineers) or work on (those who may). */}
      {activeTab === 'packing-data' && can('packing-data') && <TechnicalOfficePackingData />}
      {/* R13-9: the cable import template, the upload and the approval queue. */}
      {activeTab === 'cable-import' && can('cable-import') && <TechnicalOfficeCableImport />}
      {/* A link to other filters opens the page afresh (it reads its filters from the link once). */}
      {activeTab === 'incoming' && can('incoming') && (
        <div className="flex flex-col gap-4 [&>*]:min-w-0">
          <TechnicalOfficeIncomingPage
            key={searchParams.toString()}
            headerActions={
              incomingAlone && can('cable-import') ? (
                // The design's header has Refresh only: the cable import page stays one press away.
                <RowMenu label="More pages">
                  <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => selectTab('cable-import')}>
                    Cable import
                  </button>
                </RowMenu>
              ) : undefined
            }
          />
          {/* R13-3 rule 4: the manager's old Quotations link opens Incoming, so Shared Box and Tracking sit under it (above it on a list a dashboard card counted). */}
          {canSeeLiveDashboard && <SharedBoxTracking />}
        </div>
      )}
    </div>
  );
};
