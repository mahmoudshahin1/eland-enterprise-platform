import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, FileText, UserRound, Plus, MessageSquare } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { Badge, Button, Drawer, LoadingState, Tabs } from '../ui';
import { CustomerPageHero } from './CustomerPageHero';
import { CustomerStats } from './CustomerStats';
import { SupportCaseDetail, SupportCaseRelated } from './SupportCaseDetail';
import { SupportCaseForm, type SupportCaseFormValues } from './SupportCaseForm';
import { SupportCaseList, type SupportCaseFilters } from './SupportCaseList';
import { SupportChatPanel, type SupportChatChannel } from './SupportChatPanel';
import { SupportHelpCard } from './SupportHelpCard';
import { caseTypeLabel } from '../../domain/supportChat';
import {
  addCustomerServiceAttachment,
  addCustomerServiceComment,
  confirmCustomerServiceResolution,
  createCustomerServiceCase,
  customerServiceAttachmentUrl,
  fetchCaseReferenceInquiries,
  fetchCaseReferenceLines,
  fetchCustomerServiceCase,
  fetchCustomerServiceCases,
  fetchCustomerServiceMeta,
  fetchCustomerServiceSummary,
  requestCustomerServiceReopen,
  resolveCaseReferences,
  type CaseReferenceInquiry,
  type CaseReferenceLine,
  type CustomerServiceCaseDto,
  type CustomerServiceCaseListItem,
  type CustomerServiceMeta,
  type CustomerServiceSummary,
} from '../../services/customerServiceApiService';
import { casePriorityLabel, caseStatusLabel, caseStatusTone, formatSupportDate } from './supportCenterPresentation';

const SUPPORT_PATH = '/customer/support';

const EMPTY_SUMMARY: CustomerServiceSummary = {
  open: 0,
  inProgress: 0,
  resolved: 0,
  awaitingCustomer: 0,
  closed: 0,
  all: 0,
};

const TABS: Array<{ id: string; label: string; countKey: keyof CustomerServiceSummary }> = [
  { id: 'all', label: 'All Cases', countKey: 'all' },
  { id: 'open', label: 'Open', countKey: 'open' },
  { id: 'in_progress', label: 'In Progress', countKey: 'inProgress' },
  { id: 'awaiting_customer', label: 'Awaiting Your Response', countKey: 'awaitingCustomer' },
  { id: 'resolved', label: 'Resolved', countKey: 'resolved' },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export const SupportCenter: React.FC = () => {
  const { jwtToken } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = params.get('new') === '1' ? 'new' : params.get('case') ? 'detail' : 'list';
  const caseId = params.get('case');

  const [meta, setMeta] = useState<CustomerServiceMeta | null>(null);
  const [summary, setSummary] = useState<CustomerServiceSummary>(EMPTY_SUMMARY);
  const [rows, setRows] = useState<CustomerServiceCaseListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [tab, setTab] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** The chat drawer: closed, or open on one of its two tabs. */
  const [chat, setChat] = useState<SupportChatChannel | null>(null);

  const [detail, setDetail] = useState<CustomerServiceCaseDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);

  const [inquiries, setInquiries] = useState<CaseReferenceInquiry[]>([]);
  const [lines, setLines] = useState<CaseReferenceLine[]>([]);
  const [related, setRelated] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState<SupportCaseFormValues>({
    subject: '',
    description: '',
    categoryId: '',
    priority: 'MEDIUM',
    issueDate: new Date().toISOString().slice(0, 10),
    inquiryId: '',
    inquiryLineId: '',
    caseType: '',
    requestedResolution: '',
    affectedQuantity: '',
    affectedQuantityUom: 'KM',
    affectedLengthMeters: '',
  });
  const [formFile, setFormFile] = useState<File | null>(null);
  const [preferTechnical, setPreferTechnical] = useState(false);

  const openList = () => {
    setParams({});
    setDetail(null);
  };
  const openNew = (technical = false) => {
    setPreferTechnical(technical);
    setParams({ new: '1' });
  };
  const openCase = (id: string) => setParams({ case: id });

  const reloadList = useCallback(async () => {
    if (!jwtToken) {
      setLoading(false);
      setError('Sign in to view your support cases.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [listed, counts] = await Promise.all([
        fetchCustomerServiceCases(jwtToken, {
          tab,
          status: statusFilter || undefined,
          q: search || undefined,
          categoryId: categoryId || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          page,
          pageSize,
        }),
        fetchCustomerServiceSummary(jwtToken),
      ]);
      setRows(listed.cases);
      setTotal(listed.total);
      setSummary(counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load support cases');
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [jwtToken, tab, statusFilter, search, categoryId, dateFrom, dateTo, page, pageSize]);

  useEffect(() => {
    if (!jwtToken) return;
    void fetchCustomerServiceMeta(jwtToken)
      .then(setMeta)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load support master data'));
  }, [jwtToken]);

  useEffect(() => {
    if (view === 'list') void reloadList();
  }, [reloadList, view]);

  useEffect(() => {
    if (!jwtToken || view !== 'detail' || !caseId) return;
    setDetailLoading(true);
    fetchCustomerServiceCase(jwtToken, caseId)
      .then(setDetail)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load case'))
      .finally(() => setDetailLoading(false));
  }, [jwtToken, view, caseId]);

  useEffect(() => {
    if (!jwtToken || view !== 'new') return;
    void fetchCaseReferenceInquiries(jwtToken).then(setInquiries).catch(() => setInquiries([]));
  }, [jwtToken, view]);

  useEffect(() => {
    if (!meta || !preferTechnical || form.categoryId) return;
    const technical = meta.categories.find((c) => c.code === 'TECHNICAL_SUPPORT');
    if (technical) setForm((prev) => ({ ...prev, categoryId: technical.id }));
  }, [meta, preferTechnical, form.categoryId]);

  useEffect(() => {
    if (!jwtToken || !form.inquiryId) {
      setLines([]);
      setRelated(null);
      return;
    }
    void fetchCaseReferenceLines(jwtToken, form.inquiryId).then(setLines).catch(() => setLines([]));
    void resolveCaseReferences(jwtToken, form.inquiryId, form.inquiryLineId || undefined)
      .then(setRelated)
      .catch(() => setRelated(null));
  }, [jwtToken, form.inquiryId, form.inquiryLineId]);

  const submitCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jwtToken) return;
    setSaving(true);
    setError(null);
    try {
      const attachment = formFile
        ? { fileName: formFile.name, mimeType: formFile.type, contentBase64: await fileToBase64(formFile) }
        : undefined;
      const created = await createCustomerServiceCase(jwtToken, {
        ...form,
        caseType: form.caseType || undefined,
        affectedQuantity: form.affectedQuantity ? Number(form.affectedQuantity) : undefined,
        affectedLengthMeters: form.affectedLengthMeters ? Number(form.affectedLengthMeters) : undefined,
        inquiryLineId: form.inquiryLineId || undefined,
        requestedResolution: form.requestedResolution || undefined,
        attachment,
      });
      openCase(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create the case');
    } finally {
      setSaving(false);
    }
  };

  const submitComment = async () => {
    if (!jwtToken || !detail || !comment.trim()) return;
    setSaving(true);
    try {
      const updated = await addCustomerServiceComment(jwtToken, detail.id, comment.trim());
      setDetail(updated);
      setComment('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add comment');
    } finally {
      setSaving(false);
    }
  };

  const submitDetailAttachment = async (file: File) => {
    if (!jwtToken || !detail) return;
    setSaving(true);
    try {
      const updated = await addCustomerServiceAttachment(jwtToken, detail.id, {
        fileName: file.name,
        mimeType: file.type,
        contentBase64: await fileToBase64(file),
      });
      setDetail(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload attachment');
    } finally {
      setSaving(false);
    }
  };

  const runConfirm = async (accepted: boolean) => {
    if (!jwtToken || !detail) return;
    setSaving(true);
    try {
      setDetail(await confirmCustomerServiceResolution(jwtToken, detail.id, accepted));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm resolution');
    } finally {
      setSaving(false);
    }
  };

  const runReopen = async () => {
    if (!jwtToken || !detail) return;
    setSaving(true);
    try {
      setDetail(await requestCustomerServiceReopen(jwtToken, detail.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reopen the case');
    } finally {
      setSaving(false);
    }
  };

  const downloadAttachment = (attachment: CustomerServiceCaseDto['attachments'][number]) => {
    if (!jwtToken || !detail) return;
    void fetch(customerServiceAttachmentUrl(detail.id, attachment.id), {
      headers: { Authorization: `Bearer ${jwtToken}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to download attachment');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = attachment.fileName;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Download failed'));
  };

  const pickTab = (id: string) => {
    setTab(id);
    setPage(1);
  };

  const applyFilter = (next: Partial<SupportCaseFilters>) => {
    // The search text waits for Enter; the other filters start again on the first page.
    if (next.searchInput !== undefined) setSearchInput(next.searchInput);
    if (next.categoryId !== undefined) setCategoryId(next.categoryId);
    if (next.status !== undefined) setStatusFilter(next.status);
    if (next.dateFrom !== undefined) setDateFrom(next.dateFrom);
    if (next.dateTo !== undefined) setDateTo(next.dateTo);
    if (next.searchInput === undefined) setPage(1);
  };

  const shownCase = view === 'detail' && !detailLoading ? detail : null;
  const listCrumbs = [{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Help & Support', to: SUPPORT_PATH }];
  const backToCases = (
    <Button variant="secondary" onClick={openList}>
      Back to cases
    </Button>
  );
  const figure = (value: number) => (loading ? '—' : value);

  return (
    <div className="space-y-[18px]">
      {view === 'list' && (
        <CustomerPageHero
          breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Help & Support' }]}
          title="Help & Support"
          subtitle="Raise a complaint, get technical support, and track your requests."
          actions={
            <>
              <Button leadingIcon={Plus} onClick={() => openNew(false)}>New Complaint / Support Request</Button>
              <span className="xl:hidden">
                <Button variant="secondary" leadingIcon={MessageSquare} onClick={() => setChat('AI_ASSISTANT')}>
                  Open support chat
                </Button>
              </span>
            </>
          }
        />
      )}
      {view === 'new' && (
        <CustomerPageHero
          breadcrumbs={[...listCrumbs, { label: 'New Complaint / Support Request' }]}
          title="New Complaint / Support Request"
          subtitle="Link the case to a real inquiry so Energya can investigate the transaction."
          actions={backToCases}
        />
      )}
      {view === 'detail' && (
        <CustomerPageHero
          breadcrumbs={[...listCrumbs, { label: shownCase?.caseNumber || 'Case' }]}
          title={shownCase?.subject || 'Support case'}
          titleAccessory={shownCase ? <Badge tone={caseStatusTone(shownCase.status)}>{caseStatusLabel(shownCase.status)}</Badge> : undefined}
          subtitle={
            shownCase
              ? [
                  shownCase.caseNumber,
                  shownCase.category?.name,
                  shownCase.caseType ? caseTypeLabel(shownCase.caseType) : null,
                  casePriorityLabel(shownCase.priority),
                  formatSupportDate(shownCase.createdAt),
                  shownCase.assignedDepartmentLabel || shownCase.assignedRepresentativeName
                    ? `Assigned to ${[shownCase.assignedDepartmentLabel || 'Customer Service', shownCase.assignedRepresentativeName].filter(Boolean).join(', ')}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined
          }
          actions={backToCases}
        />
      )}

      {error && (
        <p role="alert" className="rounded-field border border-error-500 bg-error-50 px-3 py-2 text-sm text-error-600">
          {error}
        </p>
      )}

      {view === 'list' && (
        <>
          <CustomerStats
            label="Case counts"
            stats={[
              { id: 'open', label: 'Open Cases', value: figure(summary.open), icon: FileText, pressed: tab === 'open', onClick: () => pickTab('open') },
              { id: 'inProgress', label: 'In Progress', value: figure(summary.inProgress), icon: Clock, tone: 'honey', pressed: tab === 'in_progress', onClick: () => pickTab('in_progress') },
              { id: 'resolved', label: 'Resolved', value: figure(summary.resolved), icon: CheckCircle2, tone: 'done', pressed: tab === 'resolved', onClick: () => pickTab('resolved') },
              { id: 'awaiting', label: 'Awaiting Your Response', value: figure(summary.awaitingCustomer), icon: UserRound, tone: 'copper', pressed: tab === 'awaiting_customer', onClick: () => pickTab('awaiting_customer') },
            ]}
          />
          <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
            <div className="min-w-0 space-y-3">
              <Tabs
                label="Cases by status"
                activeId={tab}
                onChange={pickTab}
                items={TABS.map((item) => ({ id: item.id, label: `${item.label} (${summary[item.countKey]})` }))}
              />
              <SupportCaseList
                meta={meta}
                filters={{ searchInput, categoryId, status: statusFilter, dateFrom, dateTo }}
                onFilter={applyFilter}
                onSearch={() => {
                  setPage(1);
                  setSearch(searchInput.trim());
                }}
                rows={rows}
                loading={loading}
                total={total}
                page={page}
                pageSize={pageSize}
                onPage={setPage}
                onPageSize={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
                onOpen={openCase}
                onNew={() => openNew(false)}
              />
            </div>
            <div id="support-chat" className="hidden h-[36rem] xl:sticky xl:top-24 xl:block">
              <SupportChatPanel onNewCase={() => openNew(false)} onOpenCase={openCase} onError={setError} />
            </div>
          </div>
        </>
      )}

      {view === 'new' && (
        <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
          <SupportCaseForm
            form={form}
            setForm={setForm}
            setFormFile={setFormFile}
            meta={meta}
            inquiries={inquiries}
            lines={lines}
            related={related}
            saving={saving}
            onSubmit={submitCase}
            onCancel={openList}
          />
          <SupportHelpCard onOpenChat={setChat} />
        </div>
      )}

      {view === 'detail' &&
        (shownCase ? (
          <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
            <SupportCaseDetail
              detail={shownCase}
              saving={saving}
              comment={comment}
              onComment={setComment}
              onSendComment={() => void submitComment()}
              onAttach={(file) => void submitDetailAttachment(file)}
              onDownload={downloadAttachment}
              onConfirm={(accepted) => void runConfirm(accepted)}
              onReopen={() => void runReopen()}
            />
            <div className="min-w-0 space-y-[18px]">
              <SupportCaseRelated detail={shownCase} />
              <SupportHelpCard onOpenChat={setChat} />
            </div>
          </div>
        ) : detailLoading || !error ? (
          <LoadingState text="Loading case…" />
        ) : null)}

      <Drawer open={chat !== null} onClose={() => setChat(null)} title="Chat with our Support Team">
        <SupportChatPanel
          compact
          initialChannel={chat ?? undefined}
          onNewCase={() => {
            setChat(null);
            openNew(false);
          }}
          onOpenCase={(id) => {
            setChat(null);
            openCase(id);
          }}
          onError={setError}
        />
      </Drawer>
    </div>
  );
};
