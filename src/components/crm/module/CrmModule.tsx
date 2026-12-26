import React, { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CrmWorkspace } from '../CrmWorkspace';
import type { CrmNav, CrmView } from './CrmPage';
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

/** Full CRM module: one entry in the staff menu, sections as tabs (CrmPage), state in the URL (?view=…). */
export function CrmModule({ onOpenInquiry }: { onOpenInquiry?: (inquiryId: string) => void }) {
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') || 'dashboard') as CrmView;
  const go = useCallback((v: CrmView, extra?: Record<string, string>) => setParams({ view: v, ...(extra || {}) }), [setParams]);
  const nav: CrmNav = { go, openOpportunity: (id) => go('opportunity', { id }), openInquiry: onOpenInquiry };

  switch (view) {
    case 'leads':
      return <CrmLeadsView nav={nav} />;
    case 'pipeline':
      return <CrmPipelineView nav={nav} />;
    case 'opportunity':
      return <CrmOpportunityView nav={nav} id={params.get('id') || ''} />;
    case 'accounts':
      return <CrmWorkspace nav={nav} />;
    case 'activities':
      return <CrmActivitiesView nav={nav} />;
    case 'projects':
      return <CrmProjectsView nav={nav} />;
    case 'campaigns':
      return <CrmCampaignsView nav={nav} />;
    case 'reports':
      return <CrmReportsView nav={nav} />;
    case 'finance':
      return <CrmFinanceView nav={nav} />;
    case 'settings':
      return <CrmSettingsView nav={nav} />;
    default:
      return <CrmDashboardView nav={nav} />;
  }
}
