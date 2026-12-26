/** Everything the Administration page loads and keeps while its reader moves between the sections. */
import { useCallback, useEffect, useState } from 'react';
import { readAccessToken } from '../../../auth/tokenStorage';
import type { AdminSettingRow, PermissionRow, RunAction, SafeRole, SafeUser } from './adminTypes';

export const USERS_PER_PAGE = 20;

function authHeaders(token: string | null) {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function useAdministrationData(token: string | null) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [summary, setSummary] = useState<any>(null);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [totalUsers, setTotalUsers] = useState(0);
  const [skip, setSkip] = useState(0);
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

  const api = useCallback(
    async (path: string, init?: RequestInit) => {
      const activeToken = token || readAccessToken();
      const res = await fetch(path, { ...init, headers: { ...authHeaders(activeToken), ...(init?.headers || {}) } });
      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error('Administration did not get a readable answer. Sign in with email and password, then refresh.');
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
    params.set('take', String(USERS_PER_PAGE));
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
      setAllowed(new Set((data.role.permissions || []).map((p: PermissionRow) => `${p.module}:${p.resource}:${p.action}`)));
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

  const runAction: RunAction = async (work) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await Promise.all([loadUsers(), loadRoles(), loadSummary()]);
      if (selectedRole) await loadRoleDetail(selectedRole);
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** A filter always starts again at the first page. */
  const fromFirstPage = (set: (value: string) => void) => (value: string) => {
    setSkip(0);
    set(value);
  };

  return {
    api,
    error,
    busy,
    refreshAll,
    runAction,
    summary,
    users: {
      rows: users,
      total: totalUsers,
      page: Math.floor(skip / USERS_PER_PAGE) + 1,
      pageCount: Math.max(1, Math.ceil(totalUsers / USERS_PER_PAGE)),
      previousPage: () => setSkip(Math.max(0, skip - USERS_PER_PAGE)),
      nextPage: () => setSkip(skip + USERS_PER_PAGE),
      filters: { q, status, role: roleFilter, department: deptFilter, customer: customerFilter, sort },
      setQ: fromFirstPage(setQ),
      setStatus: fromFirstPage(setStatus),
      setRole: fromFirstPage(setRoleFilter),
      setDepartment: fromFirstPage(setDeptFilter),
      setCustomer: fromFirstPage(setCustomerFilter),
      setSort,
      /** After a role is taken off a user in the open dialog. */
      reload: () => Promise.all([loadUsers(), loadRoles(), loadSummary()]),
    },
    roles: { rows: roles, catalog, selected: selectedRole, select: setSelectedRole, detail: roleDetail, allowed, setAllowed, canAssign },
    settings: { rows: settings, setRows: setSettings, reload: loadSettings },
  };
}

export type AdministrationData = ReturnType<typeof useAdministrationData>;
