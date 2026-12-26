import React, { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { CustomerMasterAdminPanel } from './CustomerMasterAdminPanel';
import { REGION_LABEL, type MarketRegion } from '../../services/quotationFlowApiService';

type CustomerRow = {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
  defaultCurrency: string;
  defaultIncoterm?: string | null;
  defaultMarketRegion?: MarketRegion | null;
};

type AssignmentRow = {
  id: string;
  status: string;
  assignedAt: string;
  customer: CustomerRow;
  user: { id: string; email: string; fullName: string; roles?: string[]; status: string; isActive: boolean };
};

export function AdministrationCustomersPanel({
  api,
  jwtToken,
  initialSub = 'customers',
}: {
  api: (path: string, init?: RequestInit) => Promise<any>;
  jwtToken?: string | null;
  initialSub?: 'customers' | 'users';
}) {
  const [sub, setSub] = useState<'customers' | 'users'>(initialSub);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [assignForm, setAssignForm] = useState({ customerId: '', userAccountId: '' });

  const loadAssignments = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status !== 'all') params.set('status', status);
    const data = await api(`/api/admin/customer-users?${params.toString()}`);
    setAssignments(data.assignments || []);
  }, [api, q, status]);

  useEffect(() => {
    setSub(initialSub);
  }, [initialSub]);

  useEffect(() => {
    if (sub !== 'users') return;
    setBusy(true);
    setError(null);
    loadAssignments()
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, [sub, loadAssignments]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await loadAssignments();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setSub('customers')}
          className={`px-3 py-1.5 rounded-btn text-xs font-extrabold ${sub === 'customers' ? 'bg-brand-500 text-white' : 'border'}`}
        >
          Customers
        </button>
        <button
          onClick={() => setSub('users')}
          className={`px-3 py-1.5 rounded-btn text-xs font-extrabold ${sub === 'users' ? 'bg-brand-500 text-white' : 'border'}`}
        >
          Customer users
        </button>
      </div>

      {error && <div className="rounded-panel border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm">{error}</div>}

      {sub === 'customers' && <CustomerMasterAdminPanel api={api} jwtToken={jwtToken} onError={setError} />}

      {sub === 'users' && (
        <div className="space-y-4">
          <div className="bg-white rounded-panel border p-4 flex flex-wrap gap-2 items-center">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search code or name"
                className="bg-slate-50 border rounded-field pl-9 pr-3 py-1.5 text-xs w-56"
              />
            </div>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-field border px-3 py-1.5 text-xs font-bold">
              <option value="all">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
          <div className="bg-white rounded-panel border p-4 flex flex-wrap gap-2 items-end">
            <input
              value={assignForm.customerId}
              onChange={(e) => setAssignForm({ ...assignForm, customerId: e.target.value })}
              placeholder="Customer id or code"
              className="rounded-field border px-3 py-1.5 text-xs w-48"
            />
            <input
              value={assignForm.userAccountId}
              onChange={(e) => setAssignForm({ ...assignForm, userAccountId: e.target.value })}
              placeholder="User account id"
              className="rounded-field border px-3 py-1.5 text-xs w-48"
            />
            <button
              className="px-3 py-2 rounded-btn bg-brand-500 text-white text-xs font-extrabold"
              onClick={() =>
                run(async () => {
                  await api('/api/admin/customer-users', { method: 'POST', body: JSON.stringify(assignForm) });
                  setAssignForm({ customerId: '', userAccountId: '' });
                })
              }
            >
              Assign customer
            </button>
          </div>
          <div className="overflow-x-auto bg-white rounded-panel border">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50">
                <tr>
                  {['User', 'Email', 'Customer', 'Region', 'Roles', 'User status', 'Assignment', 'Actions'].map((h) => (
                    <th key={h} className="px-3 py-2 text-left font-extrabold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {assignments.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                      {busy ? 'Loading assignments…' : 'No customer-user assignments.'}
                    </td>
                  </tr>
                )}
                {assignments.map((a) => (
                  <tr key={a.id} className="border-t">
                    <td className="px-3 py-2 font-semibold">{a.user.fullName}</td>
                    <td className="px-3 py-2">{a.user.email}</td>
                    <td className="px-3 py-2">{a.customer.code} — {a.customer.name}</td>
                    <td className="px-3 py-2">{a.customer.defaultMarketRegion ? REGION_LABEL[a.customer.defaultMarketRegion] : '—'}</td>
                    <td className="px-3 py-2">{(a.user.roles || []).join(', ') || '—'}</td>
                    <td className="px-3 py-2">{a.user.status}</td>
                    <td className="px-3 py-2">{a.status}</td>
                    <td className="px-3 py-2">
                      {a.status === 'ACTIVE' && (
                        <button className="underline" onClick={() => run(async () => { await api(`/api/admin/customer-users/${a.id}/unassign`, { method: 'POST' }); })}>
                          Remove assignment
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
