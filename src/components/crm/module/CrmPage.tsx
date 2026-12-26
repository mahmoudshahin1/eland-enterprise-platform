import React from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader, Tabs, type Breadcrumb } from '../../ui';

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
type CrmSection = (typeof CRM_VIEWS)[number][0];
export type CrmView = CrmSection | 'opportunity';

export type CrmNav = {
  go: (view: CrmView, params?: Record<string, string>) => void;
  openOpportunity: (id: string) => void;
  openInquiry?: (inquiryId: string) => void;
};

/** The frame of every CRM page: the path, the title with its actions, the sections, then the page itself. */
export function CrmPage({
  nav,
  section,
  title,
  record,
  description,
  actions,
  children,
}: {
  nav: CrmNav;
  section: CrmSection;
  title: React.ReactNode;
  /** The number of the open record, as the last step of the path. */
  record?: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  const sectionLabel = CRM_VIEWS.find(([id]) => id === section)![1];
  const path: Breadcrumb[] = [{ label: 'Home', onClick: () => navigate('/internal') }];
  if (section === 'dashboard') path.push({ label: 'CRM' });
  else {
    path.push({ label: 'CRM', onClick: () => nav.go('dashboard') });
    path.push(record ? { label: sectionLabel, onClick: () => nav.go(section) } : { label: sectionLabel });
    if (record) path.push({ label: record });
  }
  return (
    <div className="space-y-4">
      <PageHeader breadcrumbs={path} title={title} description={description} actions={actions} className="mb-0" />
      <Tabs label="CRM sections" items={CRM_VIEWS.map(([id, label]) => ({ id, label }))} activeId={section} onChange={(id) => nav.go(id as CrmView)} />
      {children}
    </div>
  );
}
