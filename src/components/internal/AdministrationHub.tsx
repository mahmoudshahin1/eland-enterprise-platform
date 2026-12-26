import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RegionCoverageBanner } from './RegionCoverageBanner';
import { useAuth } from '../../context/AuthContext';
import { readAccessToken } from '../../auth/tokenStorage';
import {
  ShieldCheck,
  Users,
  Search,
  Plus,
  RefreshCw,
  AlertTriangle,
  LayoutDashboard,
  UserCog,
  Lock,
  UserX,
  KeyRound,
  Settings,
  Workflow,
} from 'lucide-react';
import { AdministrationCustomersPanel } from './AdministrationCustomersPanel';
import { OrganizationAdmin } from './admin/OrganizationAdmin';
import { UserRolesList } from './admin/UserRolesList';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { WorkflowAdministrationPanel } from './WorkflowAdministrationPanel';
import { UserIdentityText } from '../common/UserIdentityText';
import { roleDisplayName } from '../../domain/userProfileView';
import { BusinessRulesPanel, type BusinessRuleRow } from './BusinessRulesPanel';

type AdminTab = 'overview' | 'users' | 'roles' | 'security' | 'customers' | 'customer_users' | 'organization' | 'settings' | 'workflows';

type SafeUser = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  jobTitle?: string;
  department?: string;
  section?: string;
  company?: string;
  reportToUserId?: string | null;
  isTechnicalOfficeDepartmentHead?: boolean;
  isHeadOfSales?: boolean;
  isTechnicalOfficeSectionHead?: boolean;
  customerId?: string;
  userType: string;
  status: string;
  isActive: boolean;
  isLocked: boolean;
  failedLoginAttempts: number;
  lastLoginAt?: string | null;
  roles?: string[];
  role?: string;
};

/** Labels of the Create user form (the keys are what the server expects). */
export const CREATE_USER_FIELD_LABEL: Record<
  'fullName' | 'email' | 'username' | 'password' | 'department' | 'jobTitle' | 'mobile' | 'employeeNumber' | 'customerId',
  string
> = {
  fullName: 'Full name',
  email: 'Email',
  username: 'Username',
  password: 'Initial password (never shown again)',
  department: 'Department',
  jobTitle: 'Job title',
  mobile: 'Mobile',
  employeeNumber: 'Employee number',
  customerId: 'Customer ID (customer accounts only)',
};

/** A role in a picker: its display name; the value stays the role code. */
export function roleOptionLabel(role: { code: string; name?: string | null }): string {
  const name = String(role.name || '').trim();
  return name && name !== role.code ? name : roleDisplayName(role.code);
}

type SafeRole = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  isSystem: boolean;
  userCount: number;
  permissionCount: number;
};

type PermissionRow = { module: string; resource: string; action: string; description: string };
type AdminSettingRow = BusinessRuleRow & { persisted: boolean };

function authHeaders(token: string | null) {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export const AdministrationHub: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken || readAccessToken();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [summary, setSummary] = useState<any>(null);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [totalUsers, setTotalUsers] = useState(0);
  const [skip, setSkip] = useState(0);
  const take = 20;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [roleFilter, setRoleFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [customerFilter, setCustomerFilter] = useState('');
  const [sort, setSort] = useState('createdAt');

  const [roles, setRoles] = useState<SafeRole[]>([]);
  const [catalog, setCatalog] = useState<PermissionRow[]>([]);
  const [selectedRole, setSelectedRole] = useState<string | null>(null);
  const [roleDetail, setRoleDetail] = useState<any>(null);
  const [allowed, setAllowed] = useState<Set<string>>(new Set());
  const [canAssign, setCanAssign] = useState(false);
  const [settings, setSettings] = useState<AdminSettingRow[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<SafeUser | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; onConfirm: () => void } | null>(null);

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    username: '',
    password: '',
    department: '',
    jobTitle: '',
    mobile: '',
    employeeNumber: '',
    customerId: '',
    userType: 'internal',
    roleCodes: ['REPORT_VIEWER'],
  });

  const [roleFormOpen, setRoleFormOpen] = useState(false);
  const [roleForm, setRoleForm] = useState({ code: '', name: '', description: '' });

  const api = useCallback(
    async (path: string, init?: RequestInit) => {
      const activeToken = token || readAccessToken();
      const res = await fetch(path, { ...init, headers: { ...authHeaders(activeToken), ...(init?.headers || {}) } });
      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error('Administration API did not return JSON. Sign in with email and password (JWT), then refresh.');
      }
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    },
    [token]
  );

  const loadSummary = useCallback(async () => {
    if (!token) return;
    const data = await api('/api/admin/security');
    setSummary(data.summary);
  }, [api, token]);

  const loadUsers = useCallback(async () => {
    if (!token) return;
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status !== 'all') params.set('status', status);
    if (roleFilter) params.set('role', roleFilter);
    if (deptFilter) params.set('department', deptFilter);
    if (customerFilter) params.set('customerId', customerFilter);
    if (sort) params.set('sort', sort);
    params.set('skip', String(skip));
    params.set('take', String(take));
    const data = await api(`/api/admin/users?${params.toString()}`);
    setUsers(data.users || []);
    setTotalUsers(data.total || 0);
  }, [api, token, q, status, roleFilter, deptFilter, customerFilter, sort, skip]);

  const loadRoles = useCallback(async () => {
    if (!token) return;
    const data = await api('/api/admin/roles');
    setRoles(data.roles || []);
  }, [api, token]);

  const loadCatalog = useCallback(async () => {
    if (!token) return;
    const data = await api('/api/admin/permissions/matrix');
    setCatalog(data.permissions || []);
    setCanAssign(Boolean(data.canAssign));
  }, [api, token]);

  const loadSettings = useCallback(async () => {
    if (!token) return;
    const data = await api('/api/admin/platform/settings');
    setSettings(data.settings || []);
  }, [api, token]);

  const loadRoleDetail = useCallback(
    async (id: string) => {
      if (!token) return;
      const data = await api(`/api/admin/roles/${id}`);
      setRoleDetail(data.role);
      setAllowed(
        new Set((data.role.permissions || []).map((p: PermissionRow) => `${p.module}:${p.resource}:${p.action}`))
      );
    },
    [api, token]
  );

  const refreshAll = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await Promise.all([loadSummary(), loadUsers(), loadRoles(), loadCatalog(), loadSettings()]);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [loadSummary, loadUsers, loadRoles, loadCatalog, loadSettings]);

  useEffect(() => {
    if (!token) {
      setError('Sign in with email and password so Administration can load live users, roles, and security counts.');
      return;
    }
    refreshAll().catch(() => undefined);
  }, [token, refreshAll]);

  useEffect(() => {
    if (!token) return;
    loadUsers().catch((err) => setError(err.message));
  }, [token, loadUsers]);

  useEffect(() => {
    if (selectedRole) loadRoleDetail(selectedRole).catch((err) => setError(err.message));
  }, [selectedRole, loadRoleDetail]);

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await Promise.all([loadUsers(), loadRoles(), loadSummary()]);
      if (selectedRole) await loadRoleDetail(selectedRole);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const tabs: { id: AdminTab; label: string; icon: React.ElementType }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'customer_users', label: 'Customer users', icon: UserCog },
    { id: 'organization', label: 'Organization', icon: Users },
    { id: 'roles', label: 'Roles & Permissions', icon: ShieldCheck },
    { id: 'security', label: 'Security summary', icon: UserCog },
    { id: 'settings', label: 'Platform settings', icon: Settings },
    { id: 'workflows', label: 'Workflow governance', icon: Workflow },
  ];

  const pageCount = Math.max(1, Math.ceil(totalUsers / take));
  const page = Math.floor(skip / take) + 1;

  const groupedCatalog = useMemo(() => {
    const map = new Map<string, PermissionRow[]>();
    for (const row of catalog) {
      const key = row.module;
      map.set(key, [...(map.get(key) || []), row]);
    }
    return [...map.entries()];
  }, [catalog]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-line px-[22px] py-[18px] flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:items-end">
        <div>
          <span className="block text-[12px] text-muted">
            PLATFORM CONTROL PLANE
          </span>
          <h1 className="eq-h1 mt-1">Administration</h1>
          <p className="text-[15px] text-ink mt-1.5 max-w-4xl">
            Persistent users, hashed passwords, database-backed roles and permissions. Business modules stay governed by their own services.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => refreshAll()}
            className="eq-btn2"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-wrap bg-white border border-line" role="tablist" aria-label="Administration sections">
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`px-[14px] py-3 text-[14px] flex items-center gap-2 border-b-[3px] ${
                tab === item.id ? 'border-accent-500 text-brand-500 font-bold' : 'border-transparent text-ink hover:text-brand-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-panel border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm font-semibold flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {(tab === 'overview' || tab === 'security') && summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'Active users', value: summary.activeUsers, icon: Users },
            { label: 'Locked users', value: summary.lockedUsers, icon: Lock },
            { label: 'Inactive users', value: summary.inactiveUsers, icon: UserX },
            { label: 'Failed logins', value: summary.failedLoginAttempts, icon: AlertTriangle },
            { label: 'Roles', value: summary.roleCount, icon: ShieldCheck },
            { label: 'Permissions', value: summary.permissionCount, icon: KeyRound },
          ].map((card) => (
            <DashboardStatCard
              key={card.label}
              icon={card.icon}
              label={card.label}
              value={card.value ?? '—'}
            />
          ))}
        </div>
      )}

      {tab === 'overview' && summary && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white rounded-panel border border-slate-200 p-4">
            <h2 className="font-extrabold text-sm mb-3">Recent logins</h2>
            <ul className="space-y-2 text-xs">
              {(summary.recentLogins || []).length === 0 && <li className="text-slate-500">No logins recorded yet.</li>}
              {(summary.recentLogins || []).map((u: any) => (
                <li key={u.id} className="flex justify-between gap-2">
                  <span className="font-semibold">{u.fullName}</span>
                  <span className="text-slate-500">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—'}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-white rounded-panel border border-slate-200 p-4">
            <h2 className="font-extrabold text-sm mb-3">Recent administrative actions</h2>
            <ul className="space-y-2 text-xs">
              {(summary.recentAdminActions || []).length === 0 && <li className="text-slate-500">No administrative actions yet.</li>}
              {(summary.recentAdminActions || []).map((a: any) => (
                <li key={a.id} className="flex justify-between gap-2">
                  <span className="font-semibold">{a.action}</span>
                  <span className="text-slate-500">{a.entityId}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {tab === 'security' && summary && (
        <div className="bg-white rounded-panel border border-slate-200 p-4 text-xs space-y-2">
          <p className="font-bold">Figures above are counted from PostgreSQL (`UserAccount`, `Role`, `Permission`, `AuditEvent`). Nothing is fabricated.</p>
          <p className="text-slate-500">Passwords are stored as bcrypt hashes only. Reset uses a hashed ticket; the plaintext token is never written to AuditEvent.</p>
        </div>
      )}

      {tab === 'settings' && (
        <div className="space-y-3">
          <BusinessRulesPanel api={api} rules={settings.filter((s) => s.rule)} onRulesChanged={loadSettings} />
          <div className="bg-white rounded-panel border border-slate-200 p-4">
            <h2 className="text-sm font-extrabold">Technical settings</h2>
            <p className="text-xs text-slate-500 mt-1">Validated settings are stored in PostgreSQL and every change is audited.</p>
          </div>
          {settings.filter((s) => !s.rule).map((setting) => {
            const isBoolean = typeof setting.valueJson === 'boolean';
            const value = setting.valueJson as boolean | number;
            return (
              <div key={setting.key} className="bg-white rounded-panel border border-slate-200 p-4 flex flex-wrap items-center gap-3">
                <div className="min-w-[280px] flex-1">
                  <p className="text-xs font-extrabold">{setting.key}</p>
                  <p className="text-[11px] text-slate-500">{setting.persisted ? 'Persisted override' : 'Default value'}</p>
                </div>
                {isBoolean ? (
                  <label className="text-xs font-semibold flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(value)}
                      onChange={(e) => void runAction(async () => { await api(`/api/admin/platform/settings/${encodeURIComponent(setting.key)}`, { method: 'PUT', body: JSON.stringify({ value: e.target.checked }) }); })}
                    />
                    {value ? 'Enabled' : 'Disabled'}
                  </label>
                ) : (
                  <input
                    type="number"
                    value={Number(value)}
                    min={0}
                    onChange={(e) => setSettings((rows) => rows.map((row) => row.key === setting.key ? { ...row, valueJson: Number(e.target.value) } : row))}
                    onBlur={(e) => void runAction(async () => { await api(`/api/admin/platform/settings/${encodeURIComponent(setting.key)}`, { method: 'PUT', body: JSON.stringify({ value: Number(e.target.value) }) }); })}
                    className="w-48 rounded-field border border-slate-300 px-2 py-1 text-xs"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'workflows' && <WorkflowAdministrationPanel token={token} />}

      {tab === 'organization' && <OrganizationAdmin token={token} />}

      {(tab === 'customers' || tab === 'customer_users') && (
        <AdministrationCustomersPanel api={api} jwtToken={token} initialSub={tab === 'customer_users' ? 'users' : 'customers'} />
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <RegionCoverageBanner token={token} reloadKey={users.filter((u) => (u as { isActive?: boolean }).isActive !== false).length} />
          <div className="bg-white rounded-panel border border-slate-200 p-4 flex flex-wrap gap-2 items-center">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                value={q}
                onChange={(e) => {
                  setSkip(0);
                  setQ(e.target.value);
                }}
                placeholder="Search name, email, department"
                className="bg-slate-50 border border-slate-300 rounded-field pl-9 pr-3 py-1.5 text-xs font-semibold w-56"
              />
            </div>
            <select value={status} onChange={(e) => { setSkip(0); setStatus(e.target.value); }} className="rounded-field border px-3 py-1.5 text-xs font-bold">
              <option value="all">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="LOCKED">Locked</option>
            </select>
            <input value={roleFilter} onChange={(e) => { setSkip(0); setRoleFilter(e.target.value); }} placeholder="Role code" className="rounded-field border px-3 py-1.5 text-xs w-36" />
            <input value={deptFilter} onChange={(e) => { setSkip(0); setDeptFilter(e.target.value); }} placeholder="Department" className="rounded-field border px-3 py-1.5 text-xs w-36" />
            <input value={customerFilter} onChange={(e) => { setSkip(0); setCustomerFilter(e.target.value); }} placeholder="Customer id" className="rounded-field border px-3 py-1.5 text-xs w-36" />
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-field border px-3 py-1.5 text-xs font-bold">
              <option value="createdAt">Newest</option>
              <option value="fullName">Name</option>
              <option value="email">Email</option>
              <option value="lastLoginAt">Last login</option>
            </select>
            <button onClick={() => setCreateOpen(true)} className="ml-auto px-3 py-2 rounded-btn bg-brand-500 text-white text-xs font-extrabold flex items-center gap-1">
              <Plus className="h-4 w-4" /> Create
            </button>
          </div>

          <div className="md:hidden space-y-3">
            {users.length === 0 && (
              <div className="bg-white border border-slate-200 p-6 text-center text-xs text-slate-500">
                {busy ? 'Loading users…' : 'No users match the current filters.'}
              </div>
            )}
            {users.map((u) => (
              <div key={`m-${u.id}`} className="bg-white border border-slate-200 p-3 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <UserIdentityText fullName={u.fullName} role={u.roles?.[0] || u.role} jobTitle={u.jobTitle} />
                  <span className="px-2 py-0.5 border border-slate-200 text-[11px]">{u.status}</span>
                </div>
                <div className="text-slate-600 break-all">{u.email}</div>
                <div className="text-slate-600">
                  {u.department || '—'}{u.section ? ` / ${u.section}` : ''}{u.isTechnicalOfficeDepartmentHead ? ' · TO Dept Head' : ''}{u.isHeadOfSales ? ' · Head of Sales' : ''}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button className="underline" onClick={() => setEditUser(u)}>Edit</button>
                  <button className="underline" onClick={() => setConfirm({ title: u.isActive ? 'Deactivate user' : 'Activate user', body: `${u.email} will be ${u.isActive ? 'prevented from signing in' : 'allowed to sign in'}.`, onConfirm: () => runAction(async () => { await api(`/api/admin/users/${u.id}/${u.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }); }) })}>
                    {u.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto bg-white rounded-panel border border-slate-200">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-left">
                <tr>
                  {['Name', 'Email', 'Department / Section', 'Customer', 'Roles', 'Status', 'Last login', 'Actions'].map((h) => (
                    <th key={h} className="px-3 py-2 font-extrabold text-slate-600">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {users.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                      {busy ? 'Loading users…' : 'No users match the current filters.'}
                    </td>
                  </tr>
                )}
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <UserIdentityText fullName={u.fullName} role={u.roles?.[0] || u.role} jobTitle={u.jobTitle} />
                    </td>
                    <td className="px-3 py-2">{u.email}</td>
                    <td className="px-3 py-2">
                      {u.department || '—'}
                      {u.section ? ` / ${u.section}` : ''}
                      {u.isTechnicalOfficeDepartmentHead && (
                        <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-blue-50 border border-blue-200 text-blue-800 font-bold">
                          TO Head
                        </span>
                      )}
                      {u.isTechnicalOfficeSectionHead && (
                        <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-blue-50 border border-blue-200 text-blue-800 font-bold" data-testid="section-head-badge">
                          TO Section Head
                        </span>
                      )}
                      {u.isHeadOfSales && (
                        <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                          Head of Sales
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{u.customerId || '—'}</td>
                    <td className="px-3 py-2">{(u.roles || []).join(', ') || u.role || '—'}</td>
                    <td className="px-3 py-2">{u.status}</td>
                    <td className="px-3 py-2">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</td>
                    <td className="px-3 py-2 whitespace-nowrap space-x-1">
                      <button className="underline" onClick={() => setEditUser(u)}>Edit</button>
                      <button className="underline" onClick={() => setConfirm({ title: u.isActive ? 'Deactivate user' : 'Activate user', body: `${u.email} will be ${u.isActive ? 'prevented from signing in' : 'allowed to sign in'}.`, onConfirm: () => runAction(async () => { await api(`/api/admin/users/${u.id}/${u.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }); }) })}>
                        {u.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <button className="underline" onClick={() => setConfirm({ title: u.isLocked ? 'Unlock user' : 'Lock user', body: `${u.email} will be ${u.isLocked ? 'unlocked' : 'locked'}.`, onConfirm: () => runAction(async () => { await api(`/api/admin/users/${u.id}/${u.isLocked ? 'unlock' : 'lock'}`, { method: 'POST' }); }) })}>
                        {u.isLocked ? 'Unlock' : 'Lock'}
                      </button>
                      <button className="underline" onClick={() => setConfirm({ title: 'Issue password reset', body: 'This user gets a one-time code by e-mail to choose a new password. If this server does not send e-mail, the code is shown to you once, to hand over.', onConfirm: () => runAction(async () => { const r = await api(`/api/admin/users/${u.id}/reset-password`, { method: 'POST' }); alert(r.emailed ? 'The code was sent to this user by e-mail. It works for 60 minutes.' : r.resetToken ? `This server does not send e-mail yet. Give this one-time code to the user (it is shown once and works for 60 minutes). They enter it under "Forgot password", "I already have a code".\n\n${r.resetToken}` : 'The code could not be sent: this account is closed. Activate it first.'); }) })}>
                        Reset password
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span>{totalUsers} users</span>
            <div className="flex gap-2">
              <button disabled={page <= 1} onClick={() => setSkip(Math.max(0, skip - take))} className="px-3 py-1 rounded-btn border disabled:opacity-40">Previous</button>
              <span>Page {page} / {pageCount}</span>
              <button disabled={page >= pageCount} onClick={() => setSkip(skip + take)} className="px-3 py-1 rounded-btn border disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="grid lg:grid-cols-3 gap-4">
          <div className="lg:col-span-1 bg-white rounded-panel border border-slate-200 p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-extrabold text-sm">Roles</h2>
              <button onClick={() => setRoleFormOpen(true)} className="text-xs font-bold text-red-600">Create role</button>
            </div>
            <ul className="space-y-2 text-xs">
              {roles.map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => setSelectedRole(r.id)}
                    className={`w-full text-left rounded-field px-3 py-2 border ${selectedRole === r.id ? 'border-red-500 bg-red-50' : 'border-slate-200'}`}
                  >
                    <div className="font-bold">{r.name}</div>
                    <div className="text-slate-500">{r.code} · {r.isActive ? 'Active' : 'Inactive'} · {r.userCount} users · {r.permissionCount} perms</div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="lg:col-span-2 bg-white rounded-panel border border-slate-200 p-4">
            {!roleDetail && <p className="text-sm text-slate-500">Select a role to view the permission matrix.</p>}
            {roleDetail && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-extrabold">{roleDetail.name}</h2>
                    <p className="text-xs text-slate-500">{roleDetail.description}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      className="text-xs underline"
                      onClick={() =>
                        setConfirm({
                          title: roleDetail.isActive ? 'Deactivate role' : 'Activate role',
                          body: 'Roles referenced by users are deactivated, not deleted.',
                          onConfirm: () =>
                            runAction(async () => {
                              await api(`/api/admin/roles/${roleDetail.id}/${roleDetail.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' });
                            }),
                        })
                      }
                    >
                      {roleDetail.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                    {canAssign && (
                      <button
                        className="px-3 py-1.5 rounded-btn bg-brand-500 text-white text-xs font-bold"
                        onClick={() =>
                          runAction(async () => {
                            await api(`/api/admin/roles/${roleDetail.id}/permissions`, {
                              method: 'PUT',
                              body: JSON.stringify({
                                permissions: [...allowed].map((code) => {
                                  const [module, resource, action] = code.split(':');
                                  return { module, resource, action };
                                }),
                              }),
                            });
                          })
                        }
                      >
                        Save permissions
                      </button>
                    )}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr className="text-left text-slate-500">
                        <th className="py-1">Module</th>
                        <th>Resource</th>
                        <th>Action</th>
                        <th>Allowed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupedCatalog.flatMap(([, rows]) =>
                        rows.map((p) => {
                          const code = `${p.module}:${p.resource}:${p.action}`;
                          return (
                            <tr key={code} className="border-t border-slate-100">
                              <td className="py-1 font-semibold">{p.module}</td>
                              <td>{p.resource}</td>
                              <td>{p.action}</td>
                              <td>
                                <input
                                  type="checkbox"
                                  disabled={!canAssign}
                                  checked={allowed.has(code)}
                                  onChange={() => {
                                    const next = new Set(allowed);
                                    if (next.has(code)) next.delete(code);
                                    else next.add(code);
                                    setAllowed(next);
                                  }}
                                />
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h3 className="font-bold text-xs mb-1">Users with this role</h3>
                  <ul className="text-xs space-y-1">
                    {(roleDetail.users || []).length === 0 && <li className="text-slate-500">None assigned.</li>}
                    {(roleDetail.users || []).map((u: any) => (
                      <li key={u.id}>{u.fullName} · {u.email}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {createOpen && (
        <Modal title="Create user" onClose={() => setCreateOpen(false)}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {(['fullName', 'email', 'username', 'password', 'department', 'jobTitle', 'mobile', 'employeeNumber', 'customerId'] as const).map((key) => (
              <label key={key} className="flex flex-col gap-1 font-semibold">
                {CREATE_USER_FIELD_LABEL[key]}
                <input
                  type={key === 'password' ? 'password' : 'text'}
                  className="border rounded-field px-2 py-1.5"
                  value={(form as any)[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </label>
            ))}
            <label className="flex flex-col gap-1 font-semibold">
              Type
              <select className="border rounded-field px-2 py-1.5" value={form.userType} onChange={(e) => setForm({ ...form, userType: e.target.value })}>
                <option value="internal">Internal (staff)</option>
                <option value="customer">Customer</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 font-semibold">
              Role
              <select className="border rounded-field px-2 py-1.5" value={form.roleCodes[0]} onChange={(e) => setForm({ ...form, roleCodes: [e.target.value] })}>
                {roles.map((r) => (
                  <option key={r.code} value={r.code}>{roleOptionLabel(r)}</option>
                ))}
              </select>
            </label>
          </div>
          <button
            className="mt-4 w-full bg-brand-500 text-white rounded-btn py-2 text-xs font-extrabold"
            onClick={() =>
              runAction(async () => {
                await api('/api/admin/users', { method: 'POST', body: JSON.stringify(form) });
                setCreateOpen(false);
              })
            }
          >
            Create user
          </button>
        </Modal>
      )}

      {editUser && (
        <Modal title={`Edit ${editUser.fullName}`} onClose={() => setEditUser(null)}>
          <EditUserForm
            user={editUser}
            users={users}
            roles={roles}
            onRemoveRole={async (code) => {
              await api(`/api/admin/users/${editUser.id}/roles/${encodeURIComponent(code)}`, { method: 'DELETE' });
              setEditUser((prev) => (prev ? { ...prev, roles: (prev.roles || []).filter((r) => r !== code) } : prev));
              await Promise.all([loadUsers(), loadRoles(), loadSummary()]);
            }}
            onSave={(payload, roleCode) =>
              runAction(async () => {
                await api(`/api/admin/users/${editUser.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
                if (roleCode && !(editUser.roles || []).includes(roleCode)) {
                  await api(`/api/admin/users/${editUser.id}/roles`, { method: 'POST', body: JSON.stringify({ roleCode }) });
                }
                setEditUser(null);
              })
            }
          />
        </Modal>
      )}

      {roleFormOpen && (
        <Modal title="Create role" onClose={() => setRoleFormOpen(false)}>
          <div className="space-y-2 text-xs">
            <input className="border rounded-field px-2 py-1.5 w-full" placeholder="CODE" value={roleForm.code} onChange={(e) => setRoleForm({ ...roleForm, code: e.target.value })} />
            <input className="border rounded-field px-2 py-1.5 w-full" placeholder="Name" value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} />
            <textarea className="border rounded-field px-2 py-1.5 w-full" placeholder="Description" value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} />
            <button
              className="w-full bg-brand-500 text-white rounded-btn py-2 font-extrabold"
              onClick={() =>
                runAction(async () => {
                  await api('/api/admin/roles', { method: 'POST', body: JSON.stringify(roleForm) });
                  setRoleFormOpen(false);
                })
              }
            >
              Create
            </button>
          </div>
        </Modal>
      )}

      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(null)}>
          <p className="text-sm text-slate-600 mb-4">{confirm.body}</p>
          <div className="flex justify-end gap-2">
            <button className="px-3 py-1.5 rounded-btn border text-xs" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="px-3 py-1.5 rounded-btn bg-red-600 text-white text-xs font-bold" onClick={confirm.onConfirm}>Confirm</button>
          </div>
        </Modal>
      )}
    </div>
  );
};

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-brand-900/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-panel max-w-lg w-full p-5">
        <div className="flex justify-between items-center mb-3">
          <h3 className="font-extrabold">{title}</h3>
          <button onClick={onClose} className="text-slate-400">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function EditUserForm({
  user,
  users,
  roles,
  onSave,
  onRemoveRole,
}: {
  user: SafeUser;
  users: SafeUser[];
  roles: SafeRole[];
  onSave: (payload: Record<string, unknown>, roleCode?: string) => void;
  onRemoveRole: (roleCode: string) => Promise<void>;
}) {
  const [fullName, setFullName] = useState(user.fullName);
  const [department, setDepartment] = useState(user.department || '');
  const [section, setSection] = useState(user.section || '');
  const [company, setCompany] = useState(user.company || '');
  const [reportToUserId, setReportToUserId] = useState(user.reportToUserId || '');
  const [isDeptHead, setIsDeptHead] = useState(Boolean(user.isTechnicalOfficeDepartmentHead));
  const [isHeadOfSales, setIsHeadOfSales] = useState(Boolean(user.isHeadOfSales));
  const [isSectionHead, setIsSectionHead] = useState(Boolean(user.isTechnicalOfficeSectionHead));
  const [customerId, setCustomerId] = useState(user.customerId || '');
  const [roleCode, setRoleCode] = useState(user.roles?.[0] || '');
  return (
    <div className="space-y-2 text-xs">
      <input className="border rounded-field px-2 py-1.5 w-full" placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      <input className="border rounded-field px-2 py-1.5 w-full" placeholder="Department" value={department} onChange={(e) => setDepartment(e.target.value)} />
      <input className="border rounded-field px-2 py-1.5 w-full" placeholder="Section" value={section} onChange={(e) => setSection(e.target.value)} />
      <input className="border rounded-field px-2 py-1.5 w-full" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} />
      <select className="border rounded-field px-2 py-1.5 w-full" value={reportToUserId} onChange={(e) => setReportToUserId(e.target.value)}>
        <option value="">Reports to: None</option>
        {users
          .filter((candidate) => candidate.id !== user.id)
          .map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              Reports to: {candidate.fullName} ({candidate.department || 'No dept'})
            </option>
          ))}
      </select>
      <label className="flex items-center gap-2 py-1 font-semibold">
        <input type="checkbox" checked={isDeptHead} onChange={(e) => setIsDeptHead(e.target.checked)} />
        Technical Office Department Head (S5 Director Access)
      </label>
      <label className="flex items-center gap-2 py-1 font-semibold">
        <input type="checkbox" checked={isHeadOfSales} onChange={(e) => setIsHeadOfSales(e.target.checked)} />
        Head of Sales (sees every region's Sales dashboard)
      </label>
      <label className="flex items-center gap-2 py-1 font-semibold">
        <input type="checkbox" checked={isSectionHead} onChange={(e) => setIsSectionHead(e.target.checked)} data-testid="section-head-checkbox" />
        Technical Office Section Head (a label only; import approval comes from the Technical Office Manager role)
      </label>
      <input className="border rounded-field px-2 py-1.5 w-full" placeholder="Customer id" value={customerId} onChange={(e) => setCustomerId(e.target.value)} />
      <UserRolesList roles={user.roles || []} onRemove={onRemoveRole} />
      <select className="border rounded-field px-2 py-1.5 w-full" value={roleCode} onChange={(e) => setRoleCode(e.target.value)}>
        {roles.map((r) => (
          <option key={r.code} value={r.code}>{roleOptionLabel(r)}</option>
        ))}
      </select>
      <button
        className="w-full bg-brand-500 text-white rounded-btn py-2 font-extrabold"
        onClick={() =>
          onSave(
            {
              fullName,
              department,
              section: section || null,
              company: company || null,
              reportToUserId: reportToUserId || null,
              isTechnicalOfficeDepartmentHead: isDeptHead,
              isHeadOfSales,
              isTechnicalOfficeSectionHead: isSectionHead,
              customerId: customerId || null,
            },
            roleCode
          )
        }
      >
        Save
      </button>
    </div>
  );
}
