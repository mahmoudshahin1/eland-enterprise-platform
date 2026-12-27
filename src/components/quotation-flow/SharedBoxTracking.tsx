import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ChevronRight } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { ErrorState } from '../ui/ErrorState';
import {
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type FlowListQuery,
  type FlowPage,
  type FlowListRow,
  type TechnicalOfficeFilterOptions,
} from '../../services/quotationFlowApiService';
import { OFFICE_FINISHED_LISTS, OFFICE_LIST_LABEL, STATE_PERIOD_WORDS, officeListKeyOf, statePeriodOf } from '../../domain/dashboardStates';
import { LateBadge } from './LateBadge';
import { flowRolesOf } from './ToFlowModel';
import { useFlowPage } from './ToFlowParts';

export type SharedBoxView = 'shared' | 'tracking';

/** "Region not set" is shown as is; Export rows add their region ("Export / Europe"). */
export function classificationText(row: Pick<FlowListRow, 'classification' | 'classificationSubLabel'>): string {
  const base = row.classification ?? 'Region not set';
  return row.classificationSubLabel ? `${base} / ${row.classificationSubLabel}` : base;
}

/** Time in the department it is in now: working days and clock hours (hold left out). */
export function timeInStageText(row: Pick<FlowListRow, 'timeInStage'>): string {
  const t = row.timeInStage;
  if (!t) return '—';
  // Rounded once, so that 24 hours are never shown beside the days.
  const total = Math.round(t.clockHours);
  const days = Math.floor(total / 24);
  const hours = total - days * 24;
  return `${Math.round(t.workingDays * 10) / 10} working d · ${days > 0 ? `${days} d ` : ''}${hours} h`;
}

export function sharedBoxQuery(view: SharedBoxView, filters: SharedBoxFilters): FlowListQuery {
  return {
    // Shared Box: the whole Technical Office list (in the box, in progress, on hold, at Procurement), taken or not.
    scope: view === 'shared' ? 'all' : 'tracking',
    classification: filters.classification,
    status: filters.status,
    owningDepartment: view === 'shared' ? '' : filters.owningDepartment,
    engineerId: filters.engineerId,
    includeClosed: view === 'tracking' ? filters.includeClosed : undefined,
    pageSize: 20,
  };
}

export interface SharedBoxFilters {
  classification: '' | 'LOCAL' | 'EXPORT' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' | 'NOT_SET';
  status: string;
  owningDepartment: '' | 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING';
  engineerId: string;
  includeClosed: boolean;
}

const CLASSIFICATIONS = ['LOCAL', 'EXPORT', 'EXPORT_EUROPE', 'EXPORT_AFRICA', 'NOT_SET'] as const;
const OWNERS = ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING'] as const;
/** The Tracking filters carried in a dashboard link; a value that is not one of the known ones is dropped. */
export function trackingFiltersFrom(params: URLSearchParams): SharedBoxFilters {
  const c = params.get('classification');
  const o = params.get('owningDepartment');
  return {
    classification: (CLASSIFICATIONS as readonly string[]).includes(c ?? '') ? (c as SharedBoxFilters['classification']) : '',
    status: params.get('status') ?? '',
    owningDepartment: (OWNERS as readonly string[]).includes(o ?? '') ? (o as SharedBoxFilters['owningDepartment']) : '',
    engineerId: '',
    includeClosed: false,
  };
}

const FIELD = 'block min-w-[9.5rem] rounded-btn border border-line-strong bg-white px-3.5 py-2 text-[15px] text-ink disabled:opacity-60';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const NO_FILTERS: SharedBoxFilters = { classification: '', status: '', owningDepartment: '', engineerId: '', includeClosed: false };

/**
 * R13-3, rule 4: the Shared Box (everything the Technical Office owns, taken or not) and Tracking (every quotation that
 * went to the Technical Office, wherever it is now). A row someone else owns opens read-only with its banner.
 */
export const SharedBoxTracking: React.FC<{ unfolded?: boolean }> = ({ unfolded }) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const token = jwtToken || '';
  // R13-12: the manager dashboard's numbers open Tracking with the filter they counted (?view=tracking&classification=…).
  const fromLink = params.get('view') === 'tracking';
  const [view, setView] = useState<SharedBoxView>(fromLink ? 'tracking' : 'shared');
  const [filters, setFilters] = useState<SharedBoxFilters>(() => (fromLink ? trackingFiltersFrom(params) : NO_FILTERS));
  const [options, setOptions] = useState<TechnicalOfficeFilterOptions | null>(null);
  // R13-15: a figure of the dashboard opens Tracking on exactly what it counted (?state=, &period= for finished work), first on the page.
  const counted = officeListKeyOf(params.get('state'));
  const period = statePeriodOf(params.get('period'));
  const finishedList = counted !== null && OFFICE_FINISHED_LISTS.includes(counted);
  const key = JSON.stringify([view, filters, counted, period]);
  const list = useFlowPage(
    (page) => quotationFlowApi.technicalOfficeList(token, { ...sharedBoxQuery(view, filters), ...(counted ? { scope: 'all', state: counted, ...(finishedList ? { period } : {}) } : {}), page }),
    [key, token]
  );
  const clearCounted = () => {
    const next = new URLSearchParams(params);
    next.delete('state');
    next.delete('period');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    quotationFlowApi.technicalOfficeFilterOptions(token).then(setOptions).catch(() => setOptions(null));
  }, [token]);

  const set = <K extends keyof SharedBoxFilters>(name: K, value: SharedBoxFilters[K]) => setFilters((f) => ({ ...f, [name]: value }));
  const rows = list.data?.rows ?? [];
  // The other tab's count, so both carry one (its first row is all that is read).
  const otherView: SharedBoxView = view === 'shared' ? 'tracking' : 'shared';
  // Only the page of its own draws both counts.
  const other = useFlowPage(
    (page) => (unfolded ? quotationFlowApi.technicalOfficeList(token, { ...sharedBoxQuery(otherView, NO_FILTERS), page, pageSize: 1 }) : Promise.resolve(null as unknown as FlowPage)),
    [otherView, token]
  );
  const countOf = (id: SharedBoxView) => (id === view ? list.data?.total : other.data?.total);

  // Under the manager's Incoming list it is folded, as drawn; a link that asks for something in it opens it.
  const folds = !unfolded && Boolean(flowRolesOf(currentUser).technicalOfficeManager);
  const tabs = (
    <div className="eq-tabs flex gap-1 border-b border-line" role="tablist">
      {([['shared', 'Shared Box'], ['tracking', 'Tracking']] as const).map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={view === id} className={`data-[count]:after:ml-1.5 data-[count]:after:rounded-chip data-[count]:after:bg-brand-50 data-[count]:after:px-2 data-[count]:after:text-[12px] data-[count]:after:text-ink data-[count]:after:content-[attr(data-count)] ${view === id ? 'is-on' : ''}`} data-count={countOf(id)} onClick={() => { setView(id); if (counted) clearCounted(); }} data-testid={`shared-tab-${id}`}>
          {label}
        </button>
      ))}
    </div>
  );
  const body = (
    <>
      {!unfolded && tabs}
      {counted && (
        <p className="flex flex-wrap items-center gap-2 border border-line bg-brand-surface px-3 py-2 text-[13px] text-ink" data-testid="tracking-state-filter">
          <span>
            Showing: {OFFICE_LIST_LABEL[counted]}
            {finishedList ? ` ${STATE_PERIOD_WORDS[period]}` : ''}
            {list.data ? ` (${list.data.total})` : ''}
          </span>
          <button type="button" className="text-brand-500 hover:underline" onClick={clearCounted}>Clear</button>
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        <label>
          <span className="mb-1 block font-semibold">Classification</span>
          <select className={FIELD} value={filters.classification} onChange={(e) => set('classification', e.target.value as SharedBoxFilters['classification'])}>
            <option value="">All</option>
            <option value="LOCAL">Local</option>
            <option value="EXPORT">Export</option>
            <option value="EXPORT_EUROPE">Export Europe</option>
            <option value="EXPORT_AFRICA">Export Africa</option>
            <option value="NOT_SET">Region not set</option>
          </select>
        </label>
        <label>
          <span className="mb-1 block font-semibold">Status</span>
          <select className={FIELD} value={filters.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">All</option>
            <option value="IN_BOX">In the box</option>
            <option value="IN_PROGRESS">In progress</option>
            <option value="ON_HOLD">On hold</option>
            <option value="AT_PROCUREMENT">At Procurement</option>
            {view === 'tracking' && <option value="RELEASED">Released</option>}
            {view === 'tracking' && <option value="RETURNED_TO_SALES">Returned to Sales</option>}
          </select>
        </label>
        {view === 'tracking' && (
          <label>
            <span className="mb-1 block font-semibold">Owning department</span>
            <select className={FIELD} value={filters.owningDepartment} onChange={(e) => set('owningDepartment', e.target.value as SharedBoxFilters['owningDepartment'])}>
              <option value="">All</option>
              <option value="SALES">Sales</option>
              <option value="TECHNICAL_OFFICE">Technical Office</option>
              <option value="PROCUREMENT">Procurement</option>
              <option value="COSTING">Costing</option>
            </select>
          </label>
        )}
        <label>
          <span className="mb-1 block font-semibold">Engineer</span>
          <select className={FIELD} value={filters.engineerId} disabled={finishedList} title={finishedList ? 'Finished work has no engineer holding it' : undefined} onChange={(e) => set('engineerId', e.target.value)}>
            <option value="">All</option>
            <option value="none">Unassigned</option>
            {(options?.engineers ?? []).map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        </label>
        {view === 'tracking' && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={filters.includeClosed} onChange={(e) => set('includeClosed', e.target.checked)} />
            Show Rejected and Issued
          </label>
        )}
      </div>
      {list.error && <ErrorState title="The list could not be loaded" message={list.error} />}
      <div className="overflow-x-auto">
        <table className="eq-table eq-table-rows eq-wrap-narrow eq-stack-phone w-full" data-testid="shared-box-table">
          <caption className="sr-only">{view === 'shared' ? 'Shared Box' : 'Tracking'}</caption>
          <thead>
            <tr>
              <th>Quotation</th>
              <th>Classification</th>
              <th>Status</th>
              <th>Owning department</th>
              <th>Engineer</th>
              <th>Time in stage</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="py-4 text-center text-slate-500">{list.loading ? 'Loading…' : 'Nothing matches.'}</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row.inquiryId} className="eq-row cursor-pointer" data-tone={row.late ? 'late' : row.toStatus === 'ON_HOLD' ? 'warn' : 'info'} data-late={row.late ? 'true' : undefined} onClick={() => navigate(quotationFlowLinks.technicalOffice(row.inquiryId))} data-testid="shared-box-row">
                <td data-label="Quotation" className="whitespace-nowrap"><span className={`eq-row-no font-semibold ${row.late ? '' : 'text-brand-500'}`}>{row.inquiryNumber} V{row.versionNo}</span></td>
                <td data-label="Classification">{classificationText(row)}</td>
                <td data-label="Status" className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <Badge tone={row.toStatus === 'ON_HOLD' ? 'near' : 'info'}>{row.toStatusLabel}</Badge>
                    <LateBadge late={row.late} lateDepartment={row.lateDepartment} />
                  </span>
                </td>
                <td data-label="Owning department">{row.owner?.label ?? row.stageLabel}</td>
                <td data-label="Engineer">
                  {row.engineerName ? (
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>{initials(row.engineerName)}</span>
                      {row.engineerName}
                    </span>
                  ) : 'Unassigned'}
                </td>
                <td data-label="Time in stage" className="whitespace-nowrap">{timeInStageText(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && list.data.total > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2 text-[13px]">
          <span className="mr-auto tabular-nums text-muted">
            {(list.page - 1) * list.data.pageSize + 1}–{Math.min(list.page * list.data.pageSize, list.data.total)} of {list.data.total}
          </span>
          <button type="button" className="eq-btn2" disabled={list.page <= 1} onClick={() => list.goTo(list.page - 1)}>Previous</button>
          <span>Page {list.page}</span>
          <button type="button" className="eq-btn2" disabled={list.page * list.data.pageSize >= list.data.total} onClick={() => list.goTo(list.page + 1)}>Next</button>
        </div>
      )}
    </>
  );

  if (folds) {
    return (
      <details className={`eq-panel group p-0 ${counted ? 'order-first' : ''}`} open={counted !== null || fromLink || undefined} aria-label="Shared Box and Tracking" data-testid="shared-box-tracking">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3.5 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-4 w-4 flex-none text-brand-500 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
          <span>
            <span className="block font-semibold text-ink">Shared Box and Tracking</span>
            <span className="block text-[13px] text-muted">Everything the Technical Office owns, and every quotation that went to it</span>
          </span>
        </summary>
        <div className="space-y-3 border-t border-line p-4">
          <button type="button" className="eq-btn2" onClick={() => navigate('/internal/technical-office?tab=incoming&page=shared-box')}>Open on its own page</button>
          {body}
        </div>
      </details>
    );
  }
  const card = (
    <section className={`eq-panel space-y-3 p-4 ${counted ? 'order-first' : ''}`} aria-label="Shared Box and Tracking" data-testid="shared-box-tracking">
      {body}
    </section>
  );
  return unfolded ? (
    <div className="space-y-3">
      {tabs}
      {card}
    </div>
  ) : (
    card
  );
};

export { flowErrorMessage };
