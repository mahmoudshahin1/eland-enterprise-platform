import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { DashboardShell } from '../dashboard/DashboardShell';
import { ChartFrame, DEPARTMENT_COLORS, Ring, StageTiles } from '../dashboard/DashboardCharts';
import { useCompanyOverview } from '../dashboard/useDashboardData';
import { overviewCardLink, overviewFlowLink, overviewLinkAccess } from '../dashboard/dashboardLinks';
import { countLabel } from '../../utils/plainCounts';
import { Card, Picture, type PictureName } from '../ui';
import { ChevronRight } from 'lucide-react';

/** The realistic picture beside each department's name. */
const SECTION_PICTURE: Record<string, PictureName> = { sales: 'folder', technicalOffice: 'cable', costing: 'calc', procurement: 'parcel', orders: 'doc', masterData: 'data' };
/** What a count is called on this page where the server's own words differ: Sales approves the offer once Costing has priced it. */
const CARD_LABEL: Record<string, string> = { 'sales.priced': 'Priced, offer to approve' };

/**
 * The company overview (item 30): a read-only view of the whole company that every internal user can open, one
 * section per department, read from one server summary. It has no actions: a number opens its list only where the
 * reader's role can open that list, otherwise it is plain text. Since R5 it is part of each user's home page (the
 * page itself for the administrator, the Auditor and the Report viewer; folded under the role's own work for the rest).
 */
export const InternalDashboard: React.FC<{ note?: string }> = ({ note = 'Read-only. Each number opens its list where your role can open it.' }) => {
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

  return (
    <div className="space-y-6" data-testid="company-overview">
      <DashboardShell
        generatedAt={data?.generatedAt}
        nowMs={overview.nowMs}
        loading={overview.loading}
        error={overview.error}
        onRefresh={() => void overview.refresh()}
        note={note}
        attention={
          data
            ? (data.attention ?? []).map((a) => {
                const link = overviewCardLink(a.section, a.card, can);
                return { key: a.key, label: a.label, detail: a.detail, count: a.count, tone: a.tone, ...(link ? { onPick: () => navigate(link) } : {}) };
              })
            : null
        }
      >
        {data && (
          <>
            <WhereNow flow={flow} />
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.sections.map((section) => (
                <section key={section.key} aria-label={section.label} data-testid={`overview-${section.key}`}>
                  <Card title={<SectionTitle label={section.label} picture={SECTION_PICTURE[section.key]} />}>
                    <ul className="divide-y divide-line">
                      {section.cards.map((card) => {
                        const link = overviewCardLink(section.key, card.key, can);
                        return (
                          <CountLine
                            key={card.key}
                            label={CARD_LABEL[`${section.key}.${card.key}`] ?? card.label}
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
      </DashboardShell>
    </div>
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
          <Ring parts={parts} total={total} caption="with the departments" />
        </div>
        <StageTiles
          stages={flow.map((f, i) => ({ key: f.key, label: f.label, value: f.value, color: parts[i].color, late: f.late, hint: f.returned === undefined ? 'None late' : `${f.returned || 'None'} returned`, onPick: f.onPick }))}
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
  const line = 'flex min-h-11 w-full items-center gap-3 px-1 py-2 text-start';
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
