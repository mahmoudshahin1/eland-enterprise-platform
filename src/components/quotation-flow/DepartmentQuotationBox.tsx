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
import { WorkflowButton } from './WorkflowButton';
import { ToFlowFilters, ToFlowTable, useFlowPage, type ToFlowColumn } from './ToFlowParts';
import { EMPTY_FILTER, type FlowFilterValue } from './ToFlowModel';
import { COSTING_DONE_BELOW_HINT, DEPT_BOX_TEXT, DEPT_SHOWS_TECHNICAL_VIEW, splitDeptActions, type DeptBoxDepartment, type CostingScope } from './DeptBoxModel';
import { CostPreviewAndFinish } from './CostPreviewPanel';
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

  return (
    <div className="space-y-4" data-testid={`dept-box-${department}`}>
      {ownPage && (
        <PageHeader
          title={detail ? `Quotation ${detail.inquiryNumber} · V${detail.versionNo}` : 'Quotation'}
          breadcrumbs={[{ label: 'Costing' }, { label: text.title, onClick: () => onSelect(null) }, ...(detail ? [{ label: detail.inquiryNumber }] : [])]}
          description={detail ? [detail.marketRegionLabel, detail.whereNow].filter(Boolean).join(' · ') : undefined}
          className="mb-0"
        />
      )}
      {notice && (
        <div role="status" className="rounded-field border border-line bg-brand-50 px-4 py-2.5 text-[14px] text-ink">
          {notice}
        </div>
      )}
      {department === 'procurement' && <PriceRequestsPanel token={token} />}
      {/* The list takes the whole width: beside a panel its columns were cut off. The open quotation follows under it. */}
      <div className="grid grid-cols-1 gap-4">
        <section className="eq-panel space-y-3 px-4 py-3" aria-label={`${text.title} filters`} data-testid="dept-filters" hidden={ownPage}>
              {department === 'costing' && (
                <div role="group" aria-label="Which quotations" className="inline-flex overflow-hidden rounded-btn border border-line">
                  {(['released', 'questions', 'all'] as CostingScope[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={scope === s}
                      onClick={() => setScope(s)}
                      className={`px-3 py-1.5 text-[12px] font-semibold ${scope === s ? 'bg-brand-500 text-white' : 'bg-white text-brand-500'}`}
                    >
                      {s === 'released' ? 'Released' : s === 'questions' ? 'Questions from Sales' : 'All'}
                    </button>
                  ))}
                </div>
              )}
            {department === 'planning' && <PlanningFilters value={planning} onChange={setPlanning} />}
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
            renderActions={(row) => (
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  className="eq-btn2 whitespace-nowrap !bg-tint"
                  onClick={() => {
                    setNotice(null);
                    pickFromList(row.inquiryId);
                  }}
                  aria-label={`Open ${row.inquiryNumber} V${row.versionNo}`}
                >
                  Open <ChevronRight className="h-3.5 w-3.5" aria-hidden />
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

        <aside ref={selectedPanelRef} className="space-y-3 scroll-mt-4" aria-label="Selected quotation">
          {!selectedId ? (
            <p className="eq-muted px-1">{text.pick}</p>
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
                  <span className="text-[13px] text-slate-600">{afterPreview.length > 0 ? COSTING_DONE_BELOW_HINT : text.readOnly}</span>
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
              <ReadOnlyBanner text={detail.readOnlyBanner} />
              <OlderVersionBanner detail={detail} onOpenVersion={(id) => onSelect(id)} />
              <FlowTracker flow={detail} onOpenVersion={(id) => onSelect(id)} />
              <div className="eq-panel space-y-2 px-4 py-3">
                <h3 className="font-bold text-ink">History</h3>
                <FlowHistory events={detail.events} />
              </div>
            </>
          )}
        </aside>
      </div>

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
      {detail && <CableMarks token={token} inquiryId={detail.inquiryId} reloadKey={reloadKey} onPriceAgain={afterPreview.length > 0 ? () => setReloadKey((k) => k + 1) : undefined} />}
      {detail && DEPT_SHOWS_TECHNICAL_VIEW[department] && <CostingTechnicalView token={token} flow={detail} reloadKey={reloadKey} />}
      {detail && afterPreview.length > 0 && (
        <CostPreviewAndFinish token={token} inquiryId={detail.inquiryId} reloadKey={reloadKey} changeKey={liveChange} actions={afterPreview} onAction={setAction} />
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
