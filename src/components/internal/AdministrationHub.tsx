/**
 * Administration: the page frame. Each section is its own file in ./admin; what they load and keep is in
 * ./admin/useAdministrationData.
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, LayoutDashboard, RefreshCw, Settings, ShieldCheck, UserCog, Users, Workflow, KeyRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { readAccessToken } from '../../auth/tokenStorage';
import { Badge, Button, LoadingState, PageHeader, Tabs, type TabItem } from '../ui';
import { AdministrationCustomersPanel } from './AdministrationCustomersPanel';
import { Failure } from './admin/AdminParts';
import { OrganizationAdmin } from './admin/OrganizationAdmin';
import { OverviewTab, SecurityTab } from './admin/OverviewTab';
import { RolesTab } from './admin/RolesTab';
import { SettingsTab } from './admin/SettingsTab';
import { useAdministrationData } from './admin/useAdministrationData';
import { UsersTab } from './admin/UsersTab';
import { WorkflowAdministrationPanel } from './WorkflowAdministrationPanel';

type AdminTab = 'overview' | 'users' | 'roles' | 'security' | 'customers' | 'customer_users' | 'organization' | 'settings' | 'workflows';

const TABS: Array<TabItem & { id: AdminTab; label: string }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'customers', label: 'Customers', icon: Building2 },
  { id: 'customer_users', label: 'Customer users', icon: UserCog },
  { id: 'organization', label: 'Organization', icon: Users },
  { id: 'roles', label: 'Roles & Permissions', icon: ShieldCheck },
  { id: 'security', label: 'Security summary', icon: KeyRound },
  { id: 'settings', label: 'Platform settings', icon: Settings },
  { id: 'workflows', label: 'Workflow governance', icon: Workflow },
];

export const AdministrationHub: React.FC = () => {
  const navigate = useNavigate();
  const { jwtToken } = useAuth();
  const token = jwtToken || readAccessToken();
  const [tab, setTab] = useState<AdminTab>('overview');
  const admin = useAdministrationData(token);
  const { summary } = admin;

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumbs={[
          { label: 'Home', onClick: () => navigate('/internal') },
          { label: 'Administration', onClick: () => setTab('overview') },
          { label: TABS.find((item) => item.id === tab)!.label },
        ]}
        title="Administration"
        description="Persistent users, hashed passwords, database-backed roles and permissions. Business modules stay governed by their own services."
        actions={
          <>
            <Badge>PLATFORM CONTROL PLANE</Badge>
            <Button variant="secondary" onClick={() => void admin.refreshAll()}>
              <RefreshCw className={`h-4 w-4 ${admin.busy ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </>
        }
      />

      {/* The shared Tabs cannot stand on two lines, and these are nine: the shared tab look, wrapped. */}
      <div role="tablist" aria-label="Administration sections" className="eq-tabs flex flex-wrap border-b border-line">
        {TABS.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      <Failure message={admin.error} />

      {(tab === 'overview' || tab === 'security') && !summary && admin.busy && <LoadingState text="Loading the figures…" />}
      {tab === 'overview' && summary && (
        <OverviewTab
          summary={summary}
          onOpenRoles={() => setTab('roles')}
          onOpenUsers={(status) => {
            admin.users.setStatus(status);
            setTab('users');
          }}
        />
      )}
      {tab === 'users' && <UsersTab token={token} admin={admin} />}
      {(tab === 'customers' || tab === 'customer_users') && (
        <AdministrationCustomersPanel
          api={admin.api}
          jwtToken={token}
          initialSub={tab === 'customer_users' ? 'users' : 'customers'}
          onSubChange={(sub) => setTab(sub === 'users' ? 'customer_users' : 'customers')}
        />
      )}
      {tab === 'organization' && <OrganizationAdmin token={token} />}
      {tab === 'roles' && <RolesTab admin={admin} />}
      {tab === 'security' && summary && <SecurityTab summary={summary} />}
      {tab === 'settings' && <SettingsTab admin={admin} />}
      {tab === 'workflows' && <WorkflowAdministrationPanel token={token} />}
    </div>
  );
};
