import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { type AttentionChip } from '../dashboard/DashboardShell';
import { agoText } from '../quotation-flow/ToFlowModel';
import { ErrorState } from '../ui/ErrorState';
import { PageHeader } from '../ui/PageHeader';
import { Badge } from '../ui/Badge';
import { ChartFrame, DEPARTMENT_COLORS, Ring, StageTiles } from '../dashboard/DashboardCharts';
import { useCompanyOverview } from '../dashboard/useDashboardData';
import { overviewCardLink, overviewFlowLink, overviewLinkAccess } from '../dashboard/dashboardLinks';
import { countLabel } from '../../utils/plainCounts';
import { Card, Picture, type PictureName } from '../ui';
import { ChevronRight, RotateCw } from 'lucide-react';

/** The realistic picture beside each department's name. */
const SECTION_PICTURE: Record<string, PictureName> = { sales: 'folder', technicalOffice: 'cable', costing: 'calc', procurement: 'parcel', orders: 'doc', masterData: 'data' };

/** The departments in the design's order. */
const SECTION_ORDER = ['sales', 'technicalOffice', 'costing', 'procurement', 'orders', 'masterData'];

/**
 * The company overview (item 30): a read-only view of the whole company that every internal user can open, one
 * section per department, read from one server summary. It has no actions: a number opens its list only where the
 * reader's role can open that list, otherwise it is plain text. Since R5 it is part of each user's home page (the
 * page itself for the administrator, the Auditor and the Report viewer; folded under the role's own work for the rest).
 */
export const InternalDashboard: React.FC<{
  note?: string;
  /** Given when the overview is the page itself: its title and line, with Refresh beside them. */
  head?: { title: string; description: string };
}> = ({ note = 'Read-only. Each number opens its list where your role can open it.', head }) => {
  const { currentUser, hasPermission } = useAuth();
  const navigate = useNavigate();
  const overview = useCompanyOverview();
  const data = overview.data;
  const can = overviewLinkAccess([...(currentUser?.roles || []), currentUser?.role || ''], hasPermission);

  // Late and returned beside each department come from that department's own counts below.
  const countOf = (section: string, card: string) => data?.sections.find((x) => x.key === section)?.cards.find((x) => x.key === card)?.value;
  const flow = data ? data.flow.map((f) => {
    const link = overviewFlowLink(f.groups ?? [], can);
    return { key: f.key, label: f.label, value: f.value, late: countOf(f.key, 'late'), returned: countOf(f.key, 'returned'), ...(link ? { onPick: () => navigate(link) } : {}) };
  }) : [];

  const attention: AttentionChip[] = (data?.attention ?? []).map((a) => {
    const link = overviewCardLink(a.section, a.card, can);
    return { key: a.key, label: a.label, detail: a.detail, count: a.count, tone: a.tone, ...(link ? { onPick: () => navigate(link) } : {}) };
  });
  const updated = data?.generatedAt ? `Updated ${agoText(data.generatedAt, overview.nowMs)}` : overview.loading ? 'Loading…' : 'Not loaded yet';
  const refresh = (
    <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" onClick={() => void overview.refresh()} disabled={overview.loading}>
      <RotateCw className={`h-3.5 w-3.5 ${overview.loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden /> Refresh
    </button>
  );

  return (
    <div className="space-y-4" data-testid="company-overview">
      {head && <PageHeader className="mb-0" title={head.title} description={head.description} actions={refresh} />}
      {overview.error && <ErrorState title="The dashboard could not be loaded" message={overview.error} next="Press Refresh to try again." />}
      <section aria-label="Needs attention" data-testid="needs-attention">
        <Card
          title={
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Needs attention
                <span className="block text-[13px] font-normal text-muted" aria-live="polite">{updated}</span>
              </span>
              {!head && refresh}
            </span>
          }
        >
          {attention.length === 0 ? (
            <p className="text-[15px] text-muted">Nothing needs attention right now.</p>
          ) : (
            <ul className="divide-y divide-line" aria-label="Needs attention">
              {attention.map((a) =>
                a.tone === 'critical' ? (
                  <li key={a.key} className="eq-row mb-1.5" data-tone="late">
                    <AttentionLine item={a} />
                  </li>
                ) : (
                  <li key={a.key} className="px-4 py-2.5">
                    <AttentionLine item={a} />
                  </li>
                ),
              )}
            </ul>
          )}
        </Card>
      </section>
      <p className="text-[13px] text-muted">{note}</p>
      {data && (
          <>
            <WhereNow flow={flow} />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 [&>section>*]:h-full">
              {[...data.sections].sort((a, b) => SECTION_ORDER.indexOf(a.key) - SECTION_ORDER.indexOf(b.key)).map((section) => (
                <section key={section.key} aria-label={section.label} data-testid={`overview-${section.key}`}>
                  <Card title={<SectionTitle label={section.label} picture={SECTION_PICTURE[section.key]} />}>
                    <ul className="divide-y divide-line">
                      {section.cards.map((card) => {
                        const link = overviewCardLink(section.key, card.key, can);
                        return (
                          <CountLine
                            key={card.key}
                            label={card.label}
                            value={card.value}
                            critical={card.tone === 'critical' && card.value > 0}
                            {...(link ? { onOpen: () => navigate(link) } : {})}
                          />
                        );
                      })}
                    </ul>
                  </Card>
                </section>
              ))}
            </div>
          </>
      )}
    </div>
  );
};

const ATTENTION_PICTURE: Record<AttentionChip['tone'], PictureName> = { critical: 'late', warning: 'user', info: 'back' };

/** One thing that needs someone: a button where the reader may open the list it counts, else plain text. */
const AttentionLine: React.FC<{ item: AttentionChip }> = ({ item }) => {
  const body = (
    <>
      <Picture name={ATTENTION_PICTURE[item.tone]} size={32} />
      <span className="min-w-0 flex-1">
        <span className={`block text-[15px] font-semibold ${item.tone === 'critical' ? 'text-late' : 'text-brand-500'}`}>{item.label}</span>
        {item.detail && <span className="block text-[13px] text-muted">{item.detail}</span>}
      </span>{' '}
      <Badge tone={item.tone === 'critical' ? 'late' : item.tone === 'warning' ? 'near' : 'returned'}>{item.count}</Badge>
    </>
  );
  const line = 'flex w-full items-center gap-3 text-start';
  return item.onPick ? (
    <button type="button" className={line} onClick={item.onPick} data-testid={`attention-${item.key}`}>
      {body}
    </button>
  ) : (
    <span className={line} data-testid={`attention-${item.key}`}>
      {body}
    </span>
  );
};

interface FlowPart {
  key: string;
  label: string;
  value: number;
  /** Left out where the department has no such count. */
  late?: number;
  returned?: number;
  onPick?: () => void;
}

/** The open quotations as one ring, and beside it who holds how many: a tile opens that department's list. */
const WhereNow: React.FC<{ flow: FlowPart[] }> = ({ flow }) => {
  const total = flow.reduce((n, f) => n + f.value, 0);
  const share = (value: number) => (total ? `${Math.round((100 * value) / total)}% of the open work` : 'None open');
  const parts = flow.map((f) => ({ key: f.key, label: f.label, value: f.value, color: DEPARTMENT_COLORS[f.key as keyof typeof DEPARTMENT_COLORS], hint: `${f.label}: ${countLabel(f.value, 'quotation')} now, ${share(f.value)}` }));
  return (
    <ChartFrame title="Where the quotations are now" rows={flow.map((f) => ({ label: f.label, value: `${f.value} (${share(f.value)})` }))} testId="overview-flow">
      <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-[184px_minmax(0,1fr)]">
        {/* The tiles beside the ring already name every part and its number, so the ring goes without its own list. */}
        <div className="flex justify-center [&_ul]:hidden">
          <Ring parts={parts} total={total} caption="open quotations" />
        </div>
        <StageTiles
          stages={flow.map((f, i) => ({ key: f.key, label: f.label, value: f.value, color: parts[i].color, late: f.late, picture: SECTION_PICTURE[f.key], share: share(f.value), returned: f.returned, onPick: f.onPick }))}
        />
      </div>
    </ChartFrame>
  );
};

const SectionTitle: React.FC<{ label: string; picture?: PictureName }> = ({ label, picture }) => (
  <span className="flex items-center gap-2.5">
    {picture ? <Picture name={picture} size={30} /> : null}
    {label}
  </span>
);

/** One count of a department; it opens its list only where the reader's role can open that list. */
const CountLine: React.FC<{ label: string; value: number; critical: boolean; onOpen?: () => void }> = ({ label, value, critical, onOpen }) => {
  const body = (
    <>
      <span className="min-w-0 flex-1 text-[14px] text-ink">
        {label}
        {critical ? <span className="block text-[12px] font-semibold text-late">Needs attention</span> : null}
      </span>{' '}
      <b className={`text-[18px] font-bold tabular-nums ${critical ? 'text-late' : 'text-ink'}`}>{value}</b>
      <span className="grid w-4 place-items-center text-brand-500" aria-hidden>{onOpen ? <ChevronRight className="h-4 w-4" /> : null}</span>
    </>
  );
  const line = `flex min-h-11 w-full items-center gap-3 px-1 py-2 text-start ${critical ? 'bg-late-tint' : ''}`;
  return (
    <li>
      {onOpen ? (
        <button type="button" className={`${line} rounded-field hover:bg-tint`} onClick={onOpen} title="Open list">
          {body}
        </button>
      ) : (
        <span className={line}>{body}</span>
      )}
    </li>
  );
};
