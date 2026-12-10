import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Database, Inbox } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { TechnicalOfficeMappingQueue } from '../cable-configurator/v2/components/TechnicalOfficeMappingQueue';
import { TechnicalOfficeBomGovernanceQueue } from '../cable-configurator/v2/components/TechnicalOfficeBomGovernanceQueue';
import { CustomCableQueue } from '../custom-cable/CustomCableQueue';
import { TechnicalOfficeKpiPanel } from '../technical-office/TechnicalOfficeKpiPanel';
import { useOrgMe } from '../technical-office/useOrgMe';
import {
  isTechnicalOfficeEngineerOnly,
  resolveTechnicalOfficeLanding,
  technicalOfficeTabFor,
  type TechnicalOfficeGovernanceTab,
  type TechnicalOfficeTab,
} from '../../domain/technicalOfficeLanding';
import type { CustomCableStatusCounts } from '../../domain/customCableStatusGroups';
import { TeMyWork } from '../technical-office/TeMyWork';
import { TeDesignWorkbench } from '../technical-office/TeDesignWorkbench';
import { TeApprovalRelease } from '../technical-office/TeApprovalRelease';
import { internalPathForTab } from '../../app/shellRoutes';

const TAB_CLASS = (active: boolean) =>
  `px-[14px] py-3 text-[14px] flex items-center gap-2 shrink-0 border-b-[3px] ${
    active ? 'text-[#0050a2] font-bold border-[#f05335]' : 'text-black border-transparent hover:text-[#0050a2]'
  }`;
const ENGINEER_TABS: readonly TechnicalOfficeTab[] = ['my_work', 'design', 'custom_cables'];

/**
 * /internal/technical-office — rc6 five-tab bar:
 * My work · Design workbench · Approval & release · All Requests Queue · Governance & KPIs.
 * Cable master / BOM / raw materials / bulk Excel pre-import / master parameters live in Master Data.
 */
export const TechnicalOffice: React.FC = () => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const navigate = useNavigate();
  const orgMe = useOrgMe(jwtToken);
  const roleCodes = [...(currentUser?.roles || []), currentUser?.role || ''];

  // Deep links (notifications) arrive as ?tab=<tab>&request=<requestId>.
  const [searchParams] = useSearchParams();
  const landing = resolveTechnicalOfficeLanding(searchParams.get('tab'), searchParams.get('request'));
  const landingTab = landing.tab ? technicalOfficeTabFor(landing.tab) : null;
  const [activeTabState, setActiveTab] = useState<TechnicalOfficeTab>(landingTab?.tab ?? 'custom_cables');
  const [governanceTab, setGovernanceTab] = useState<TechnicalOfficeGovernanceTab>(landingTab?.governance ?? 'mapping');
  const engineerOnly = isTechnicalOfficeEngineerOnly(roleCodes, orgMe);
  const activeTab: TechnicalOfficeTab = engineerOnly
    ? ENGINEER_TABS.includes(activeTabState)
      ? activeTabState
      : 'my_work'
    : activeTabState;
  const [teRequestId, setTeRequestId] = useState<string | null>(landing.requestId);
  const [cableCounts, setCableCounts] = useState<CustomCableStatusCounts | null>(null);

  useEffect(() => {
    if (landingTab) {
      setActiveTab(landingTab.tab);
      if (landingTab.governance) setGovernanceTab(landingTab.governance);
    }
    if (landing.requestId) setTeRequestId(landing.requestId);
    // The landing target (tab + request in the URL) is what triggers a re-selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landing.tab, landing.requestId]);

  const openTe = (target: 'design' | 'release' | 'custom_cables', requestId?: string) => {
    if (requestId) setTeRequestId(requestId);
    setActiveTab(target);
  };

  return (
    <div className="space-y-5">
      <section className="bg-white border border-[#ccdcec] px-[22px] py-[18px] flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <span className="block text-[12px] tracking-[0.14em] text-[#3373b5]">TECHNICAL OFFICE · ENGINEERING WORKBENCH</span>
          <h1 className="eq-h1 mt-1">Technical cable requests</h1>
          <p className="mt-1.5 text-[15px] text-black max-w-4xl">
            Take or assign custom cable requests, design the cable and BOM, approve and release to Costing. Notifications open the
            request&apos;s action drawer directly.
          </p>
        </div>
        {!engineerOnly && hasPermission('masterData') && (
          <button type="button" className="eq-btn2" onClick={() => navigate(internalPathForTab('master_data'))}>
            <Database className="h-4 w-4" aria-hidden /> Cable master &amp; imports
          </button>
        )}
      </section>

      <div className="flex items-end bg-white border border-[#ccdcec] overflow-x-auto" role="tablist" aria-label="Technical Office sections">
        <button type="button" role="tab" aria-selected={activeTab === 'my_work'} onClick={() => setActiveTab('my_work')} className={TAB_CLASS(activeTab === 'my_work')}>
          My work
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'design'} onClick={() => setActiveTab('design')} className={TAB_CLASS(activeTab === 'design')}>
          Design workbench
        </button>
        {!engineerOnly && (
          <button type="button" role="tab" aria-selected={activeTab === 'release'} onClick={() => setActiveTab('release')} className={TAB_CLASS(activeTab === 'release')}>
            Approval &amp; release
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'custom_cables'}
          onClick={() => setActiveTab('custom_cables')}
          className={TAB_CLASS(activeTab === 'custom_cables')}
        >
          <Inbox className="h-4 w-4" aria-hidden />
          {engineerOnly ? 'My assigned requests' : `All Requests Queue${cableCounts ? ` (${cableCounts.all})` : ''}`}
          {!engineerOnly && cableCounts && cableCounts.awaitingApproval > 0 && (
            <span className="bg-[#f05335] px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-black">{cableCounts.awaitingApproval} to approve</span>
          )}
        </button>
        {!engineerOnly && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'governance'}
            onClick={() => setActiveTab('governance')}
            className={TAB_CLASS(activeTab === 'governance')}
          >
            Governance &amp; KPIs
          </button>
        )}
      </div>

      {activeTab === 'my_work' && <TeMyWork onOpen={openTe} isSupervisor={!!orgMe?.isSupervisor} />}
      {activeTab === 'design' && (
        <TeDesignWorkbench requestId={teRequestId} onPick={setTeRequestId} onOpenRelease={(id) => openTe('release', id)} />
      )}
      {activeTab === 'release' && !engineerOnly && (
        <TeApprovalRelease requestId={teRequestId} onPick={setTeRequestId} onOpenDesign={(id) => openTe('design', id)} />
      )}

      {/* All requests (Customer → TO → Costing → Sales); a notification deep link opens the request's action drawer. */}
      {activeTab === 'custom_cables' && (
        <CustomCableQueue stage="technical_office"
          focusRequestId={landing.requestId}
          onStatusCounts={setCableCounts}
          onOpenDesign={(id) => openTe('design', id)}
        />
      )}

      {activeTab === 'governance' && !engineerOnly && (
        <section className="space-y-4" aria-label="Governance and KPIs">
          <div role="tablist" aria-label="Governance sections" className="eq-tabs flex flex-wrap bg-white border border-[#ccdcec]">
            <button type="button" role="tab" aria-selected={governanceTab === 'mapping'} onClick={() => setGovernanceTab('mapping')}>
              Engineering mapping
            </button>
            <button type="button" role="tab" aria-selected={governanceTab === 'bom'} onClick={() => setGovernanceTab('bom')}>
              BOM governance
            </button>
            {orgMe?.isSupervisor && (
              <button type="button" role="tab" aria-selected={governanceTab === 'kpi'} onClick={() => setGovernanceTab('kpi')}>
                Ticket KPIs
              </button>
            )}
          </div>
          {governanceTab === 'mapping' && <TechnicalOfficeMappingQueue />}
          {governanceTab === 'bom' && <TechnicalOfficeBomGovernanceQueue />}
          {governanceTab === 'kpi' && orgMe?.isSupervisor && <TechnicalOfficeKpiPanel token={jwtToken} />}
        </section>
      )}
    </div>
  );
};
