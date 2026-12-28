import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CableMarks } from './CableMarks';
import { PriceRequestsPanel } from './PriceRequestsPanel';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { ErrorState } from '../ui/ErrorState';
import { PageHeader } from '../ui/PageHeader';
import {
  ACTION_LABEL,
  flowErrorMessage,
  quotationFlowApi,
  type FlowAction,
  type QuotationFlowDetail,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { FlowTracker } from './FlowTracker';
import { FlowHistory } from './FlowHistory';
import { ReadOnlyBanner } from './ReadOnlyBanner';
import { OlderVersionBanner } from './OlderVersionBanner';
import { TechQuoteChat } from './QuotationChat';
import { PlanningFilters, EMPTY_PLANNING_FILTER, type PlanningFilterValue } from './PlanningFilters';
import { WorkflowButton, WorkflowModal } from './WorkflowButton';
import { ToFlowFilters, ToFlowTable, useFlowPage, type ToFlowColumn } from './ToFlowParts';
import { EMPTY_FILTER, type FlowFilterValue } from './ToFlowModel';
import { DEPT_BOX_TEXT, DEPT_SHOWS_TECHNICAL_VIEW, splitDeptActions, type DeptBoxDepartment, type CostingScope } from './DeptBoxModel';
import { CostPreviewAndFinish } from './CostPreviewPanel';
import { Steps } from '../ui/Steps';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { flowRouteSteps } from './FlowRoute';
import { CostingTechnicalView } from './CostingTechnicalView';

const PAGE_SIZE = 20;

const COLUMNS: Record<DeptBoxDepartment, ToFlowColumn[]> = {
  procurement: ['quotation', 'customer', 'region', 'priority', 'holder', 'lastAction', 'lastComment'],
  costing: ['quotation', 'customer', 'region', 'priority', 'from', 'deptDays', 'sales', 'lastAction', 'lastComment'],
  planning: ['quotation', 'customer', 'region', 'priority', 'status', 'owner', 'engineer', 'arrived', 'released', 'salesOrder'],
};

/** What the costing of a quotation rests on, as far as its detail shows it. */
const costingBasisOf = (d: QuotationFlowDetail) => JSON.stringify([d.inquiryId, d.versionNo, d.stage, d.technicalSummary ?? null]);

/**
 * One box for the departments on the Technical Office path: Procurement answers the engineer,
 * Costing answers Sales or finishes the costing, Planning reads what was released. Selecting a
 * quotation shows its progress tracker; the buttons come from what the server says this user may do.
 * Costing also sees, under the list, the quotation's technical view: cables, drums, containers,
 * the engineer's comment and the files.
 */
export const DepartmentQuotationBox: React.FC<{
  department: DeptBoxDepartment;
  selectedId: string | null;
  onSelect: (inquiryId: string | null) => void;
  /** Costing: the part of the box a link opens on (`?scope=released|questions`, the home page's cards). */
  initialScope?: CostingScope;
  /** R13 step 6L: open on "Late only" (`?late=1`, the overview's late card). */
  initialLate?: boolean;
}> = ({ department, selectedId, onSelect, initialScope = 'all', initialLate = false }) => {
  const { jwtToken } = useAuth();
  const token = jwtToken || '';
  const text = DEPT_BOX_TEXT[department];
  const [filter, setFilter] = useState<FlowFilterValue>(EMPTY_FILTER);
  const [scope, setScope] = useState<CostingScope>(initialScope);
  const [lateOnly, setLateOnly] = useState(initialLate);
  const [planning, setPlanning] = useState<PlanningFilterValue>(EMPTY_PLANNING_FILTER);
  const [detail, setDetail] = useState<QuotationFlowDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [action, setAction] = useState<FlowAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Moves when a live refresh brings other cables, drums or stage: the cost preview then says it is out of date.
  const [liveChange, setLiveChange] = useState(0);
  const costedOn = useRef('');
  // Below the xl layout the selected quotation sits under the list: bring it into view when one is picked there.
  const selectedPanelRef = useRef<HTMLElement | null>(null);
  const scrollToSelected = useRef(false);
  const scrollSelectedIntoView = () => {
    const panel = selectedPanelRef.current;
    const wide = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1280px)').matches;
    if (!wide && panel && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const pickFromList = (id: string | null) => {
    // Open again on the row already selected: the id does not change, so scroll now.
    if (id && id === selectedId) {
      scrollToSelected.current = false;
      scrollSelectedIntoView();
      return;
    }
    scrollToSelected.current = Boolean(id);
    onSelect(id);
  };
  useEffect(() => {
    if (!scrollToSelected.current || !selectedId) return;
    scrollToSelected.current = false;
    scrollSelectedIntoView();
  }, [selectedId]);

  const list = useFlowPage(
    (page) =>
      quotationFlowApi.departmentList(token, department, {
        page,
        pageSize: PAGE_SIZE,
        region: filter.region,
        search: filter.search,
        scope: department === 'costing' && scope !== 'all' ? scope : undefined,
        // The server decides which quotations are late here (the same rule as the Late word on the rows).
        lateOnly: department !== 'planning' && lateOnly ? true : undefined,
        ...(department === 'planning'
          ? {
              status: planning.status || undefined,
              owningDepartment: planning.owningDepartment || undefined,
              hasSalesOrder: planning.hasSalesOrder === '' ? undefined : planning.hasSalesOrder === 'yes',
            }
          : {}),
      }),
    [token, department, filter.region, filter.search, scope, lateOnly, planning.status, planning.owningDepartment, planning.hasSalesOrder]
  );

  // Every detail request takes a number: only the newest one, for the quotation still open, may fill the panel
  // (a slow reply for the previous selection never replaces the one the user just opened).
  const detailSeq = useRef(0);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const isCurrent = (seq: number, id: string) => seq === detailSeq.current && selectedRef.current === id;

  const loadDetail = useCallback(
    async (id: string | null) => {
      const seq = ++detailSeq.current;
      if (!id || !token) {
        setDetail(null);
        setDetailError(null);
        return;
      }
      setDetailLoading(true);
      setDetailError(null);
      try {
        const next = await quotationFlowApi.detail(token, id);
        if (isCurrent(seq, id)) setDetail(next);
      } catch (e) {
        if (!isCurrent(seq, id)) return;
        setDetail(null);
        setDetailError(flowErrorMessage(e, 'This quotation could not be opened.'));
      } finally {
        if (selectedRef.current === id) setDetailLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token]
  );

  // A new selection clears the previous quotation's panel (and its action buttons) while the new one loads;
  // a new token for the same selection reloads quietly.
  const panelFor = useRef(selectedId);
  useEffect(() => {
    if (panelFor.current !== selectedId) {
      panelFor.current = selectedId;
      setDetail(null);
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Live refresh (item 8): the box and the open quotation follow changes made by others, quietly
  // (no loading state) and never while an action dialog or a field is open.
  useLiveRefresh(
    [liveTopics.quotations],
    () => {
      void list.reload();
      const id = selectedRef.current;
      if (id && token) {
        const seq = ++detailSeq.current;
        quotationFlowApi
          .detail(token, id)
          .then((next) => {
            if (!isCurrent(seq, id)) return;
            if (costedOn.current && costedOn.current !== costingBasisOf(next)) setLiveChange((n) => n + 1);
            setDetail(next);
          })
          .catch(() => undefined);
      }
    },
    { fallbackMs: 30_000, enabled: Boolean(token), paused: Boolean(action) }
  );

  costedOn.current = detail ? costingBasisOf(detail) : '';
  const selectedOrder = department === 'planning' ? list.data?.rows.find((r) => r.inquiryId === selectedId)?.salesOrder ?? null : null;
  const { top: buttons, afterPreview } = detail ? splitDeptActions(department, detail.availableActions) : { top: [], afterPreview: [] };

  const onDone = async (done: FlowAction) => {
    setAction(null);
    setNotice(`${ACTION_DONE_LABEL[done]}: ${detail?.inquiryNumber ?? 'the quotation'} V${detail?.versionNo ?? ''}. ${text.doneHint}`.trim());
    setReloadKey((k) => k + 1);
    await Promise.all([list.reload(), loadDetail(selectedId)]);
  };

  // Costing's design: an open quotation is a page of its own. The list stays mounted (its filters and page), only hidden.
  const ownPage = department === 'costing' && Boolean(selectedId);
  // Calculate, Costing done and its note are drawn in the page header by the cost preview under it.
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [noteSlot, setNoteSlot] = useState<HTMLDivElement | null>(null);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const commentsRef = useRef<HTMLDivElement | null>(null);
  const goTo = (el: HTMLElement | null) => el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });

  const headerActions = (
    <>
      <RowMenu label="More" text="More" testId="costing-more">
        {detail && (
          <>
            <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => setWorkflowOpen(true)} data-testid="workflow-button">Workflow</button>
            <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => goTo(historyRef.current)}>History</button>
            <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => goTo(commentsRef.current)}>Comments</button>
          </>
        )}
        <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => onSelect(null)}>Close</button>
      </RowMenu>
      {/* A reply is the main step while Costing only answers; with Costing done on the page, that is the main one. */}
      {buttons.map((a) => (
        <button key={a} type="button" className={a === 'costing_reply' && afterPreview.length === 0 ? 'eq-btn' : 'eq-btn2'} onClick={() => setAction(a)}>
          {ACTION_LABEL[a]}
        </button>
      ))}
      <div ref={setHeaderSlot} className="contents" />
    </>
  );

  const history = detail && (
    <>
      <FlowTracker flow={detail} onOpenVersion={(id) => onSelect(id)} />
      <div ref={historyRef} className="eq-panel space-y-2 px-4 py-3">
        <h3 className="font-bold text-ink">History</h3>
        <FlowHistory events={detail.events} />
      </div>
    </>
  );
  const banners = detail && (
    <>
      <ReadOnlyBanner text={detail.readOnlyBanner} />
      <OlderVersionBanner detail={detail} onOpenVersion={(id) => onSelect(id)} />
    </>
  );

  return (
    <div className="space-y-4" data-testid={`dept-box-${department}`}>
      {ownPage && (
        <PageHeader
          actions={headerActions}
          title={detail ? `Quotation ${detail.inquiryNumber} · V${detail.versionNo}` : 'Quotation'}
          breadcrumbs={[{ label: 'Costing' }, { label: text.title, onClick: () => onSelect(null) }, ...(detail ? [{ label: detail.inquiryNumber }] : [])]}
          description={detail?.marketRegionLabel || undefined}
          className="mb-0"
        />
      )}
      {ownPage && <div ref={setNoteSlot} className="text-right empty:hidden" />}
      {ownPage && detail && (
        <>
          <section className="eq-panel px-4 py-3" aria-label="Where the quotation is">
            <Steps items={flowRouteSteps(detail)} label="Where the quotation is" testId="costing-stage-strip" />
            {detail.whereNow && <p className="mt-2 text-[14px] text-ink">{detail.whereNow}</p>}
          </section>
          {banners}
          {buttons.length === 0 && afterPreview.length === 0 && <p className="px-1 text-[13px] text-slate-600">{text.readOnly}</p>}
          <WorkflowModal inquiryId={detail.inquiryId} open={workflowOpen} onClose={() => setWorkflowOpen(false)} />
        </>
      )}
      {notice && (
        <div role="status" className="rounded-field border border-line bg-brand-50 px-4 py-2.5 text-[14px] text-ink">
          {notice}
        </div>
      )}
      {department === 'procurement' && <PriceRequestsPanel token={token} />}
      {/* The list takes the whole width: beside a panel its columns were cut off. The open quotation follows under it. */}
      <div className="grid grid-cols-1 gap-4">
        <section className={`eq-panel px-4 py-3 ${department === 'costing' ? 'flex flex-wrap items-end gap-3' : 'space-y-3'}`} aria-label={`${text.title} filters`} data-testid="dept-filters" hidden={ownPage}>
          {department === 'costing' && (
            <div>
              <span className="mb-1 block text-[12px] font-semibold text-muted">Quotations</span>
              <div role="group" aria-label="Which quotations" className="eq-seg flex-wrap">
                {(['released', 'questions', 'all'] as CostingScope[]).map((s) => (
                  <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)}>
                    {s === 'released' ? 'Released' : s === 'questions' ? 'Questions from Sales' : 'All'}
                  </button>
                ))}
              </div>
            </div>
          )}
            {department === 'planning' && <PlanningFilters value={planning} onChange={setPlanning} />}
            <div className={department === 'costing' ? 'min-w-0 flex-1' : undefined}>
              <ToFlowFilters
                value={filter}
                onChange={setFilter}
                showPriority={false}
                trailing={
                  <>
                    {department !== 'planning' && (
                      <label className="flex items-center gap-1.5 self-end pb-1.5 text-[13px] text-slate-800">
                        <input type="checkbox" checked={lateOnly} onChange={(e) => setLateOnly(e.target.checked)} data-testid="dept-late-only" /> Late only
                      </label>
                    )}
                    <button
                      type="button"
                      className="eq-btn2"
                      onClick={() => {
                        setReloadKey((k) => k + 1);
                        void Promise.all([list.reload(), loadDetail(selectedId)]);
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
                    </button>
                  </>
                }
              />
            </div>
        </section>

        <section className="eq-panel p-0" aria-label={text.title} hidden={ownPage}>
          <header className="border-b border-line px-4 py-3">
            <h2 className="eq-h2">{text.title}</h2>
            <p className="text-[12px] text-muted">{text.subtitle}</p>
          </header>
          {list.error && <ErrorState className="m-3" title={`${text.title} could not be loaded`} message={list.error} next="Press Refresh to try again." />}
          <ToFlowTable
            testId={`dept-table-${department}`}
            showLate={department !== 'planning'}
            caption={text.title}
            columns={COLUMNS[department]}
            rows={list.data?.rows || []}
            loading={list.loading}
            emptyText={text.empty}
            selectedId={selectedId}
            actionsStart={department === 'costing'}
            renderActions={(row) => (
              <div className={`flex items-center gap-1.5 ${department === 'costing' ? 'justify-start' : 'justify-end'}`}>
                <button
                  type="button"
                  className="eq-btn2 whitespace-nowrap !bg-tint"
                  onClick={() => {
                    setNotice(null);
                    pickFromList(row.inquiryId);
                  }}
                  aria-label={`Open ${row.inquiryNumber} V${row.versionNo}`}
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden /> Open
                </button>
                <WorkflowButton inquiryId={row.inquiryId} compact />
              </div>
            )}
            onOpen={(row) => {
              setNotice(null);
              pickFromList(row.inquiryId === selectedId ? null : row.inquiryId);
            }}
            page={list.data ? { page: list.page, pageSize: list.data.pageSize, total: list.data.total, onPage: list.goTo } : undefined}
          />
        </section>

        {!(ownPage && detail) && <aside ref={selectedPanelRef} className="space-y-3 scroll-mt-4" aria-label="Selected quotation">
          {!selectedId ? (
            // Costing's list says what to do by itself (final design: no line under it).
            department === 'costing' ? null : <p className="eq-muted px-1">{text.pick}</p>
          ) : detailError ? (
            <ErrorState title="This quotation could not be opened" message={detailError} next="Pick it again or press Refresh." />
          ) : !detail ? (
            <div className="eq-panel px-4 py-8 text-center text-[13px] text-slate-500">{detailLoading ? 'Loading…' : text.pick}</div>
          ) : (
            <>
              <div className="eq-panel flex flex-wrap items-center gap-2 px-4 py-3">
                {buttons.length > 0 ? (
                  buttons.map((a, i) => (
                    <button key={a} type="button" className={i === 0 ? 'eq-btn' : 'eq-btn2'} onClick={() => setAction(a)}>
                      {ACTION_LABEL[a]}
                    </button>
                  ))
                ) : (
                  <span className="text-[13px] text-slate-600">{text.readOnly}</span>
                )}
                {department === 'planning' && selectedOrder && (
                  <a className="eq-btn2" href={`/internal/order-release?order=${encodeURIComponent(selectedOrder.id)}`} data-testid="planning-open-order">
                    Open order
                  </a>
                )}
                <WorkflowButton inquiryId={detail.inquiryId} className="eq-btn2 ml-auto" />
                <button type="button" className="eq-btn2" onClick={() => onSelect(null)}>
                  Close
                </button>
              </div>
              {banners}
              {history}
            </>
          )}
        </aside>}
      </div>

      {detail && <CableMarks token={token} inquiryId={detail.inquiryId} reloadKey={reloadKey} onPriceAgain={afterPreview.length > 0 ? () => setReloadKey((k) => k + 1) : undefined} />}
      {detail && afterPreview.length > 0 && (
        <CostPreviewAndFinish token={token} inquiryId={detail.inquiryId} reloadKey={reloadKey} changeKey={liveChange} actions={afterPreview} onAction={setAction} headerSlot={headerSlot} noteSlot={noteSlot} />
      )}
      {detail && DEPT_SHOWS_TECHNICAL_VIEW[department] && <CostingTechnicalView token={token} flow={detail} reloadKey={reloadKey} />}
      <div ref={commentsRef} className="empty:hidden">
      {detail && (
        <TechQuoteChat
          token={token}
          inquiryId={detail.inquiryId}
          title="Comments"
          placeholder={department === 'planning' ? 'Ask a department a question…' : 'Write to another department…'}
          onChanged={() => {
            setReloadKey((k) => k + 1);
            void Promise.all([list.reload(), loadDetail(selectedId)]);
          }}
        />
      )}
      </div>
      {ownPage && detail && (
        <aside ref={selectedPanelRef} className="space-y-3 scroll-mt-4" aria-label="Selected quotation">
          {history}
        </aside>
      )}

      {detail && action && (
        <FlowActionDialog
          token={token}
          inquiryId={detail.inquiryId}
          action={action}
          onClose={() => setAction(null)}
          onDone={(a) => void onDone(a)}
        />
      )}
    </div>
  );
};
