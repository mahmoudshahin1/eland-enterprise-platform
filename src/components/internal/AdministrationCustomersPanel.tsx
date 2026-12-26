import React, { useCallback, useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CustomerMasterAdminPanel } from './CustomerMasterAdminPanel';
import { REGION_LABEL, type MarketRegion } from '../../services/quotationFlowApiService';
import { Button, Card, Input, Select, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { Failure, Initials, InputField, ListSwitch, StateBadge, stateRowTone } from './admin/AdminParts';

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
  onSubChange,
}: {
  api: (path: string, init?: RequestInit) => Promise<any>;
  jwtToken?: string | null;
  initialSub?: 'customers' | 'users';
  /** Tells the page which of the two lists is open, so its own tab follows. */
  onSubChange?: (sub: 'customers' | 'users') => void;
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

  const switcher = (
    <ListSwitch
      label="Customers or customer users"
      items={[
        { id: 'customers', label: 'Customers' },
        { id: 'users', label: 'Customer users' },
      ]}
      value={sub}
      onChange={(next) => {
        setSub(next);
        onSubChange?.(next);
      }}
    />
  );

  return (
    <div className="space-y-4">
      <Failure message={error} />

      {sub === 'customers' && <CustomerMasterAdminPanel api={api} jwtToken={jwtToken} onError={setError} switcher={switcher} />}

      {sub === 'users' && (
        <>
          <Card>
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
              <InputField label="Customer id or code" value={assignForm.customerId} onChange={(e) => setAssignForm({ ...assignForm, customerId: e.target.value })} />
              <InputField label="User account id" value={assignForm.userAccountId} onChange={(e) => setAssignForm({ ...assignForm, userAccountId: e.target.value })} />
              <Button
                leadingIcon={Plus}
                className="justify-self-start"
                onClick={() =>
                  run(async () => {
                    await api('/api/admin/customer-users', { method: 'POST', body: JSON.stringify(assignForm) });
                    setAssignForm({ customerId: '', userAccountId: '' });
                  })
                }
              >
                Assign customer
              </Button>
            </div>
          </Card>
          <Card flushBody>
            <div className="flex flex-wrap items-center gap-2 px-[18px] pt-4">
              <span className="w-full sm:w-64">
                <Input type="search" aria-label="Search code or name" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or name" />
              </span>
              <span className="w-full sm:w-44">
                <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                </Select>
              </span>
              {switcher}
            </div>
            <Table raised minWidth={1080} className="mt-1 border-0 shadow-none">
              <THead>
                <tr>
                  {['User', 'Email', 'Customer', 'Region', 'Roles', 'User status', 'Assignment', 'Actions'].map((h) => (
                    <Th key={h}>{h}</Th>
                  ))}
                </tr>
              </THead>
              <TBody>
                {assignments.length === 0 && (
                  <tr>
                    <Td colSpan={8} className="py-8 text-center">
                      {busy ? 'Loading assignments…' : 'No customer-user assignments.'}
                    </Td>
                  </tr>
                )}
                {assignments.map((a) => (
                  <Tr key={a.id} tone={stateRowTone(a.user.status)}>
                    <Td>
                      <span className="flex items-center gap-2.5 font-semibold">
                        <Initials name={a.user.fullName} />
                        {a.user.fullName}
                      </span>
                    </Td>
                    <Td>{a.user.email}</Td>
                    <Td>{a.customer.code} — {a.customer.name}</Td>
                    <Td>{a.customer.defaultMarketRegion ? REGION_LABEL[a.customer.defaultMarketRegion] : '—'}</Td>
                    <Td className="text-[13px]">{(a.user.roles || []).join(', ') || '—'}</Td>
                    <Td>
                      <StateBadge state={a.user.status} />
                    </Td>
                    <Td>
                      <StateBadge state={a.status} />
                    </Td>
                    <Td>
                      {a.status === 'ACTIVE' && (
                        <Button size="sm" variant="secondary" leadingIcon={X} className="whitespace-nowrap" onClick={() => run(async () => { await api(`/api/admin/customer-users/${a.id}/unassign`, { method: 'POST' }); })}>
                          Remove assignment
                        </Button>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
