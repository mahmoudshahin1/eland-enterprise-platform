import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CASE_ASSIGNMENT_DEPARTMENTS, departmentLabel } from '../../domain/customerServiceCase';
import { caseStatusLabel, casePriorityLabel, caseStatusTone, formatSupportDate } from '../customer/supportCenterPresentation';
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
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, KeyFacts, LoadingState, PageHeader, RowNumber, Select, Table, Tabs, TBody, Td, Textarea, Th, THead, Tr, rowTone, type BadgeTone } from '../ui';

const TABS: Array<{ id: string; label: string; key: keyof CustomerServiceSummary }> = [
  { id: 'all', label: 'All', key: 'all' },
  { id: 'open', label: 'New / open', key: 'open' },
  { id: 'in_progress', label: 'In progress', key: 'inProgress' },
  { id: 'awaiting_customer', label: 'Awaiting customer', key: 'awaitingCustomer' },
  { id: 'resolved', label: 'Resolved', key: 'resolved' },
  { id: 'closed', label: 'Closed', key: 'closed' },
];

/** The colour of a case in the list: orange while it is urgent and open, amber while the customer owes an answer, green once settled. */
const caseTone = (c: { status: string; priority: string }) => {
  const open = ['OPEN', 'IN_PROGRESS'].includes(c.status);
  return rowTone({ waiting: c.status === 'AWAITING_CUSTOMER', urgent: open && ['HIGH', 'URGENT'].includes(c.priority), done: c.status === 'RESOLVED', active: open });
};
const priorityTone = (priority: string): BadgeTone => (['HIGH', 'URGENT'].includes(priority) ? 'warning' : 'neutral');

/**
 * Staff desk for complaints and support cases raised in the customer portal and the support chat.
 * Uses the existing /api/customer-service endpoints; the server checks SERVICE_CASE permissions.
 */
export function CustomerServiceDesk() {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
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
        breadcrumbs={[{ label: 'Home', onClick: () => navigate('/internal') }, { label: 'Customer Service Desk' }]}
        title="Customer Service Desk"
        description="Complaints and support cases from the customer portal and the support chat, routed to the department that owns them."
        actions={<Button variant="secondary" leadingIcon={RefreshCw} onClick={() => void loadList()}>Refresh</Button>}
        className="mb-0"
      />
      {error ? <ErrorState title={error} /> : null}

      <Card title="Cases" flushBody>
        <Tabs label="Case status" className="mt-1 px-2" items={TABS.map((t) => ({ id: t.id, label: `${t.label} ${summary ? summary[t.key] : '—'}` }))} activeId={tab} onChange={setTab} />
        <div className="px-[18px] pt-4">
          <Field label="Search cases" htmlFor="case-search" className="max-w-md"><Input id="case-search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search case no., subject, inquiry no." /></Field>
        </div>
        {loading ? (
          <LoadingState text="Loading cases…" inline className="p-[18px]" />
        ) : rows.length === 0 ? (
          <EmptyState title="No cases in this view." className="m-4" />
        ) : (
          <Table raised className="mt-3 max-h-[600px] !border-0 !shadow-none" minWidth={820}>
            <THead><Tr><Th>Case</Th><Th>Subject</Th><Th>Category</Th><Th>Priority</Th><Th>Status</Th><Th>Date</Th></Tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id} tone={caseTone(r)} aria-current={r.id === selId ? 'true' : undefined}>
                  <Td><RowNumber onClick={() => setSelId(r.id)}>{r.caseNumber}</RowNumber><span className="block text-[12px] text-muted">{r.inquiryNumber || 'No inquiry'}</span></Td>
                  <Td className={r.id === selId ? 'font-semibold' : ''}>{r.subject}</Td>
                  <Td>{r.categoryName}</Td>
                  <Td><Badge tone={priorityTone(r.priority)}>{casePriorityLabel(r.priority)}</Badge></Td>
                  <Td><Badge tone={caseStatusTone(r.status)}>{caseStatusLabel(r.status)}</Badge></Td>
                  <Td className="whitespace-nowrap">{formatSupportDate(r.createdAt)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {!detail ? (
        <EmptyState title="Select a case." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <Card title={detail.caseNumber} subtitle={detail.subject} action={<Badge tone={caseStatusTone(detail.status)}>{caseStatusLabel(detail.status)}</Badge>}>
              <KeyFacts
                className="lg:[&>dl]:!grid-cols-2 2xl:[&>dl]:!grid-cols-4"
                facts={[
                  { label: 'Category', value: detail.category?.name || '—' },
                  { label: 'Inquiry', value: detail.inquiry?.inquiryNumber || 'No inquiry' },
                  { label: 'Priority', value: casePriorityLabel(detail.priority) },
                  { label: 'Department', value: detail.assignedDepartmentLabel || departmentLabel(detail.assignedDepartment) || 'Unassigned' },
                ]}
              />
              <p className="mt-4 whitespace-pre-line text-[14px] text-ink">{detail.description}</p>
            </Card>

            <Card>
              <Field label="Assign to department" htmlFor="case-department">
                <Select id="case-department" value={dept} onChange={(e) => setDept(e.target.value)}>
                  <option value="">Select…</option>
                  {CASE_ASSIGNMENT_DEPARTMENTS.map((d) => <option key={d} value={d}>{departmentLabel(d)}</option>)}
                </Select>
              </Field>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={busy || !dept || dept === detail.assignedDepartment} onClick={() => void act(() => assignCustomerServiceCase(jwtToken!, detail.id, { department: dept }))}>Assign</Button>
                {detail.status === 'OPEN' ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void act(() => changeCustomerServiceCaseStatus(jwtToken!, detail.id, 'IN_PROGRESS'))}>Start work</Button>
                ) : null}
                {['OPEN', 'IN_PROGRESS'].includes(detail.status) ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void act(() => changeCustomerServiceCaseStatus(jwtToken!, detail.id, 'AWAITING_CUSTOMER'))}>Ask the customer</Button>
                ) : null}
              </div>
            </Card>

            {canResolve ? (
              <Card>
                <Field label="Resolution summary (shown to the customer)" htmlFor="case-resolution" hint="Only the customer confirms a resolution or asks to reopen it."><Input id="case-resolution" value={resolution} onChange={(e) => setResolution(e.target.value)} /></Field>
                <div className="mt-3 flex justify-end">
                  <Button variant="secondary" disabled={busy || !resolution.trim()} onClick={() => void act(async () => { const d = await resolveCustomerServiceCase(jwtToken!, detail.id, { resolutionSummary: resolution.trim() }); setResolution(''); return d; })}>Mark resolved</Button>
                </div>
              </Card>
            ) : null}
          </div>

          <Card title="Comments" className="min-w-0">
            {comments.length === 0 ? <p className="eq-muted">No comments yet.</p> : null}
            <ol className="max-h-[420px] space-y-2.5 overflow-y-auto">
              {comments.map((c) => {
                const internal = c.visibility === 'INTERNAL';
                return (
                  <li key={c.id} className={`rounded-field px-3.5 py-2.5 text-[14px] ${internal ? 'ms-6 bg-tint sm:ms-12' : 'me-6 bg-brand-50 sm:me-12'}`}>
                    <p className="text-[13px] text-muted"><strong className="font-semibold">{c.createdByName || '—'}</strong> · {formatSupportDate(c.createdAt)} · {internal ? 'internal note' : 'visible to customer'}</p>
                    <p className="mt-0.5 whitespace-pre-line text-ink">{c.body}</p>
                  </li>
                );
              })}
            </ol>
            <fieldset className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-[14px]">
              <legend className="sr-only">Comment visibility</legend>
              <label className="flex items-center gap-2"><input type="radio" name="vis" checked={visibility === 'CUSTOMER'} onChange={() => setVisibility('CUSTOMER')} /> Visible to customer</label>
              <label className="flex items-center gap-2"><input type="radio" name="vis" checked={visibility === 'INTERNAL'} onChange={() => setVisibility('INTERNAL')} /> Internal note</label>
            </fieldset>
            <Field label="Comment" htmlFor="case-comment" className="mt-3">
              <Textarea id="case-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={visibility === 'INTERNAL' ? 'Internal note — the customer never sees this' : 'Reply to the customer'} />
            </Field>
            <Button variant="secondary" className="mt-3" disabled={busy || !comment.trim()} onClick={() => void act(async () => { const d = await addCustomerServiceCommentWithVisibility(jwtToken!, detail.id, comment.trim(), visibility); setComment(''); return d; })}>Add comment</Button>
          </Card>
        </div>
      )}
    </div>
  );
}
