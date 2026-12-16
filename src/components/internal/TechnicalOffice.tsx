import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Activity, ClipboardList, Database, Inbox, LayoutDashboard, ShieldAlert, Wrench } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOrgMe } from '../technical-office/useOrgMe';
import { isTechnicalOfficeEngineerOnly } from '../../domain/technicalOfficeLanding';
import { TeDesignWorkbench } from '../technical-office/TeDesignWorkbench';
import { TechnicalOfficeDashboardS1 } from '../technical-office/TechnicalOfficeDashboardS1';
import { TechnicalOfficeDispatchQueueS2 } from '../technical-office/TechnicalOfficeDispatchQueueS2';
import { TechnicalManagerOverviewS5 } from '../technical-office/TechnicalManagerOverviewS5';
import { TechnicalOfficeMyWorkS6 } from '../technical-office/TechnicalOfficeMyWorkS6';
import { TechnicalOfficeQuotationBox } from '../quotation-flow/TechnicalOfficeQuotationBox';
import { TechnicalOfficeLiveDashboard } from '../quotation-flow/TechnicalOfficeLiveDashboard';
import { flowActorRoles } from '../../domain/quotationFlow';
import { internalPathForTab } from '../../app/shellRoutes';
import { PageHeader } from '../ui/PageHeader';
import { Tabs } from '../ui/Tabs';

type V3Tab = 'dashboard' | 'queue' | 'overview' | 'my-work' | 'design' | 'quotations' | 'quotations-live';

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
  // Technical Office path for Sales quotations: every TO role sees the box; the manager (or an admin) the live dashboard.
  const flowRoles = flowActorRoles({ roles: roleCodes });
  const canSeeQuotationBox = flowRoles.technicalOffice;
  const canSeeLiveDashboard = flowRoles.technicalOfficeManager;

  const rawTab = (searchParams.get('tab') || '').trim();
  const rawRequest = (searchParams.get('request') || '').trim();

  // Legacy Governance/Request deep-link redirects (PLAN.md Section 2B)
  if (rawTab === 'mapping') {
    return <Navigate to="/internal/master-data?tab=engineering-mapping" replace />;
  }
  if (rawTab === 'bom') {
    return <Navigate to="/internal/master-data?tab=bom-governance" replace />;
  }
  if (rawRequest && rawTab !== 'design') {
    return <Navigate to={`/internal/technical-office/requests/${encodeURIComponent(rawRequest)}`} replace />;
  }

  const resolveInitialTab = (): V3Tab => {
    if (rawTab === 'quotations' && canSeeQuotationBox) return 'quotations';
    if (rawTab === 'quotations-live' && canSeeLiveDashboard) return 'quotations-live';
    // Landing with no tab asked for: the Technical Office manager opens the live dashboard and an
    // engineer the quotation box. Admins keep the operations dashboard.
    if (!rawTab && !isSystemAdmin) {
      if (roleCodes.includes('TECHNICAL_OFFICE_MANAGER') && canSeeLiveDashboard) return 'quotations-live';
      if (canSeeQuotationBox) return 'quotations';
    }
    if (engineerOnly) return rawTab === 'design' ? 'design' : 'my-work';
    if (rawTab === 'queue' || rawTab === 'custom_cables') return 'queue';
    if (rawTab === 'overview' && canSeeS5) return 'overview';
    if (rawTab === 'my-work' || rawTab === 'my_work') return 'my-work';
    if (rawTab === 'design') return 'design';
    return 'dashboard';
  };

  const [activeTab, setActiveTab] = useState<V3Tab>(resolveInitialTab);
  const [designRequestId, setDesignRequestId] = useState<string | null>(rawRequest || null);

  useEffect(() => {
    setActiveTab(resolveInitialTab());
    if (rawRequest) setDesignRequestId(rawRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawTab, rawRequest, engineerOnly, canSeeS5, canSeeQuotationBox, canSeeLiveDashboard]);

  const selectTab = (next: V3Tab) => {
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  return (
    <div className="space-y-5">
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
        className="eq-panel px-1"
        label="Technical Office sections"
        activeId={activeTab}
        onChange={(id) => selectTab(id as V3Tab)}
        items={[
          ...(!engineerOnly ? [{ id: 'dashboard', label: 'Dashboard (S1)', icon: LayoutDashboard }] : []),
          ...(!engineerOnly ? [{ id: 'queue', label: 'Dispatch Queue (S2)', icon: Inbox }] : []),
          ...(canSeeS5 ? [{ id: 'overview', label: 'Manager View (S5)', icon: ShieldAlert }] : []),
          { id: 'my-work', label: 'My Work (S6)', icon: Wrench },
          { id: 'design', label: 'Design Workbench' },
          ...(canSeeQuotationBox ? [{ id: 'quotations', label: 'Quotation box', icon: ClipboardList }] : []),
          ...(canSeeLiveDashboard ? [{ id: 'quotations-live', label: 'Live dashboard', icon: Activity }] : []),
        ]}
      />

      {activeTab === 'dashboard' && !engineerOnly && <TechnicalOfficeDashboardS1 />}
      {activeTab === 'queue' && !engineerOnly && <TechnicalOfficeDispatchQueueS2 />}
      {activeTab === 'overview' && canSeeS5 && <TechnicalManagerOverviewS5 />}
      {activeTab === 'my-work' && (
        <TechnicalOfficeMyWorkS6
          onOpenDesign={(reqId) => {
            setDesignRequestId(reqId);
            selectTab('design');
          }}
        />
      )}
      {activeTab === 'quotations' && canSeeQuotationBox && <TechnicalOfficeQuotationBox />}
      {activeTab === 'quotations-live' && canSeeLiveDashboard && <TechnicalOfficeLiveDashboard />}
      {activeTab === 'design' && (
        <TeDesignWorkbench
          requestId={designRequestId}
          onPick={setDesignRequestId}
          onOpenRelease={(id) => navigate(`/internal/technical-office/requests/${encodeURIComponent(id)}`)}
        />
      )}
    </div>
  );
};
