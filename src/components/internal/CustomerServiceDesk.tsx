import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CASE_ASSIGNMENT_DEPARTMENTS, departmentLabel } from '../../domain/customerServiceCase';
import { caseStatusLabel, casePriorityLabel, formatSupportDate } from '../customer/supportCenterPresentation';
import {
  addCustomerServiceCommentWithVisibility,
  assignCustomerServiceCase,
  changeCustomerServiceCaseStatus,
  fetchCustomerServiceCase,
  fetchCustomerServiceCases,
  fetchCustomerServiceSummary,
  resolveCustomerServiceCase,
  type CustomerServiceCaseDto,
  type CustomerServiceCaseListItem,
  type CustomerServiceSummary,
} from '../../services/customerServiceApiService';
import { Button, Input, PageHeader, Textarea } from '../ui';

const TABS: Array<{ id: string; label: string; key: keyof CustomerServiceSummary }> = [
  { id: 'all', label: 'All', key: 'all' },
  { id: 'open', label: 'New / open', key: 'open' },
  { id: 'in_progress', label: 'In progress', key: 'inProgress' },
  { id: 'awaiting_customer', label: 'Awaiting customer', key: 'awaitingCustomer' },
  { id: 'resolved', label: 'Resolved', key: 'resolved' },
  { id: 'closed', label: 'Closed', key: 'closed' },
];

const STATUS_CHIP: Record<string, string> = {
  OPEN: 'bg-brand-50 text-brand-700 border-brand-200',
  IN_PROGRESS: 'bg-accent-100 text-slate-900 border-accent-200',
  AWAITING_CUSTOMER: 'bg-accent-500 text-slate-900 border-accent-500',
  RESOLVED: 'bg-brand-500 text-white border-brand-500',
  CLOSED: 'bg-slate-100 text-slate-700 border-slate-200',
};

/**
 * Staff desk for complaints and support cases raised in the customer portal and the support chat.
 * Uses the existing /api/customer-service endpoints; the server checks SERVICE_CASE permissions.
 */
export function CustomerServiceDesk() {
  const { jwtToken } = useAuth();
  const [tab, setTab] = useState('all');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<CustomerServiceCaseListItem[]>([]);
  const [summary, setSummary] = useState<CustomerServiceSummary | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerServiceCaseDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  const [visibility, setVisibility] = useState<'CUSTOMER' | 'INTERNAL'>('CUSTOMER');
  const [dept, setDept] = useState('');
  const [resolution, setResolution] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setQ(qInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [qInput]);

  const loadList = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    try {
      const [list, sum] = await Promise.all([
        fetchCustomerServiceCases(jwtToken, { tab: tab === 'all' ? undefined : tab, q: q || undefined, pageSize: 50 }),
        fetchCustomerServiceSummary(jwtToken),
      ]);
      setRows(list.cases);
      setSummary(sum);
      setError(null);
      if (list.cases.length && !list.cases.some((c) => c.id === selId)) setSelId(list.cases[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load support cases');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, tab, q, selId]);

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jwtToken, tab, q]);

  useEffect(() => {
    if (!jwtToken || !selId) {
      setDetail(null);
      return;
    }
    let live = true;
    void fetchCustomerServiceCase(jwtToken, selId)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        setDept(d.assignedDepartment || '');
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Failed to load case'));
    return () => {
      live = false;
    };
  }, [jwtToken, selId]);

  const act = async (fn: () => Promise<CustomerServiceCaseDto>) => {
    setBusy(true);
    try {
      const d = await fn();
      setDetail(d);
      setError(null);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The case could not be updated.');
    } finally {
      setBusy(false);
    }
  };

  const status = detail?.status || '';
  const canResolve = ['OPEN', 'IN_PROGRESS', 'AWAITING_CUSTOMER'].includes(status);
  const comments = useMemo(() => detail?.comments || [], [detail]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Service Desk"
        description="Complaints and support cases from the customer portal and the support chat, routed to the department that owns them."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`border border-slate-200 border-t-4 bg-white p-3 text-left ${tab === t.id ? 'border-t-accent-500 bg-brand-50' : 'border-t-brand-500'}`}
          >
            <span className="block text-xs text-slate-600">{t.label}</span>
            <span className="text-2xl text-slate-900">{summary ? summary[t.key] : '—'}</span>
          </button>
        ))}
      </div>

      {error ? <p role="alert" className="border border-error-100 bg-error-50 p-3 text-sm text-error-600">{error}</p> : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <section className="border border-slate-200 bg-white xl:col-span-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
            <label className="flex flex-1 min-w-[220px] items-center gap-2 border border-slate-300 px-3 py-2">
              <Search className="h-4 w-4 text-slate-400" aria-hidden />
              <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search case no., subject, inquiry no." className="w-full text-sm outline-none" aria-label="Search cases" />
            </label>
            <Button size="sm" variant="secondary" leadingIcon={RefreshCw} onClick={() => void loadList()}>Refresh</Button>
          </div>
          {loading ? (
            <p className="flex items-center gap-2 p-6 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading cases…</p>
          ) : rows.length === 0 ? (
            <p className="p-6 text-sm text-slate-600">No cases in this view.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-brand-50 text-left text-xs text-brand-700">
                  <tr><th className="p-2">Case</th><th className="p-2">Subject</th><th className="p-2">Category</th><th className="p-2">Priority</th><th className="p-2">Status</th><th className="p-2">Date</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={`border-t border-slate-200 ${r.id === selId ? 'bg-brand-50' : ''}`}>
                      <td className="p-2"><button type="button" onClick={() => setSelId(r.id)} className="font-mono font-semibold text-brand-600 hover:underline">{r.caseNumber}</button><div className="text-xs text-slate-500">{r.inquiryNumber || 'No inquiry'}</div></td>
                      <td className="p-2">{r.subject}</td>
                      <td className="p-2">{r.categoryName}</td>
                      <td className="p-2">{casePriorityLabel(r.priority)}</td>
                      <td className="p-2"><span className={`border px-2 py-0.5 text-[11px] font-semibold ${STATUS_CHIP[r.status] || ''}`}>{caseStatusLabel(r.status)}</span></td>
                      <td className="p-2">{formatSupportDate(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="border border-slate-200 border-t-4 border-t-accent-500 bg-white p-4 xl:col-span-2 space-y-3 min-w-0">
          {!detail ? (
            <p className="text-sm text-slate-600">Select a case.</p>
          ) : (
            <>
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-mono font-bold text-brand-600">{detail.caseNumber}</span>
                <span className={`border px-2 py-0.5 text-[11px] font-semibold ${STATUS_CHIP[detail.status] || ''}`}>{caseStatusLabel(detail.status)}</span>
              </div>
              <h2 className="font-semibold text-slate-900">{detail.subject}</h2>
              <p className="text-xs text-slate-600">
                {detail.category?.name || '—'} · {detail.inquiry?.inquiryNumber || 'No inquiry'} · {casePriorityLabel(detail.priority)} ·{' '}
                {detail.assignedDepartmentLabel || departmentLabel(detail.assignedDepartment) || 'Unassigned'}
              </p>
              <p className="whitespace-pre-line text-sm text-slate-800">{detail.description}</p>

              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs text-slate-600">Assign to department
                  <select value={dept} onChange={(e) => setDept(e.target.value)} className="mt-1 block h-9 border border-slate-300 px-2 text-sm">
                    <option value="">Select…</option>
                    {CASE_ASSIGNMENT_DEPARTMENTS.map((d) => <option key={d} value={d}>{departmentLabel(d)}</option>)}
                  </select>
                </label>
                <Button size="sm" disabled={busy || !dept || dept === detail.assignedDepartment} onClick={() => void act(() => assignCustomerServiceCase(jwtToken!, detail.id, { department: dept }))}>Assign</Button>
                {detail.status === 'OPEN' ? (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => changeCustomerServiceCaseStatus(jwtToken!, detail.id, 'IN_PROGRESS'))}>Start work</Button>
                ) : null}
                {['OPEN', 'IN_PROGRESS'].includes(detail.status) ? (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => changeCustomerServiceCaseStatus(jwtToken!, detail.id, 'AWAITING_CUSTOMER'))}>Ask the customer</Button>
                ) : null}
              </div>

              <ol className="max-h-72 space-y-2 overflow-y-auto">
                {comments.map((c) => (
                  <li key={c.id} className={`border-l-4 p-2 text-sm ${c.visibility === 'INTERNAL' ? 'border-accent-500 bg-accent-50' : 'border-brand-500 bg-brand-50'}`}>
                    <div className="text-xs text-slate-600">
                      <strong>{c.createdByName || '—'}</strong> · {formatSupportDate(c.createdAt)} · {c.visibility === 'INTERNAL' ? 'internal note' : 'visible to customer'}
                    </div>
                    <div className="whitespace-pre-line">{c.body}</div>
                  </li>
                ))}
              </ol>

              <fieldset className="flex gap-4 text-sm">
                <legend className="sr-only">Comment visibility</legend>
                <label className="flex items-center gap-2"><input type="radio" name="vis" checked={visibility === 'CUSTOMER'} onChange={() => setVisibility('CUSTOMER')} /> Visible to customer</label>
                <label className="flex items-center gap-2"><input type="radio" name="vis" checked={visibility === 'INTERNAL'} onChange={() => setVisibility('INTERNAL')} /> Internal note</label>
              </fieldset>
              <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Comment" placeholder={visibility === 'INTERNAL' ? 'Internal note — the customer never sees this' : 'Reply to the customer'} />
              <Button size="sm" disabled={busy || !comment.trim()} onClick={() => void act(async () => { const d = await addCustomerServiceCommentWithVisibility(jwtToken!, detail.id, comment.trim(), visibility); setComment(''); return d; })}>Add comment</Button>

              {canResolve ? (
                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <label className="block text-xs text-slate-600">Resolution summary (shown to the customer)
                    <Input value={resolution} onChange={(e) => setResolution(e.target.value)} className="mt-1" />
                  </label>
                  <Button size="sm" variant="secondary" disabled={busy || !resolution.trim()} onClick={() => void act(async () => { const d = await resolveCustomerServiceCase(jwtToken!, detail.id, { resolutionSummary: resolution.trim() }); setResolution(''); return d; })}>Mark resolved</Button>
                  <p className="text-xs text-slate-500">Only the customer confirms a resolution or asks to reopen it.</p>
                </div>
              ) : null}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
