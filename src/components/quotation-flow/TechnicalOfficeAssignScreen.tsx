import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import type { MarketRegion } from '../../services/quotationFlowApiService';
import type { AssignRow, AssignSource, AssignView } from '../../services/technicalOfficeDashboardApiService';
import { AssignDialog, AssignTable } from './AssignParts';
import { ASSIGN_CARDS, ASSIGN_VIEW_TITLE, assignRowLink, canAssignRow, cardCount, engineerChoices, isAssignSource, isAssignView } from './AssignModel';
import { ToFlowFilters, useTechnicalOfficeFilterOptions } from './ToFlowFilters';
import { EMPTY_FILTER, type FlowFilterValue } from './ToFlowModel';
import { useAssignScreen } from './useAssignScreen';
import { parseHolder, parseYmd } from '../dashboard/dashboardLinks';
import { cairoYmd } from '../../domain/technicalOfficeMetrics';
import { REGION_LABEL } from '../../domain/quotationFlow';

const isRegion = (v: string | null): v is MarketRegion => v === 'LOCAL' || v === 'EXPORT_EUROPE' || v === 'EXPORT_AFRICA';

const SOURCES: Array<{ value: AssignSource | ''; label: string }> = [
  { value: '', label: 'All' },
  { value: 'SALES', label: 'Sales quotations' },
  { value: 'VIP', label: 'VIP requests' },
];

/**
 * The Technical Office manager's Assign screen (items 1, 19, 34): Sales quotations sent to the office
 * and VIP custom cable requests in one list. The cards are the filter (no tabs); Sales / VIP picks one
 * kind; Search and Refresh sit in one row and the rest behind "More filters". `?view=` and `?source=`
 * open a card from a link (the dashboard's cards and attention items use them).
 */
export const TechnicalOfficeAssignScreen: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = jwtToken || '';
  const askedView = searchParams.get('view');
  const askedSource = searchParams.get('source');
  const [view, setView] = useState<AssignView>(isAssignView(askedView) ? askedView : 'unassigned');
  const [source, setSource] = useState<AssignSource | ''>(isAssignSource(askedSource) ? askedSource : '');
  // A follow-up page's link may carry the engineer or the team's region.
  const [filter, setFilter] = useState<FlowFilterValue>(() => {
    const region = searchParams.get('region');
    return { ...EMPTY_FILTER, engineerId: searchParams.get('engineer') || '', region: isRegion(region) ? region : '' };
  });
  // A follow-up page's link may ask for the work held by a team or by anyone.
  const [holder, setHolder] = useState<string | null>(() => parseHolder(searchParams.get('holder')));
  // The manager's "In the box since yesterday": sent to the office before today.
  const [sentBefore, setSentBefore] = useState<string | null>(() => parseYmd(searchParams.get('sentBefore')));
  const [assigning, setAssigning] = useState<AssignRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const people = useTechnicalOfficeFilterOptions(token);
  const screen = useAssignScreen(token, view, source, filter, holder, sentBefore);
  const summary = screen.summary.data;

  const open = (row: AssignRow) => {
    const link = assignRowLink(row);
    if (link) navigate(link);
  };

  return (
    <div className="space-y-4" data-testid="to-assign-screen">
      {screen.summary.error && <ErrorState title="The counts could not be loaded" message={screen.summary.error} next="Press Refresh to try again." />}
      {notice && (
        <div role="status" className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="assign-cards">
        {ASSIGN_CARDS.map((c) => {
          const counts = summary?.cards[c.view];
          return (
            <DashboardStatCard
              key={c.view}
              size="compact"
              label={c.label}
              value={cardCount(summary, c.view, source) ?? '—'}
              selected={view === c.view}
              onViewAll={() => setView(c.view)}
              viewAllLabel="Show"
              subtitle={
                <span title={c.hint} className={c.view === 'late' && (counts?.total ?? 0) > 0 ? 'text-red-700' : undefined}>
                  {counts ? `${counts.sales} Sales · ${counts.vip} VIP` : c.hint}
                </span>
              }
            />
          );
        })}
      </div>

      <section className="eq-panel p-0" aria-label={ASSIGN_VIEW_TITLE[view]}>
        <div className="space-y-2 border-b border-[#ccdcec] px-4 py-3">
          <h2 className="eq-h2" data-testid="assign-title">
            {ASSIGN_VIEW_TITLE[view]}
            {screen.data && <span className="ml-2 text-[13px] font-normal text-slate-600">({screen.data.total})</span>}
          </h2>
          <ToFlowFilters
            startOpen={Boolean(filter.engineerId || filter.region)}
            value={filter}
            onChange={setFilter}
            extended={{
              statuses: [],
              options: people.options,
              optionsError: people.error,
              onRetryOptions: people.retry,
              showLateOnly: false,
              salesOnlyNote: 'Sales agent, Ref No and Has attachments apply to Sales quotations only; VIP requests are left out while one is set.',
            }}
            inline={
              <div className="inline-flex border border-[#ccdcec]" role="group" aria-label="Show">
                {SOURCES.map((s) => (
                  <button
                    key={s.value || 'all'}
                    type="button"
                    aria-pressed={source === s.value}
                    onClick={() => setSource(s.value)}
                    className={`px-3 py-1.5 text-[12px] font-semibold ${source === s.value ? 'bg-[#0050a2] text-white' : 'bg-white text-[#0050a2]'}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            }
            trailing={
              <button type="button" className="eq-btn2" onClick={() => void screen.refresh()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
              </button>
            }
          />
        </div>
        {holder && (
          <p className="flex flex-wrap items-center gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-4 py-2 text-[13px] text-[#002f60]" data-testid="assign-holder-filter">
            <span>Held by {holder === 'any' ? 'an engineer' : `the ${REGION_LABEL[holder.slice(5) as keyof typeof REGION_LABEL]} team`}</span>
            <button type="button" className="text-[#0050a2] hover:underline" onClick={() => setHolder(null)}>
              Clear
            </button>
          </p>
        )}
        {sentBefore && (
          <p className="flex flex-wrap items-center gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-4 py-2 text-[13px] text-[#002f60]" data-testid="assign-sent-before-filter">
            <span>Sent to the office before {sentBefore === cairoYmd(new Date()) ? 'today' : sentBefore}</span>
            <button type="button" className="text-[#0050a2] hover:underline" onClick={() => setSentBefore(null)}>
              Clear
            </button>
          </p>
        )}
        {screen.error && <ErrorState className="m-3" title="The list could not be loaded" message={screen.error} next="Press Refresh to try again." />}
        <AssignTable
          rows={screen.data?.rows || []}
          loading={screen.loading}
          emptyText="Nothing here."
          canAssign={(row) => canAssignRow(row, currentUser)}
          onAssign={setAssigning}
          onOpen={open}
          page={screen.data ? { page: screen.data.page, pageSize: screen.data.pageSize, total: screen.data.total, onPage: screen.goTo, maxPage: screen.data.maxPage } : undefined}
        />
      </section>

      {assigning && (
        <AssignDialog
          row={assigning}
          choices={engineerChoices(summary, assigning)}
          onClose={() => setAssigning(null)}
          onConfirm={async (engineerId, comment) => {
            await screen.assign(assigning, engineerId, comment);
            const name = summary?.engineers.find((e) => e.id === engineerId)?.name ?? 'the engineer';
            setNotice(`${assigning.number} is assigned to ${name}.`);
            setAssigning(null);
          }}
        />
      )}
    </div>
  );
};
