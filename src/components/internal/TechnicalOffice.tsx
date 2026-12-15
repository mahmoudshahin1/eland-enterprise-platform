import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Database, Inbox, LayoutDashboard, ShieldAlert, Wrench } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOrgMe } from '../technical-office/useOrgMe';
import { isTechnicalOfficeEngineerOnly } from '../../domain/technicalOfficeLanding';
import { TeDesignWorkbench } from '../technical-office/TeDesignWorkbench';
import { TechnicalOfficeDashboardS1 } from '../technical-office/TechnicalOfficeDashboardS1';
import { TechnicalOfficeDispatchQueueS2 } from '../technical-office/TechnicalOfficeDispatchQueueS2';
import { TechnicalManagerOverviewS5 } from '../technical-office/TechnicalManagerOverviewS5';
import { TechnicalOfficeMyWorkS6 } from '../technical-office/TechnicalOfficeMyWorkS6';
import { internalPathForTab } from '../../app/shellRoutes';

const TAB_CLASS = (active: boolean) =>
  `px-[14px] py-3 text-[14px] flex items-center gap-2 shrink-0 border-b-[3px] ${
    active ? 'text-[#0050a2] font-bold border-[#f05335]' : 'text-black border-transparent hover:text-[#0050a2]'
  }`;

type V3Tab = 'dashboard' | 'queue' | 'overview' | 'my-work' | 'design';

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
  }, [rawTab, rawRequest, engineerOnly, canSeeS5]);

  const selectTab = (next: V3Tab) => {
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  return (
    <div className="space-y-5">
      <section className="bg-white border border-[#ccdcec] px-[22px] py-[18px] flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <span className="block text-[12px] tracking-[0.14em] text-[#3373b5]">
            TECHNICAL OFFICE · {engineerOnly ? 'ENGINEER WORKSPACE' : 'OPERATIONS & DISPATCH'}
          </span>
          <h1 className="eq-h1 mt-1">Technical Office Workspace</h1>
          <p className="mt-1.5 text-[15px] text-black max-w-4xl">
            {engineerOnly
              ? 'View and process custom cable requests assigned or actively delegated to you.'
              : 'Monitor Technical Office SLAs, assign or delegate requests, and manage escalations.'}
          </p>
        </div>
        {!engineerOnly && hasPermission('masterData') && (
          <button type="button" className="eq-btn2" onClick={() => navigate(internalPathForTab('master_data'))}>
            <Database className="h-4 w-4" aria-hidden /> Cable Master &amp; Governance
          </button>
        )}
      </section>

      <div className="flex items-end bg-white border border-[#ccdcec] overflow-x-auto" role="tablist" aria-label="Technical Office sections">
        {!engineerOnly && (
          <button type="button" role="tab" aria-selected={activeTab === 'dashboard'} onClick={() => selectTab('dashboard')} className={TAB_CLASS(activeTab === 'dashboard')}>
            <LayoutDashboard className="h-4 w-4" aria-hidden /> Dashboard (S1)
          </button>
        )}
        {!engineerOnly && (
          <button type="button" role="tab" aria-selected={activeTab === 'queue'} onClick={() => selectTab('queue')} className={TAB_CLASS(activeTab === 'queue')}>
            <Inbox className="h-4 w-4" aria-hidden /> Dispatch Queue (S2)
          </button>
        )}
        {canSeeS5 && (
          <button type="button" role="tab" aria-selected={activeTab === 'overview'} onClick={() => selectTab('overview')} className={TAB_CLASS(activeTab === 'overview')}>
            <ShieldAlert className="h-4 w-4" aria-hidden /> Manager View (S5)
          </button>
        )}
        <button type="button" role="tab" aria-selected={activeTab === 'my-work'} onClick={() => selectTab('my-work')} className={TAB_CLASS(activeTab === 'my-work')}>
          <Wrench className="h-4 w-4" aria-hidden /> My Work (S6)
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'design'} onClick={() => selectTab('design')} className={TAB_CLASS(activeTab === 'design')}>
          Design Workbench
        </button>
      </div>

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
