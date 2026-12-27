import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Clock, Filter, RefreshCw, User, type LucideIcon } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ErrorState } from '../ui/ErrorState';
import { PageHeader } from '../ui/PageHeader';
import type { AssignDue, AssignReceived, AssignRow, AssignSource, AssignView } from '../../services/technicalOfficeDashboardApiService';
import { AssignDialog, AssignTable } from './AssignParts';
import { IncomingControls, IncomingRowActions } from './IncomingParts';
import { ASSIGN_VIEW_TITLE, INCOMING_DUE, RECEIVED_TITLE, assignRowLink, engineerChoices, incomingDueFor, incomingRowActions, incomingStateFromSearch } from './AssignModel';
import { ToFlowFilters, useTechnicalOfficeFilterOptions } from './ToFlowFilters';
import { EMPTY_FILTER, type FlowFilterValue } from './ToFlowModel';
import { useIncomingPage } from './useIncomingPage';
import { FlowActionDialog } from './FlowActionDialog';
import { parseHolder, parseYmd } from '../dashboard/dashboardLinks';
import { cairoYmd } from '../../domain/technicalOfficeMetrics';
import { REGION_LABEL } from '../../domain/quotationFlow';

/** Small counts are written out, as the design writes them. */
const COUNT_WORD: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten' };

/** One filter a dashboard link set: what it keeps, and Clear. */
const LinkFilter: React.FC<{ icon: LucideIcon; testId: string; text: string; onClear: () => void }> = ({ icon: Icon, testId, text, onClear }) => (
  <li className="flex flex-wrap items-center gap-3 py-2.5" data-testid={testId}>
    <span className="eq-icotile" aria-hidden><Icon className="h-[18px] w-[18px]" /></span>
    <span className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{text}</span>
    <button type="button" className="eq-btn2" onClick={onClear}>Clear</button>
  </li>
);

/**
 * The Technical Office manager's Incoming page (R3): every Sales quotation and VIP (Eland) request
 * that comes to the office, in one list. Filters: Type, Status, Due, Region and Engineer in the row,
 * the rest behind "More filters"; Search. Each row offers Open, Take, Assign (with the region team's
 * suggestion) and Delegate where the path allows it. A link sets the filters (incomingStateFromSearch):
 * the Dashboard's cards and engineer rows, old Assign and Live dashboard links.
 */
export const TechnicalOfficeIncomingPage: React.FC<{ headerActions?: React.ReactNode }> = ({ headerActions }) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = jwtToken || '';
  const [asked] = useState(() => incomingStateFromSearch(searchParams));
  const [view, setView] = useState<AssignView>(asked.view);
  const [due, setDue] = useState<AssignDue | ''>(asked.due);
  const [source, setSource] = useState<AssignSource | ''>(asked.source);
  const [filter, setFilter] = useState<FlowFilterValue>({ ...EMPTY_FILTER, region: asked.region, priority: asked.priority, engineerId: asked.engineerId });
  // A link may ask for the work held by a team or by anyone, or for the box since yesterday.
  const [holder, setHolder] = useState<string | null>(() => parseHolder(searchParams.get('holder')));
  const [sentBefore, setSentBefore] = useState<string | null>(() => parseYmd(searchParams.get('sentBefore')));
  // The Dashboard's "Received today" rings: today's sends, done or not (Status and Due are off meanwhile).
  const [received, setReceived] = useState<AssignReceived | ''>(asked.received);
  const [assigning, setAssigning] = useState<AssignRow | null>(null);
  const [delegating, setDelegating] = useState<AssignRow | null>(null);
  const [takingKey, setTakingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const people = useTechnicalOfficeFilterOptions(token);
  // Due is kept while a finished view shows (it applies again on an open view), but not asked for.
  const listDue = incomingDueFor(view, due, received);
  const page = useIncomingPage(token, { view, due: listDue, source, filter, holder, sentBefore, received });
  const summary = page.summary.data;

  const say = (text: string | null, error: string | null = null) => {
    setNotice(text);
    setStepError(error);
  };
  const open = (row: AssignRow) => {
    const link = assignRowLink(row);
    if (link) navigate(link);
  };
  const take = async (row: AssignRow) => {
    say(null);
    setTakingKey(row.key);
    try {
      await page.take(row);
      say(`You took ${row.number}. It is now in your work.`);
    } catch (e) {
      say(null, e instanceof Error ? e.message : 'Take did not go through.');
    } finally {
      setTakingKey(null);
    }
  };
  const dueLabel = listDue ? ` · ${INCOMING_DUE.find((d) => d.value === listDue)?.label}` : '';

  return (
    <div className="space-y-4" data-testid="to-incoming-page">
      {stepError && <ErrorState title="That step did not go through" message={stepError} next="The list was refreshed." />}
      {notice && !stepError && (
        <div role="status" className="border border-line bg-brand-surface px-4 py-2.5 text-[13px] text-brand-500">
          {notice}
        </div>
      )}

      <PageHeader
        className="mb-0"
        breadcrumbs={received || holder || sentBefore ? [{ label: 'Home', onClick: () => navigate('/internal') }, { label: 'Incoming', onClick: () => navigate('/internal/technical-office?tab=incoming') }, { label: received ? RECEIVED_TITLE[received] : 'Filtered by the dashboard' }] : undefined}
        title="Incoming"
        description={
          received === 'today_open' && page.data && page.data.total > 1
            ? `The ${COUNT_WORD[page.data.total] ?? page.data.total} quotations that arrived today and are still open`
            : 'Sales quotations and VIP requests that came to the office'
        }
        actions={
          <>
            {headerActions}
            <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => void page.refresh()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
            </button>
          </>
        }
      />

      {(received || holder || sentBefore) && (
        <section className="eq-panel px-5 py-4" aria-label="Filters set by a link">
          <h2 className="eq-h2 mb-2">Filters set by the dashboard</h2>
          <ul className="divide-y divide-line">
            {received && <LinkFilter icon={Filter} testId="incoming-received-filter" text={`${RECEIVED_TITLE[received]}: Sales quotations sent to the office today`} onClear={() => setReceived('')} />}
            {holder && <LinkFilter icon={User} testId="assign-holder-filter" text={`Held by ${holder === 'any' ? 'an engineer' : `the ${REGION_LABEL[holder.slice(5) as keyof typeof REGION_LABEL]} team`}`} onClear={() => setHolder(null)} />}
            {sentBefore && <LinkFilter icon={Clock} testId="assign-sent-before-filter" text={`Sent to the office before ${sentBefore === cairoYmd(new Date()) ? 'today' : sentBefore}`} onClear={() => setSentBefore(null)} />}
          </ul>
        </section>
      )}

      <ToFlowFilters
        labelled={Boolean(received || holder || sentBefore)}
        value={filter}
        onChange={setFilter}
        extended={{
          statuses: [],
          options: people.options,
          optionsError: people.error,
          onRetryOptions: people.retry,
          showLateOnly: false,
          rowFields: true,
          salesOnlyNote: 'Sales agent, Ref No and Has attachments apply to Sales quotations only; VIP requests are left out while one is set.',
        }}
        inline={<IncomingControls labelled={Boolean(received || holder || sentBefore)} source={source} view={view} due={due} received={received} onSource={setSource} onView={setView} onDue={setDue} />}
        heading={
          <h2 className="eq-h2" data-testid="incoming-title">
            {received ? RECEIVED_TITLE[received] : ASSIGN_VIEW_TITLE[view]}
            {dueLabel}
            {page.data && <span className="ml-1.5 tabular-nums">({page.data.total})</span>}
          </h2>
        }
      >
        {page.data?.vipLimited && (
          <p className="border-b border-line bg-amber-50 px-4 py-2 text-[12px] text-amber-900" data-testid="incoming-vip-limited">
            More VIP requests were sent on in this period than the list shows; the oldest are left out. The card's count is complete.
          </p>
        )}
        {page.error && <ErrorState className="m-3" title="The list could not be loaded" message={page.error} next="Press Refresh to try again." />}
        <AssignTable
          rows={page.data?.rows || []}
          loading={page.loading}
          emptyText="Nothing here."
          onOpen={open}
          renderActions={(row) => (
            <IncomingRowActions
              row={row}
              actions={incomingRowActions(row, currentUser)}
              canOpen={Boolean(assignRowLink(row))}
              busy={takingKey === row.key}
              onOpen={open}
              onTake={(r) => void take(r)}
              onAssign={setAssigning}
              onDelegate={setDelegating}
            />
          )}
          page={page.data ? { page: page.data.page, pageSize: page.data.pageSize, total: page.data.total, onPage: page.goTo, maxPage: page.data.maxPage } : undefined}
        />
      </ToFlowFilters>

      {assigning && (
        <AssignDialog
          row={assigning}
          choices={engineerChoices(summary, assigning)}
          onClose={() => setAssigning(null)}
          onConfirm={async (engineerId, comment) => {
            await page.assign(assigning, engineerId, comment);
            const name = summary?.engineers.find((e) => e.id === engineerId)?.name ?? 'the engineer';
            say(`${assigning.number} is assigned to ${name}.`);
            setAssigning(null);
          }}
        />
      )}
      {delegating?.inquiryId && (
        <FlowActionDialog
          token={token}
          inquiryId={delegating.inquiryId}
          action="delegate"
          marketRegion={delegating.marketRegion}
          holderUserId={delegating.flow?.holderUserId ?? null}
          onClose={() => setDelegating(null)}
          onDone={() => {
            say(`${delegating.number} is delegated.`);
            setDelegating(null);
            void page.refresh();
          }}
        />
      )}
    </div>
  );
};
