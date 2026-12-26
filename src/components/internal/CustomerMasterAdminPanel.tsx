/**
 * The customer master: the list, and one customer in its own form. Shown on Administration, on Master Data and on V2.
 * The form's rows and what is sent to the server are in ./admin/customerMaster.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Download, Pencil, Plus } from 'lucide-react';
import { downloadMasterExcel } from '../../services/masterDataApiService';
import { MARKET_REGIONS, REGION_LABEL } from '../../services/quotationFlowApiService';
import { Button, Card, Input, Select, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { ConfirmDialog, Failure, StateBadge, stateRowTone } from './admin/AdminParts';
import { useCustomerDraft, type CustomerRow } from './admin/customerMaster/customerDraft';
import { CustomerMasterForm } from './admin/customerMaster/CustomerMasterForm';

const RELATED_MASTERS = [
  ['destination-ports', 'Destination Ports'],
  ['incoterms', 'Incoterms'],
  ['payment-terms', 'Payment Terms'],
  ['payment-methods', 'Payment Methods'],
  ['classifications', 'Classifications'],
  ['segments', 'Segments'],
  ['raw-material-prices', 'Raw Material Prices'],
];

export function CustomerMasterAdminPanel({
  jwtToken,
  api,
  onError,
  switcher,
}: {
  jwtToken?: string | null;
  api?: (path: string, init?: RequestInit) => Promise<any>;
  onError?: (message: string | null) => void;
  /** Stands beside the filters where the page has a second list, such as Customer users. */
  switcher?: React.ReactNode;
}) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [region, setRegion] = useState('all');
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'idle' | 'add' | 'edit'>('idle');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingStatus, setEditingStatus] = useState<string | undefined>();
  const [asked, setAsked] = useState<CustomerRow | null>(null);
  const draft = useCustomerDraft();
  const [users, setUsers] = useState<any[]>([]);
  const [assignUserId, setAssignUserId] = useState('');
  const [audit, setAudit] = useState<any[]>([]);
  const [masters, setMasters] = useState<any>({
    currencies: [],
    paymentTerms: [],
    paymentMethods: [],
    classifications: [],
    segments: [],
    groups: [],
    incoterms: [],
    destinationPorts: [],
  });

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      if (api) return api(path, init);
      const res = await fetch(path, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(jwtToken ? { Authorization: `Bearer ${jwtToken}` } : {}),
          ...(init?.headers || {}),
        },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
      return body;
    },
    [api, jwtToken]
  );

  const report = (message: string | null) => {
    setError(message);
    onError?.(message);
  };

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status !== 'all') params.set('status', status);
    if (region !== 'all') params.set('region', region);
    const data = await call(`/api/admin/customers?${params.toString()}`);
    setRows(data.customers || []);
    setTotal(data.total || 0);
  }, [call, q, status, region]);

  useEffect(() => {
    void load().catch((err) => report(err instanceof Error ? err.message : String(err)));
    void call('/api/admin/customer-reference-masters')
      .then(setMasters)
      .catch(() => undefined);
  }, [load]);

  const resetForm = () => {
    setMode('idle');
    setEditingId(null);
    draft.reset();
    setUsers([]);
    setAudit([]);
    setAssignUserId('');
  };

  const openAdd = () => {
    resetForm();
    setMode('add');
    report(null);
  };

  const openEdit = async (row: CustomerRow) => {
    report(null);
    const detail = await call(`/api/admin/customers/${row.id}`);
    const customer = detail.customer || row;
    setEditingId(customer.id);
    setMode('edit');
    setEditingStatus(customer.status);
    draft.load(customer, detail);
    setUsers(detail.users || []);
    const auditRes = await call(`/api/admin/customers/${customer.id}/audit`).catch(() => ({ events: [] }));
    setAudit(auditRes.events || []);
  };

  const save = async () => {
    setBusy(true);
    report(null);
    try {
      if (mode === 'add') {
        await call('/api/admin/customers', { method: 'POST', body: JSON.stringify(draft.payload()) });
      } else if (editingId) {
        await call(`/api/admin/customers/${editingId}`, { method: 'PATCH', body: JSON.stringify(draft.payload()) });
      }
      await load();
      resetForm();
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async (id: string) => {
    setBusy(true);
    try {
      await call(`/api/admin/customers/${id}`, { method: 'DELETE' });
      await load();
      if (editingId === id) resetForm();
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id: string) => {
    await call(`/api/admin/customers/${id}/activate`, { method: 'POST' });
    await load();
  };

  const assignUser = async () => {
    if (!editingId || !assignUserId.trim()) return;
    await call('/api/admin/customer-users', {
      method: 'POST',
      body: JSON.stringify({ customerId: editingId, userAccountId: assignUserId.trim() }),
    });
    await openEdit({ id: editingId } as CustomerRow);
    setAssignUserId('');
  };

  const exportExcel = async () => {
    if (!jwtToken && !api) return;
    const token = jwtToken || '';
    const result = await downloadMasterExcel('customers', token, {
      q,
      status: status === 'all' ? undefined : status,
      region: region === 'all' ? undefined : region,
    });
    if (result.ok === false) report(result.error);
  };

  return (
    <div className="space-y-4">
      {/* The page around the panel shows a refusal when it listens for it. */}
      {!onError && <Failure message={error} />}

      {mode !== 'idle' ? (
        <CustomerMasterForm
          mode={mode}
          draft={draft}
          status={editingStatus}
          masters={masters}
          users={users}
          audit={audit}
          assignUserId={assignUserId}
          onAssignUserId={setAssignUserId}
          onAssignUser={() => void assignUser()}
          busy={busy}
          onSave={() => void save()}
          onDeactivate={editingId ? () => setAsked({ id: editingId, name: draft.form.name } as CustomerRow) : undefined}
          onClose={resetForm}
        />
      ) : (
        <>
          <Card
            title={`Customers (${total})`}
            flushBody
            action={
              <span className="flex flex-wrap gap-2">
                <Button variant="secondary" leadingIcon={Download} onClick={() => void exportExcel()}>
                  Export Excel
                </Button>
                <Button leadingIcon={Plus} onClick={openAdd}>
                  Add Customer
                </Button>
              </span>
            }
          >
            <div className="flex flex-wrap items-center gap-2 px-[18px] pt-3">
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
              <span className="w-full sm:w-44">
                <Select aria-label="Filter by region" value={region} onChange={(e) => setRegion(e.target.value)}>
                  <option value="all">All regions</option>
                  {MARKET_REGIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                  <option value="none">No region set</option>
                </Select>
              </span>
              {switcher}
            </div>
            <Table raised minWidth={860} className="mt-1 border-0 shadow-none">
              <THead>
                <tr>
                  {['Code', 'Name', 'Country', 'Region', 'Status', 'Currency', 'Actions'].map((h) => (
                    <Th key={h}>{h}</Th>
                  ))}
                </tr>
              </THead>
              <TBody>
                {rows.length === 0 && (
                  <tr>
                    <Td colSpan={7} className="py-8 text-center">
                      No customers match the current filters.
                    </Td>
                  </tr>
                )}
                {rows.map((row) => (
                  <Tr key={row.id} tone={stateRowTone(row.status)}>
                    <Td className="font-semibold">{row.code}</Td>
                    <Td>{row.name}</Td>
                    <Td>{row.countryCode || '—'}</Td>
                    <Td>{row.defaultMarketRegion ? REGION_LABEL[row.defaultMarketRegion] : '—'}</Td>
                    <Td>
                      <StateBadge state={row.status} />
                    </Td>
                    <Td>{row.defaultCurrency}</Td>
                    <Td>
                      <span className="flex gap-1">
                        <Button size="sm" variant="secondary" leadingIcon={Pencil} onClick={() => void openEdit(row)}>
                          Edit
                        </Button>
                        {row.status === 'ACTIVE' ? (
                          <Button size="sm" variant="tertiary" onClick={() => setAsked(row)}>
                            Deactivate
                          </Button>
                        ) : (
                          <Button size="sm" variant="tertiary" onClick={() => void activate(row.id)}>
                            Activate
                          </Button>
                        )}
                      </span>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <p className="eq-muted border-t border-line px-[18px] py-3">Existing development/demo customers are listed as-is. They are not treated as approved Energya master data.</p>
          </Card>

          <Card title="Related masters — Export Excel">
            <div className="flex flex-wrap gap-2">
              {RELATED_MASTERS.map(([entity, label]) => (
                <Button key={entity} size="sm" variant="secondary" leadingIcon={Download} onClick={() => void downloadMasterExcel(entity, jwtToken || '').then((r) => r.ok === false && report(r.error))}>
                  {label}
                </Button>
              ))}
            </div>
          </Card>
        </>
      )}

      <ConfirmDialog
        busy={busy}
        onClose={() => setAsked(null)}
        question={
          asked && {
            title: 'Deactivate',
            subject: asked.name,
            body: 'Deactivate this customer? Its users lose portal access until it is activated again. Nothing is deleted.',
            confirmLabel: 'Deactivate',
            onConfirm: () => void deactivate(asked.id).finally(() => setAsked(null)),
          }
        }
      />
    </div>
  );
}
