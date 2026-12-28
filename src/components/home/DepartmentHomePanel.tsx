import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calculator, Clock, Inbox, MessageSquare, RotateCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { BOX_WAITING_TEXT, HOME_WAITING_ROWS, dayGreeting, homeGreeting, type BoxDepartment, type HomePlan } from '../../domain/homePage';
import { notificationPaths } from '../../domain/notificationTargets';
import { formatElapsed } from '../../domain/elapsedFormat';
import { fetchReleaseQueue, type ReleaseQueueRow } from '../../services/orderReleaseApiService';
import type { FlowPage } from '../../services/quotationFlowApiService';
import { NeedsAttentionStrip, type AttentionChip } from '../dashboard/DashboardShell';
import { departmentBoxLink, overviewCardLink, overviewLinkAccess } from '../dashboard/dashboardLinks';
import { useDepartmentHome } from '../dashboard/useDashboardData';
import { agoText } from '../quotation-flow/ToFlowModel';
import { LateBadge } from '../quotation-flow/LateBadge';
import { NavIcon } from '../layout/navIcons';
import { ErrorState } from '../ui/ErrorState';
import { PageHeader } from '../ui/PageHeader';
import { Picture, type PictureName } from '../ui/Picture';
import { Row, RowList, RowNumber } from '../ui/Row';

/** The picture of a figure, by what its name counts. */
const pictureOf = (label: string): PictureName => {
  const l = label.toLowerCase();
  if (l.includes('late')) return 'late';
  if (l.includes('question')) return 'chat';
  if (l.includes('today')) return 'done';
  if (l.includes('price')) return 'calc';
  if (l.includes('financial')) return 'coin';
  if (l.includes('released')) return 'send';
  return 'box';
};

/** Raw material prices the Costing manager still has to approve (the costing workspace's own count). */
function usePricesToApprove(token: string | null, on: boolean, stamp: string | undefined): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!on || !token) return undefined;
    let gone = false;
    fetch('/api/admin/costing/workspace/dashboard', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!gone) setCount(Number(body?.dashboard?.rawMaterialPrices?.pendingApproval) || 0);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [token, on, stamp]);
  return count;
}

/** Finance: the orders waiting for the financial release, as Order Release lists them. */
const FinanceQueue: React.FC<{ token: string; stamp: string | undefined; onOpen: (salesOrderId: string) => void }> = ({ token, stamp, onOpen }) => {
  const [rows, setRows] = useState<ReleaseQueueRow[] | null>(null);
  useEffect(() => {
    let gone = false;
    fetchReleaseQueue(token, 'FINANCIAL_RELEASE')
      .then((q) => {
        if (!gone) setRows(q.rows ?? []);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [token, stamp]);
  if (!rows) return null;
  return (
    <section className="eq-panel eq-panel-pad" aria-label="Waiting for Finance" data-testid="home-finance-queue">
      <div className="mb-3">
        <h2 className="eq-h2">Waiting for Finance</h2>
        <p className="text-[13px] text-muted">{rows.length} {rows.length === 1 ? 'order' : 'orders'}</p>
      </div>
      {rows.length === 0 ? (
        <p className="text-[13px] text-slate-700">No order is waiting for Finance.</p>
      ) : (
        <RowList label="Waiting for Finance">
          {rows.slice(0, HOME_WAITING_ROWS).map((o) => (
            <Row key={o.salesOrderId} tone={o.late ? 'late' : 'info'} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px]">
              <span className="min-w-0 flex-1 basis-[200px]">
                <RowNumber onClick={() => onOpen(o.salesOrderId)}>{o.salesOrderNumber}</RowNumber>
                <span className="block break-words text-[15px] text-muted">
                  {o.customerName}
                  {o.totalValue != null && ` · ${o.currency} ${o.totalValue.toLocaleString('en-US')}`}
                </span>
              </span>
              {o.late && <span className="eq-chip" data-tone="late">Late</span>}
              <span className="text-[13px] tabular-nums text-muted">In Finance {formatElapsed(o.hoursInStage * 3_600_000)}</span>
            </Row>
          ))}
        </RowList>
      )}
    </section>
  );
};

/** One figure of the department: its picture, name, number, and "Open list" when a list holds it. */
const Figure: React.FC<{ label: string; value: number; late?: boolean; onOpen?: () => void }> = ({ label, value, late = false, onOpen }) => (
  <div className={`eq-panel eq-stat relative ${onOpen ? 'eq-lift' : ''}`} data-tone={late && value > 0 ? 'late' : 'info'}>
    <span className="row-span-2">
      <Picture name={pictureOf(label)} size={46} />
    </span>
    <h3 className="eq-stat-label">{label}</h3>
    <span className="eq-stat-value">{value}</span>
    <span className="eq-stat-note">
      {late && value > 0 && <span>Needs attention{onOpen ? ' · ' : ''}</span>}
      {onOpen && 'Open list'}
    </span>
    {/* The whole card opens its list. */}
    {onOpen && <button type="button" className="absolute inset-0 rounded-[inherit]" aria-label={`${label}: ${value}. Open list`} onClick={onOpen} />}
  </div>
);

/**
 * The home of Costing, Procurement, Planning and Finance (R5): the greeting with the way to the box, the department's
 * own counts (its section of the company overview; each card opens its list) and, for a box department, the first
 * quotations waiting in its box, each opening that quotation in the box.
 */
export const DepartmentHomePanel: React.FC<{ plan: HomePlan; workPath: string }> = ({ plan, workPath }) => {
  const navigate = useNavigate();
  const { currentUser, hasPermission, jwtToken } = useAuth();
  const home = useDepartmentHome(plan.boxDepartment, HOME_WAITING_ROWS);
  const data = home.data;
  const roles = [...(currentUser?.roles || []), currentUser?.role || ''];
  const can = overviewLinkAccess(roles, hasPermission);
  const section = data?.overview.section ?? null;
  const manager = plan.work === 'costing' && roles.includes('COSTING_MANAGER');
  const toApprove = usePricesToApprove(jwtToken, manager, data?.overview.generatedAt);
  // A line that a card below already counts is not said twice.
  const attention: AttentionChip[] = (data?.overview.attention ?? [])
    .filter((a) => !section?.cards.some((c) => a.section === section.key && a.card === c.key))
    .map((a) => {
      const link = overviewCardLink(a.section, a.card, can);
      return { key: a.key, label: a.label, detail: a.detail, count: a.count, tone: a.tone, ...(link ? { onPick: () => navigate(link) } : {}) };
    });
  if (toApprove > 0) {
    attention.push({
      key: 'pricesToApprove',
      label: toApprove === 1 ? 'Raw material price waiting for your approval' : 'Raw material prices waiting for your approval',
      count: toApprove,
      tone: 'warning',
      onPick: () => navigate(notificationPaths.costingMaterialPrices()),
    });
  }
  const updated = data?.overview.generatedAt ? `Updated ${agoText(data.overview.generatedAt, home.nowMs)}` : null;
  // Finance has one figure, the orders waiting for it; the other release stages are counted on Order Release's tabs.
  const cards = section ? section.cards.filter((c) => plan.work !== 'finance' || c.key === 'financialRelease') : null;
  const figures = cards?.length ?? (plan.boxDepartment && data?.waiting ? 1 : 0);
  const columns = figures >= 4 ? 'xl:grid-cols-4' : figures === 3 ? 'lg:grid-cols-3' : figures === 2 ? 'lg:grid-cols-2' : '';

  return (
    <div className="space-y-4" data-testid="home-department">
      <PageHeader
        className="mb-0"
        title={plan.work === 'costing' ? homeGreeting(currentUser?.fullName) : dayGreeting(currentUser?.fullName)}
        description={plan.intro}
        actions={
          <>
            {plan.workPage && (
              <button type="button" className="eq-btn inline-flex items-center gap-1.5" onClick={() => navigate(workPath)} data-testid="home-open-work">
                {plan.work === 'costing' && <Inbox className="h-4 w-4" aria-hidden />} {plan.workPage.label}
              </button>
            )}
            <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" onClick={() => void home.refresh()} disabled={home.loading}>
              <RotateCw className={`h-3.5 w-3.5 ${home.loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden /> Refresh
            </button>
          </>
        }
      />
      {home.error && <ErrorState title="The dashboard could not be loaded" message={home.error} next="Press Refresh to try again." />}
      {!data && home.loading && <p className="text-[13px] text-muted">Loading…</p>}
      {attention.length > 0 && <NeedsAttentionStrip items={attention} />}
      {data && (
        <div className={`grid gap-5 sm:grid-cols-2 ${columns} ${figures === 1 ? '!grid-cols-1' : ''}`} data-testid="home-cards">
          {section && cards?.map((card) => {
            const link = overviewCardLink(section.key, card.key, can);
            return <Figure key={card.key} label={card.label} value={card.value} late={card.tone === 'critical'} onOpen={link ? () => navigate(link) : undefined} />;
          })}
          {!section && plan.boxDepartment && data.waiting && <Figure label={BOX_WAITING_TEXT[plan.boxDepartment].title} value={data.waiting.total} onOpen={() => navigate(workPath)} />}
        </div>
      )}
      {plan.work === 'finance' && jwtToken && <FinanceQueue token={jwtToken} stamp={data?.overview.generatedAt} onOpen={(id) => navigate(`/internal/order-release?order=${encodeURIComponent(id)}`)} />}
      {plan.work !== 'costing' && plan.work !== 'planning' && updated && (
        <p className="flex min-h-[58px] items-center gap-3 rounded-panel bg-tint px-5 text-[15px] text-ink" aria-live="polite">
          <NavIcon name="help" className="h-[18px] w-[18px] flex-none text-brand-500" />
          {updated}
        </p>
      )}
      {data?.waiting && plan.boxDepartment && (
        <WaitingList
          department={plan.boxDepartment}
          page={data.waiting}
          nowMs={home.nowMs}
          updated={plan.boxDepartment === 'costing' ? updated : null}
          onOpen={(id) => navigate(departmentBoxLink(plan.boxDepartment!, id))}
          onOpenAll={() => navigate(workPath)}
        />
      )}
    </div>
  );
};

/** The first quotations waiting in a department's box: number, customer, where it is, and its last step. */
const WaitingList: React.FC<{
  department: BoxDepartment;
  page: FlowPage;
  nowMs: number;
  updated: string | null;
  onOpen: (inquiryId: string) => void;
  onOpenAll: () => void;
}> = ({ department, page, nowMs, updated, onOpen, onOpenAll }) => {
  const text = BOX_WAITING_TEXT[department];
  const costing = department === 'costing';
  const sub = updated ?? (page.total > 0 ? `${page.total} ${page.total === 1 ? 'quotation' : 'quotations'}, ${page.rows.length} shown` : null);
  return (
    <section className="eq-panel eq-panel-pad" aria-label={text.title} data-testid="home-waiting">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="eq-h2">
            {text.title}
            {costing && <span> ({page.total})</span>}
          </h2>
          {sub && <p className="text-[13px] text-muted">{sub}</p>}
        </div>
        {page.total > page.rows.length && (
          <button type="button" className={costing ? 'eq-link text-[13px]' : 'eq-btn2'} onClick={onOpenAll}>
            Show all {page.total}
          </button>
        )}
      </div>
      {page.rows.length === 0 ? (
        <p className="text-[13px] text-slate-700">{text.empty}</p>
      ) : (
        <RowList label={text.title}>
          {page.rows.map((row) => {
            // Planning has no late rule, so it marks none (the server decides for the others).
            const late = department !== 'planning' && row.late;
            const Icon = late ? Clock : /question/i.test(row.stageLabel) ? MessageSquare : Calculator;
            return (
              <Row key={row.inquiryId} tone={late ? 'late' : 'info'} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px]" data-testid="home-waiting-row" data-late={late ? 'true' : undefined}>
                {costing && (
                  <span className="eq-icotile" data-tone={late ? 'late' : undefined} aria-hidden>
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                )}
                <span className="min-w-0 flex-1 basis-[200px]">
                  <RowNumber onClick={() => onOpen(row.inquiryId)}>{row.inquiryNumber}</RowNumber>
                  <span className="block break-words text-[15px] text-muted">
                    {row.customerName || '—'}
                    {department !== 'planning' && ` · ${row.stageLabel}`}
                  </span>
                </span>
                {department !== 'planning' && <LateBadge late={row.late} lateDepartment={row.lateDepartment} />}
                {row.lastActionAt && (
                  <span className="text-[13px] tabular-nums text-muted">
                    {department === 'planning' ? 'Released' : 'Last step'} {agoText(row.lastActionAt, nowMs)}
                  </span>
                )}
              </Row>
            );
          })}
        </RowList>
      )}
    </section>
  );
};
