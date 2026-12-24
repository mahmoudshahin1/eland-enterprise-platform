import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ErrorState } from '../ui/ErrorState';
import {
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type FlowListQuery,
  type FlowListRow,
  type TechnicalOfficeFilterOptions,
} from '../../services/quotationFlowApiService';
import { OFFICE_FINISHED_LISTS, OFFICE_LIST_LABEL, STATE_PERIOD_WORDS, officeListKeyOf, statePeriodOf } from '../../domain/dashboardStates';
import { LateBadge, lateRowClass } from './LateBadge';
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
  const days = Math.floor(t.clockHours / 24);
  const hours = Math.round(t.clockHours - days * 24);
  return `${t.workingDays} working d · ${days > 0 ? `${days} d ` : ''}${hours} h`;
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

const NO_FILTERS: SharedBoxFilters = { classification: '', status: '', owningDepartment: '', engineerId: '', includeClosed: false };

/**
 * R13-3, rule 4: the Shared Box (everything the Technical Office owns, taken or not) and Tracking (every quotation that
 * went to the Technical Office, wherever it is now). A row someone else owns opens read-only with its banner.
 */
export const SharedBoxTracking: React.FC = () => {
  const { jwtToken } = useAuth();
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

  return (
    <section className={`eq-panel space-y-3 p-4 ${counted ? 'order-first' : ''}`} aria-label="Shared Box and Tracking" data-testid="shared-box-tracking">
      <div className="flex gap-2" role="tablist">
        {([['shared', 'Shared Box'], ['tracking', 'Tracking']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? 'eq-btn' : 'eq-btn2'} onClick={() => { setView(id); if (counted) clearCounted(); }} data-testid={`shared-tab-${id}`}>
            {label}
          </button>
        ))}
      </div>
      {counted && (
        <p className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#002f60]" data-testid="tracking-state-filter">
          <span>
            Showing: {OFFICE_LIST_LABEL[counted]}
            {finishedList ? ` ${STATE_PERIOD_WORDS[period]}` : ''}
            {list.data ? ` (${list.data.total})` : ''}
          </span>
          <button type="button" className="text-[#0050a2] hover:underline" onClick={clearCounted}>Clear</button>
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        <label>
          <span className="mb-1 block font-semibold">Classification</span>
          <select className="border border-[#ccdcec] px-2 py-1" value={filters.classification} onChange={(e) => set('classification', e.target.value as SharedBoxFilters['classification'])}>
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
          <select className="border border-[#ccdcec] px-2 py-1" value={filters.status} onChange={(e) => set('status', e.target.value)}>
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
            <select className="border border-[#ccdcec] px-2 py-1" value={filters.owningDepartment} onChange={(e) => set('owningDepartment', e.target.value as SharedBoxFilters['owningDepartment'])}>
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
          <select className="border border-[#ccdcec] px-2 py-1 disabled:opacity-60" value={filters.engineerId} disabled={finishedList} title={finishedList ? 'Finished work has no engineer holding it' : undefined} onChange={(e) => set('engineerId', e.target.value)}>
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
        <table className="w-full text-left text-[13px]" data-testid="shared-box-table">
          <caption className="sr-only">{view === 'shared' ? 'Shared Box' : 'Tracking'}</caption>
          <thead>
            <tr className="border-b border-[#ccdcec] text-[12px] uppercase text-slate-600">
              <th className="py-1.5 pr-3">Quotation</th>
              <th className="pr-3">Classification</th>
              <th className="pr-3">Status</th>
              <th className="pr-3">Owning department</th>
              <th className="pr-3">Engineer</th>
              <th>Time in stage</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="py-4 text-center text-slate-500">{list.loading ? 'Loading…' : 'Nothing matches.'}</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row.inquiryId} className={`cursor-pointer border-b border-[#e6eef7] hover:bg-[#f3f7fb] ${lateRowClass(row)}`} data-late={row.late ? 'true' : undefined} onClick={() => navigate(quotationFlowLinks.technicalOffice(row.inquiryId))} data-testid="shared-box-row">
                <td className="py-1.5 pr-3 font-semibold text-[#002f60]">{row.inquiryNumber} V{row.versionNo}</td>
                <td className="pr-3">{classificationText(row)}</td>
                <td className="pr-3 whitespace-nowrap">{row.toStatusLabel}<LateBadge late={row.late} lateDepartment={row.lateDepartment} /></td>
                <td className="pr-3">{row.owner?.label ?? row.stageLabel}</td>
                <td className="pr-3">{row.engineerName ?? 'Unassigned'}</td>
                <td>{timeInStageText(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.data && list.data.total > list.data.pageSize && (
        <div className="flex items-center justify-end gap-2 text-[13px]">
          <button type="button" className="eq-btn2" disabled={list.page <= 1} onClick={() => list.goTo(list.page - 1)}>Previous</button>
          <span>Page {list.page}</span>
          <button type="button" className="eq-btn2" disabled={list.page * list.data.pageSize >= list.data.total} onClick={() => list.goTo(list.page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
};

export { flowErrorMessage };
