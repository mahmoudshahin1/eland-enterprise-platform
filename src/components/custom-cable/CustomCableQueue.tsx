import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { HttpError } from '../../api/httpClient';
import {
  createCustomCableApi,
  type CreateCustomCableInput,
  listCustomCableWorkbench,
  reviseQuotationWithReadyCustomCablesApi,
  reviseQuotationIfOfferExistsApi,
  transitionCustomCableRequestApi,
  type CustomCableRequestDto,
  type CustomCableStage,
} from '../../services/customCableRequestApiService';
import { calculateInquiryLineCost } from '../../services/commercialInquiryApiService';
import { approveAndIssueQuotation } from '../../services/v2QuotationApiService';
import { QuotationRevisionDiffPanel } from './QuotationRevisionDiffPanel';
import { requiresCostingApproval, type CustomCableAction } from '../../domain/customCableWorkflow';
import { CustomCableBomForm } from './CustomCableBomForm';
import { CustomCableFilterBar } from './CustomCableFilterBar';
import { CustomCableRequestDrawer } from './CustomCableRequestDrawer';
import { CostingRequestDrawer } from './CostingRequestDrawer';
import { SalesCableRow, salesCableTone } from './SalesCableRow';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from './customCableButtonStyles';
import {
  countByStatusPill,
  requestMatchesSearch,
  statusPillMatches,
  type CustomCableStatusCounts,
  type CustomCableStatusPill,
} from '../../domain/customCableStatusGroups';
import { canOfferRelease, canOfferTakeOrAssign } from '../../domain/customCableQueueRules';
import { CoworkerFilter } from '../technical-office/CoworkerFilter';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { useOrgMe } from '../technical-office/useOrgMe';
import { RequestCommentsPanel } from '../technical-office/RequestCommentsPanel';
import { QueueViewToggle, useQueueView } from '../technical-office/QueueViewToggle';
import { TicketCard } from '../technical-office/TicketCard';
import { fetchTeamEngineers } from '../../services/orgStructureApiService';
import { vipRequestBuildPath } from '../../domain/technicalOfficeTabs';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { liveTopics } from '../../domain/liveTopics';
import { requestElementId, useFocusRequest } from './useFocusRequest';

type Stage = Exclude<CustomCableStage, 'all'>;

const STAGE_TITLE: Record<Stage, string> = {
  technical_office: 'Custom cable requests — Technical Office',
  costing: 'Custom cables awaiting costing',
  sales: 'Custom cables ready for Sales',
};

const STATE_LABEL: Record<string, string> = {
  SUBMITTED_TO_TO: 'Submitted',
  TO_IN_REVIEW: 'In review',
  CABLE_CREATED: 'Awaiting Tech Lead approval',
  RETURNED_TO_TO: 'Returned from Costing',
  COSTING_IN_PROGRESS: 'In costing',
  COSTING_APPROVAL: 'Awaiting Costing Approval',
  SALES_READY: 'Costed — awaiting release',
  CUSTOMER_NOTIFIED: 'Customer notified',
  CUSTOMER_APPROVED: 'Customer approved — Sales Order required',
  REJECTED: 'Rejected',
};

type ReasonAction = 'reject' | 'return_to_to' | 'return_costing' | 'return_to_engineer';

const REASON_DONE: Record<ReasonAction, string> = {
  reject: 'Request rejected.',
  return_costing: 'Returned to Costing.',
  return_to_to: 'Returned to Technical Office.',
  return_to_engineer: 'Returned to the engineer.',
};

const COSTING_ACTION_DONE: Partial<Record<CustomCableAction, string>> = {
  complete_costing: 'Costing completed.',
  approve_costing: 'Costing approved — sent to Sales.',
  return_costing: 'Returned to Costing.',
  return_to_to: 'Returned to Technical Office.',
};

function normalizeRole(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]+/g, '_');
}

/**
 * One queue component for the three internal stages of the custom cable workflow. Each stage only
 * shows (and the server only allows) the actions of its own role; customer users never see it.
 */
export const CustomCableQueue: React.FC<{
  stage: Stage;
  focusRequestId?: string | null;
  /** Opens the first request of this inquiry once the list is loaded (a notification that names only the inquiry). */
  focusInquiryId?: string | null;
  /** Reports the pill counts of the loaded list (the workbench tab label shows them). */
  onStatusCounts?: (counts: CustomCableStatusCounts) => void;
  /** Opens the Design workbench on a request (Technical Office page); defaults to a deep link. */
  onOpenDesign?: (requestId: string) => void;
}> = ({ stage, focusRequestId, focusInquiryId, onStatusCounts, onOpenDesign }) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [requests, setRequests] = useState<CustomCableRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<{ id: string; action: ReasonAction; text: string } | null>(null);
  const [coworkerUserId, setCoworkerUserId] = useState('');
  // Co-worker filter value the current list was loaded with (the deep-link focus waits for a matching list).
  const [loadedFilter, setLoadedFilter] = useState('');
  const [identicalWith, setIdenticalWith] = useState<string[]>([]);
  const [createFor, setCreateFor] = useState<string | null>(null);
  const [statusCounts, setStatusCounts] = useState<CustomCableStatusCounts | null>(null);
  const [pill, setPill] = useState<CustomCableStatusPill>('all');
  const [search, setSearch] = useState('');
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [diffKey, setDiffKey] = useState(0);
  // The queue hides itself for users whose role has no part in this stage (server answers 403).
  const [forbidden, setForbidden] = useState(false);

  const roleCodes = useMemo(
    () => [...(currentUser?.roles || []), currentUser?.role || ''].map(normalizeRole).filter(Boolean),
    [currentUser]
  );
  const canApprove = roleCodes.includes('TECHNICAL_OFFICE_MANAGER') || roleCodes.includes('SYSTEM_ADMINISTRATOR');
  const canApproveCosting = roleCodes.includes('COSTING_MANAGER') || roleCodes.includes('SYSTEM_ADMINISTRATOR');
  const orgMe = useOrgMe(stage === 'technical_office' ? jwtToken : null);
  const [view, setView] = useQueueView();
  const [engineers, setEngineers] = useState<Array<{ userId: string; name: string }>>([]);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const canAssign = Boolean(orgMe?.isSupervisor);
  // Tech Lead / supervisor / administrator distribute work; plain engineers never take or assign.
  const canDistribute = canAssign || canApprove;
  useEffect(() => {
    if (stage !== 'technical_office' || !canAssign || !jwtToken) return;
    fetchTeamEngineers(jwtToken).then(setEngineers).catch(() => setEngineers([]));
  }, [stage, canAssign, jwtToken]);
  const nameOf = (request: CustomCableRequestDto) =>
    request.holderName ?? (request.holderUserId ? engineers.find((e) => e.userId === request.holderUserId)?.name ?? null : null);
  const ageOf = (iso: string) => {
    const hours = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000));
    return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
  };

  /** Loads the queue; `quiet` (a live refresh) keeps the rows on screen instead of a loading state. */
  const load = useCallback(async (quiet = false) => {
    if (!jwtToken) return;
    if (!quiet) setLoading(true);
    try {
      const loaded = await listCustomCableWorkbench(jwtToken, stage, stage === 'technical_office' ? coworkerUserId : undefined);
      setRequests(loaded.requests);
      const counts = loaded.statusCounts ?? countByStatusPill(loaded.requests.map((r) => r.state));
      setStatusCounts(counts);
      onStatusCounts?.(counts);
      setLoadedFilter(coworkerUserId);
      setError(null);
    } catch (err) {
      if (err instanceof HttpError && (err.status === 403 || err.status === 401)) setForbidden(true);
      else setError(err instanceof Error ? err.message : 'Could not load custom cable requests.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, stage, coworkerUserId, onStatusCounts]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live refresh (item 8): a request changed anywhere reloads the queue quietly, but never under an open drawer,
  // reason box, cable form or comments, nor during an action.
  useLiveRefresh([liveTopics.requests], () => void load(true), {
    enabled: Boolean(jwtToken) && !forbidden,
    paused: drawerId !== null || reasonFor !== null || createFor !== null || commentsFor !== null || busyId !== null,
  });

  const clearCoworkerFilter = useCallback(() => setCoworkerUserId(''), []);
  const focus = useFocusRequest({
    focusRequestId,
    loading,
    requests,
    loadedFilter,
    activeFilter: coworkerUserId,
    clearFilter: clearCoworkerFilter,
  });

  // Auto-reset pill to 'all' when the active filter shows 0 items but items exist (e.g. after approve moves request to Costing).
  useEffect(() => {
    if (loading || pill === 'all' || requests.length === 0) return;
    const hasVisible = requests.some((r) => statusPillMatches(pill, r.state));
    if (!hasVisible) setPill('all');
  }, [requests, pill, loading]);

  // A deep link (notification ?request=<id>) opens the action drawer of that request immediately after the
  // first load, even when the request sits outside the current filter/list (the drawer loads it by id).
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!focusRequestId || openedFor.current === focusRequestId) return;
    openedFor.current = focusRequestId;
    setDrawerId(focusRequestId);
  }, [focusRequestId]);
  useEffect(() => {
    if (focusRequestId || !focusInquiryId || loading || openedFor.current === `inquiry:${focusInquiryId}`) return;
    const first = requests.find((r) => r.inquiryId === focusInquiryId);
    if (!first) return;
    openedFor.current = `inquiry:${focusInquiryId}`;
    setDrawerId(first.id);
  }, [focusRequestId, focusInquiryId, loading, requests]);

  const visibleRequests = useMemo(
    () => requests.filter((r) => statusPillMatches(pill, r.state) && requestMatchesSearch([r.requestNumber, r.inquiryNumber, r.customerName, r.createdMaterialNumber, r.description], search)),
    [requests, pill, search]
  );

  const run = async (request: CustomCableRequestDto, work: () => Promise<unknown>, done: string) => {
    setBusyId(request.id);
    setError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      await load();
      setDiffKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const act = (request: CustomCableRequestDto, action: CustomCableAction, done: string, reason?: string, assigneeUserId?: string) =>
    run(request, () => transitionCustomCableRequestApi(jwtToken!, request.id, action, reason, assigneeUserId), done);

  const openCreate = (request: CustomCableRequestDto) => setCreateFor(request.id);

  const submitCreate = (request: CustomCableRequestDto, input: CreateCustomCableInput) =>
    run(
      request,
      async () => {
        const created = await createCustomCableApi(jwtToken!, request.id, input);
        setCreateFor(null);
        setIdenticalWith(created.warnings.filter((w) => w.code === 'IDENTICAL_BOM').map((w) => w.materialNumber));
      },
      'Cable and BOM saved. Submit it for approval when ready.'
    );

  const primary = BTN_PRIMARY;
  const secondary = BTN_SECONDARY;
  const danger = BTN_DANGER;

  if (forbidden) return null;
  if (stage === 'costing' && !loading && requests.length === 0 && !error && !notice && !drawerId && !focus.missing) {
    return null;
  }

  // The Sales list stands in a card of the Customer requests page, which carries its title and its count.
  const salesList = stage === 'sales' && view !== 'cards';
  return (
    <section aria-label={STAGE_TITLE[stage]} className={stage === 'sales' ? 'space-y-3' : 'space-y-3 rounded-panel border border-slate-200 bg-white p-4 shadow-sm'}>
      <header className={`flex items-center gap-2 ${stage === 'sales' ? 'justify-end' : 'justify-between'}`}>
        {stage !== 'sales' && <h2 className="font-display text-sm font-bold text-slate-900">{STAGE_TITLE[stage]}</h2>}
        <div className="flex items-center gap-2">
          {stage === 'technical_office' && orgMe && orgMe.isSupervisor && orgMe.coworkers.length > 0 && (
            <CoworkerFilter coworkers={orgMe.coworkers} value={coworkerUserId} onChange={setCoworkerUserId} />
          )}
          <QueueViewToggle value={view} onChange={setView} />
          <button type="button" onClick={() => void load()} className={secondary} disabled={loading}>
            <RefreshCw className={`mr-1 inline h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      {stage === 'technical_office' && (
        <CustomCableFilterBar counts={statusCounts} pill={pill} onPill={setPill} search={search} onSearch={setSearch} />
      )}

      {error && (
        <p role="alert" className="flex items-start gap-1.5 rounded-panel border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}
      {identicalWith.length > 0 && (
        <p role="status" className="flex items-start gap-1.5 rounded-panel border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          This BOM is identical to cable {identicalWith.join(', ')}. Check that a separate cable is really needed; you can still continue.
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-start gap-1.5 rounded-panel border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {notice}
        </p>
      )}

      {focus.missing && (
        <p role="status" className="flex items-start gap-1.5 rounded-panel border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          The linked request is not in this list. It may have moved to another stage or is outside your scope.
        </p>
      )}

      {!loading && requests.length === 0 && !error && <p className="text-xs text-slate-500">Nothing is waiting at this stage.</p>}
      {!loading && requests.length > 0 && visibleRequests.length === 0 && (
        <p className="text-xs text-slate-500">No requests match the current filter.</p>
      )}

      <ul className={view === 'cards' ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3' : salesList ? 'eq-rows' : 'space-y-3'}>
        {visibleRequests.map((request) => {
          const busy = busyId === request.id;
          const isHolder = request.holderUserId && request.holderUserId === currentUser?.id;
          const highlighted = focus.highlightId === request.id;
          return (
            <li
              key={request.id}
              id={requestElementId(request.id)}
              aria-current={highlighted ? 'true' : undefined}
              onClick={(e) => {
                focus.release(request.id);
                // Only the summary opens the drawer, never the buttons, selects or inputs inside it.
                const target = e.target as HTMLElement;
                if (target.closest('[data-drawer-trigger]') && !target.closest('button,select,input,textarea,a,label')) setDrawerId(request.id);
              }}
              data-tone={salesList ? salesCableTone(request.state) : undefined}
              className={
                salesList
                  ? `eq-row space-y-2 ${highlighted ? 'ring-2 ring-brand-500/40' : ''}`
                  : `space-y-2 rounded-panel border p-3 text-xs transition-colors ${
                      highlighted ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-500/40' : 'border-slate-200 bg-slate-50/50'
                    }`
              }
            >
              <div data-drawer-trigger className="cursor-pointer">
              {salesList ? (
                <SalesCableRow request={request} statusLabel={STATE_LABEL[request.state] || request.state} onOpen={() => setDrawerId(request.id)} />
              ) : view === 'cards' ? (
                <TicketCard
                  requestNumber={request.requestNumber}
                  customerName={request.customerName || 'Customer'}
                  construction={request.description}
                  stateLabel={STATE_LABEL[request.state] || request.state}
                  processCode={request.processCode}
                  holderName={nameOf(request)}
                  ageLabel={ageOf(request.createdAt)}
                />
              ) : (
              <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] font-bold text-slate-900">
                    {request.inquiryNumber || '—'} · line {request.lineNumber ?? '—'} · {request.requestNumber}
                  </p>
                  <p className="mt-0.5 font-medium text-slate-800">{request.description}</p>
                  <p className="text-[11px] text-slate-500">
                    {request.customerName || 'Customer'}
                    {request.requestedLengthMeters ? ` · ${request.requestedLengthMeters.toLocaleString()} m requested` : ''}
                    {request.createdMaterialNumber ? ` · cable ${request.createdMaterialNumber}` : ''}
                    {stage === 'technical_office' ? ` · ${nameOf(request) ? `Assigned to ${nameOf(request)}` : 'Unassigned'}` : ''}
                  </p>
                  {request.lastReason && <p className="mt-0.5 text-[11px] text-amber-700">Note: {request.lastReason}</p>}
                </div>
                <div className="flex items-center gap-1.5">
                  <ProcessBadge processCode={request.processCode} />
                  <span className=" border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    {STATE_LABEL[request.state] || request.state}
                  </span>
                </div>
              </div>

              </>
              )}
              </div>

              {!salesList && <div className="flex flex-wrap items-center gap-1.5">
                {stage === 'technical_office' && canAssign && canOfferTakeOrAssign(request.state, request.holderUserId, { canDistribute }) && (
                  <select
                    aria-label={`Assign ${request.requestNumber} to`}
                    className="h-9 rounded-field border border-slate-300 bg-white px-2 text-[11px]"
                    value=""
                    disabled={busy}
                    onChange={(e) => {
                      const assignee = e.target.value;
                      if (assignee) void act(request, 'assign', 'Request assigned.', undefined, assignee);
                    }}
                  >
                    <option value="">Assign to…</option>
                    {engineers.map((eng) => (
                      <option key={eng.userId} value={eng.userId}>
                        {eng.name}
                      </option>
                    ))}
                  </select>
                )}
                {stage === 'technical_office' && (
                  <button type="button" className={secondary} onClick={() => setCommentsFor(commentsFor === request.id ? null : request.id)}>
                    Comments
                  </button>
                )}
                {stage === 'technical_office' && (
                  <>
                    {request.state === 'TO_IN_REVIEW' && (isHolder || canApprove) && (
                      <>
                        <button type="button" className={primary} disabled={busy} onClick={() => openCreate(request)}>
                          {request.createdMaterialNumber ? 'Edit cable & BOM' : 'Create cable & BOM'}
                        </button>
                        <button
                          type="button"
                          className={secondary}
                          disabled={busy || !request.createdMaterialNumber}
                          title={request.createdMaterialNumber ? '' : 'Create the cable and BOM first'}
                          onClick={() => void act(request, 'mark_cable_created', 'Submitted for manager approval.')}
                        >
                          Submit for approval
                        </button>
                      </>
                    )}
                    {canOfferRelease(request.state, request.holderUserId, { canDistribute }) && (
                      <button type="button" className={secondary} disabled={busy} onClick={() => void act(request, 'release', 'Request released.')}>
                        Release
                      </button>
                    )}
                    {request.state === 'CABLE_CREATED' && canApprove && (
                      <>
                        <button type="button" className={primary} disabled={busy} onClick={() => void act(request, 'approve', 'Cable approved and sent to Costing.')}>
                          Approve cable
                        </button>
                        <button
                          type="button"
                          className={secondary}
                          disabled={busy || !request.holderUserId}
                          title={request.holderUserId ? '' : 'No engineer holds this request'}
                          onClick={() => setReasonFor({ id: request.id, action: 'return_to_engineer', text: '' })}
                        >
                          Return to engineer
                        </button>
                      </>
                    )}
                    {request.state === 'CABLE_CREATED' && !canApprove && (
                      <span className="self-center text-[11px] text-slate-500">Submitted. Awaiting Tech Lead approval.</span>
                    )}
                    {canApprove && (
                      <button
                        type="button"
                        className={danger}
                        disabled={busy}
                        onClick={() => setReasonFor({ id: request.id, action: 'reject', text: '' })}
                      >
                        Reject
                      </button>
                    )}
                  </>
                )}

                {stage === 'costing' && request.state === 'COSTING_IN_PROGRESS' && (
                  <>
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy || !request.inquiryId || !request.lineId}
                      onClick={() =>
                        void run(
                          request,
                          () => calculateInquiryLineCost(jwtToken!, request.inquiryId!, request.lineId!),
                          'Costing calculated for this line.'
                        )
                      }
                    >
                      {request.lineCosted ? 'Recalculate costing' : 'Run costing'}
                    </button>
                    <button
                      type="button"
                      className={primary}
                      disabled={busy || !request.lineCosted}
                      title={request.lineCosted ? '' : 'Run costing first'}
                      onClick={() =>
                        void act(
                          request,
                          'complete_costing',
                          requiresCostingApproval(request.processCode) && !canApproveCosting ? 'Submitted for Costing manager approval.' : 'Costing completed — pending TO Manager release.'
                        )
                      }
                    >
                      {requiresCostingApproval(request.processCode) && !canApproveCosting ? 'Submit for approval' : 'Complete costing'}
                    </button>
                    <button
                      type="button"
                      className={danger}
                      disabled={busy}
                      onClick={() => setReasonFor({ id: request.id, action: 'return_to_to', text: '' })}
                    >
                      Return to Technical Office
                    </button>
                  </>
                )}

                {stage === 'costing' && request.state === 'COSTING_APPROVAL' && (
                  <>
                    {canApproveCosting ? (
                      <>
                        <button
                          type="button"
                          className={primary}
                          disabled={busy}
                          onClick={() => void act(request, 'approve_costing', 'Costing approved — sent to Sales.')}
                        >
                          Approve costing
                        </button>
                        <button
                          type="button"
                          className={danger}
                          disabled={busy}
                          onClick={() => setReasonFor({ id: request.id, action: 'return_costing', text: '' })}
                        >
                          Return to Costing
                        </button>
                      </>
                    ) : (
                      <span className="self-center text-[11px] text-slate-500">Only the Costing manager or an administrator can approve costing.</span>
                    )}
                  </>
                )}

                {stage === 'sales' && request.state === 'CUSTOMER_APPROVED' && (
                  <span className="inline-flex items-center rounded-chip border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                    Customer approved — create a Sales Order in ERP to fulfil this cable.
                  </span>
                )}

                {stage === 'technical_office' && request.state === 'SALES_READY' && canApprove && (
                  <button
                    type="button"
                    className={primary}
                    disabled={busy || !request.inquiryId}
                    onClick={() =>
                      void run(
                        request,
                        async () => {
                          if (request.inquiryId) {
                            await reviseQuotationIfOfferExistsApi(jwtToken!, request.inquiryId);
                            // rc6: issue the revised offer (price → approve → issue) so the customer can accept it.
                            await approveAndIssueQuotation(jwtToken!, request.inquiryId);
                          }
                          await transitionCustomCableRequestApi(jwtToken!, request.id, 'notify_customer');
                        },
                        'Quotation revised, issued and the customer notified.'
                      )
                    }
                  >
                    Release to Customer
                  </button>
                )}
              </div>}

              {commentsFor === request.id && <RequestCommentsPanel requestId={request.id} token={jwtToken} />}

              {reasonFor?.id === request.id && (
                <div className="space-y-1.5 rounded-field border border-slate-200 bg-white p-2">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Reason (required)
                    <textarea
                      value={reasonFor.text}
                      onChange={(e) => setReasonFor({ ...reasonFor, text: e.target.value })}
                      rows={2}
                      className="mt-1 w-full rounded-field border border-slate-300 p-1.5 text-xs"
                    />
                  </label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className={danger}
                      disabled={busy || !reasonFor.text.trim()}
                      onClick={() => {
                        const target = reasonFor;
                        setReasonFor(null);
                        void act(request, target.action, REASON_DONE[target.action], target.text);
                      }}
                    >
                      {reasonFor.action === 'reject' ? 'Confirm rejection' : 'Confirm return'}
                    </button>
                    <button type="button" className={secondary} onClick={() => setReasonFor(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {createFor === request.id && (
                <CustomCableBomForm
                  requestId={request.id}
                  requestNumber={request.requestNumber}
                  initialMaterialNumber={request.createdMaterialNumber || ''}
                  jwtToken={jwtToken}
                  busy={busy}
                  onSave={(input) => void submitCreate(request, input)}
                  onCancel={() => setCreateFor(null)}
                />
              )}

              {stage === 'sales' && request.inquiryId && <QuotationRevisionDiffPanel inquiryId={request.inquiryId} refreshKey={diffKey} />}
            </li>
          );
        })}
      </ul>

      {drawerId && stage === 'costing' && (
        <CostingRequestDrawer
          requestId={drawerId}
          token={jwtToken}
          statusLabel={(state) => STATE_LABEL[state] || state}
          canApproveCosting={canApproveCosting}
          onClose={() => setDrawerId(null)}
          onCalculated={() => void load()}
          onTransition={async (action, reason) => {
            await transitionCustomCableRequestApi(jwtToken!, drawerId, action, reason);
            setNotice(COSTING_ACTION_DONE[action] ?? 'Request updated.');
            await load();
          }}
        />
      )}
      {drawerId && stage !== 'costing' && (
        <CustomCableRequestDrawer
          requestId={drawerId}
          token={jwtToken}
          statusLabel={(state) => STATE_LABEL[state] || state}
          canApprove={canApprove}
          stage={stage === 'sales' ? 'sales' : 'technical_office'}
          canDistribute={canDistribute}
          engineers={engineers}
          onClose={() => setDrawerId(null)}
          onTransition={async (action, reason, assigneeUserId) => {
            await transitionCustomCableRequestApi(jwtToken!, drawerId, action, reason, assigneeUserId);
            await load();
          }}
          onOpenDesign={(id) => {
            setDrawerId(null);
            if (onOpenDesign) onOpenDesign(id);
            else navigate(vipRequestBuildPath(id));
          }}
          onReviseQuotation={async (inquiryId) => {
            await reviseQuotationIfOfferExistsApi(jwtToken!, inquiryId);
            setDiffKey((k) => k + 1);
          }}
          onOpenQuotation={(inquiryId) => navigate(`/internal/quotations?inquiry=${encodeURIComponent(inquiryId)}`)}
        />
      )}
    </section>
  );
};
