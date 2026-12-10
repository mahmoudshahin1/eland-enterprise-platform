import React, { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../ui';
import { CrmWorkspace } from '../CrmWorkspace';
import { CrmDashboardView } from './CrmDashboardView';
import { CrmLeadsView } from './CrmLeadsView';
import { CrmPipelineView } from './CrmPipelineView';
import { CrmOpportunityView } from './CrmOpportunityView';
import { CrmActivitiesView } from './CrmActivitiesView';
import { CrmProjectsView } from './CrmProjectsView';
import { CrmCampaignsView } from './CrmCampaignsView';
import { CrmReportsView } from './CrmReportsView';
import { CrmSettingsView } from './CrmSettingsView';
import { CrmFinanceView } from './CrmFinanceView';

export const CRM_VIEWS = [
  ['dashboard', 'Dashboard'],
  ['leads', 'Leads'],
  ['pipeline', 'Pipeline'],
  ['accounts', 'Accounts & contacts'],
  ['activities', 'Activities'],
  ['projects', 'Projects & tenders'],
  ['campaigns', 'Campaigns'],
  ['reports', 'Reports'],
  ['finance', 'Finance data'],
  ['settings', 'Settings'],
] as const;
export type CrmView = (typeof CRM_VIEWS)[number][0] | 'opportunity';

export type CrmNav = {
  go: (view: CrmView, params?: Record<string, string>) => void;
  openOpportunity: (id: string) => void;
  openInquiry?: (inquiryId: string) => void;
};

/** Full CRM module: one entry in the staff menu, sections as tabs, state in the URL (?view=…). */
export function CrmModule({ onOpenInquiry }: { onOpenInquiry?: (inquiryId: string) => void }) {
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') || 'dashboard') as CrmView;
  const go = useCallback((v: CrmView, extra?: Record<string, string>) => setParams({ view: v, ...(extra || {}) }), [setParams]);
  const nav: CrmNav = { go, openOpportunity: (id) => go('opportunity', { id }), openInquiry: onOpenInquiry };
  const active = view === 'opportunity' ? 'pipeline' : view;

  return (
    <div className="space-y-4">
      <PageHeader title="CRM" description="Leads, opportunities, accounts, activities, projects and campaigns, connected to inquiries, quotations and orders." />
      <nav aria-label="CRM sections" className="flex overflow-x-auto border border-[#ccdcec] bg-white">
        {CRM_VIEWS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => go(id)}
            aria-current={active === id ? 'page' : undefined}
            className={`whitespace-nowrap border-b-[3px] px-4 py-3 text-sm ${active === id ? 'border-[#f05335] font-bold text-[#0050a2]' : 'border-transparent text-black hover:bg-[#eef4fa]'}`}
          >
            {label}
          </button>
        ))}
      </nav>
      {view === 'dashboard' && <CrmDashboardView nav={nav} />}
      {view === 'leads' && <CrmLeadsView nav={nav} />}
      {view === 'pipeline' && <CrmPipelineView nav={nav} />}
      {view === 'opportunity' && <CrmOpportunityView nav={nav} id={params.get('id') || ''} />}
      {view === 'accounts' && <CrmWorkspace onOpenInquiry={onOpenInquiry} />}
      {view === 'activities' && <CrmActivitiesView nav={nav} />}
      {view === 'projects' && <CrmProjectsView nav={nav} />}
      {view === 'campaigns' && <CrmCampaignsView />}
      {view === 'reports' && <CrmReportsView />}
      {view === 'finance' && <CrmFinanceView />}
      {view === 'settings' && <CrmSettingsView />}
    </div>
  );
}
