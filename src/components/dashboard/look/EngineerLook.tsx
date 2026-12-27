import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BarChart3, Check, Clock, FileText, User, Users, type LucideIcon } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import type { OfficeListKey } from '../../../domain/dashboardStates';
import { formatElapsed, workingDaysOfLimit } from '../../../domain/elapsedFormat';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../../domain/quotationFlow';
import { VIP_CABLES_PATH } from '../../../domain/technicalOfficeTabs';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import { quotationFlowLinks, type EngineerDashboard } from '../../../services/quotationFlowApiService';
import { LateBadge } from '../../quotation-flow/LateBadge';
import type { EngineerCard } from '../../quotation-flow/ToFlowModel';
import { engineerBoxAttention } from '../attentionModels';
import { engineerAttentionLink, engineerBoxLink, officeListLink } from '../dashboardLinks';
import { useOfficeEngineerFigures, type useEngineerDashboard } from '../useDashboardData';
import { LookPage, LookPanel } from './LookParts';
import { NavIcon } from '../../layout/navIcons';
import { DaysGrid } from './OfficeWork';
import { StateCards } from './StateCards';

const MY_FOLLOW_UP = '/internal/technical-office?tab=quotations&follow=me';
const ATTENTION: Record<string, LucideIcon> = { mineLate: AlertTriangle, mineNearLimit: Clock };
/** VIP requests and cables to approve carry the cable of the menu, as drawn. */
const CABLE_ITEMS = new Set(['myVip', 'cables']);

/** One of the engineer's own quotations: a raised row whose colour and chip say how long it has been here. */
const MineRow: React.FC<{ row: DashboardWorkRow; onOpen: (inquiryId: string) => void }> = ({ row, onOpen }) => {
  const tone = row.late ? 'late' : row.dueWorkingDays - row.workingDays <= 1 ? 'near' : 'ok';
  return (
    <li className="eq-row eq-mine max-sm:!flex-wrap" data-tone={tone === 'near' ? 'warn' : tone} data-testid="work-row">
      <span className="eq-icotile" aria-hidden><FileText className="h-[18px] w-[18px]" /></span>
      <div className="min-w-0 flex-1">
        <button type="button" className="dl-link eq-row-no" onClick={() => onOpen(row.inquiryId)}>
          {row.number}{row.versionNo > 1 ? ` V${row.versionNo}` : ''}
        </button>
        <p className="truncate text-[15px] text-muted max-sm:whitespace-normal" title={row.customerName}>
          {row.customerName} · {row.statusLabel}
          {row.urgent ? ' · Urgent' : ''}
        </p>
      </div>
      {row.late && <span className="sr-only"><LateBadge late lateDepartment="TECHNICAL_OFFICE" /></span>}
      <span className="eq-chip tabular-nums" data-tone={tone} title={workingDaysOfLimit(row.workingDays, row.dueWorkingDays)}>
        {row.late ? 'Late · ' : tone === 'near' ? '● ' : ''}
        {formatElapsed(row.ageMs)}
      </span>
    </li>
  );
};

/** The inbox of the menu, as drawn on the box's card. */
const BoxIcon = ((props: { className?: string }) => <NavIcon name="inbox" {...props} />) as unknown as LucideIcon;

/** The box's cards, each opening the box on its card. A Section Head has one more: the own team. */
const WorkCards: React.FC<{ stats: EngineerDashboard | null; onOpen: (card: EngineerCard) => void }> = ({ stats: s, onOpen }) => {
  const cards: Array<{ card: EngineerCard; icon: LucideIcon; label: string; value: React.ReactNode; note?: React.ReactNode }> = [
    { card: 'inBox', icon: BoxIcon, label: 'In the box', value: s?.inBox, note: s && s.urgentInBox > 0 ? `${s.urgentInBox} urgent` : undefined },
    { card: 'myWork', icon: User, label: 'My work', value: s?.myWork, note: s ? `${s.mineInProgress} in progress · ${s.mineAtProcurement} at Procurement` : undefined },
    { card: 'onHold', icon: Clock, label: 'On hold', value: s?.onHold, note: s ? `Mine: ${s.mineOnHold}` : undefined },
    { card: 'nearLimit', icon: Clock, label: 'Mine close to the limit', value: s?.mineNearLimit, note: `Within a day of ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} days` },
    { card: 'late', icon: AlertTriangle, label: `Late (over ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} days)`, value: s?.late, note: s ? `Mine: ${s.mineLate}` : undefined },
    { card: 'doneToday', icon: Check, label: 'Done today (mine)', value: s?.doneToday, note: s ? `${s.releasedToday} released · ${s.returnedToday} returned · ${s.rejectedToday} rejected` : undefined },
  ];
  if (s?.sectionHead) cards.push({ card: 'team', icon: Users, label: 'My team', value: s.sectionHead.teamOpen, note: s.sectionHead.note ? 'No team set' : 'Open quotations, to assign' });
  return (
    <section aria-label="Your work">
      <h2 className="mb-3 text-[16px] font-semibold text-ink">Your work</h2>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5" data-testid="to-box-counters">
        {cards.map(({ card, icon: Icon, label, value, note }) => (
          <article key={card} className="dl-panel eq-lift flex flex-col items-start p-5">
            <span className="eq-icotile" aria-hidden><Icon className="h-[18px] w-[18px]" /></span>
            <h3 className="mt-3 text-[15px] font-semibold text-ink">{label}: <span className="tabular-nums">{value ?? '—'}</span></h3>
            <p className="mt-1 min-h-[20px] text-[15px] text-muted">{note}</p>
            <button type="button" className="eq-btn2 mt-3" onClick={() => onOpen(card)} aria-label={`Open list: ${label}`}>Open list</button>
          </article>
        ))}
      </div>
    </section>
  );
};

/**
 * A Technical Office engineer's dashboard in the new look (R13-15): their Finished, Pending and Late, their own work oldest first (or by
 * day) beside what needs them, then their week and the box's cards. Their own work and the shared box only.
 */
export const EngineerLook: React.FC<{ stats: ReturnType<typeof useEngineerDashboard> }> = ({ stats }) => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const look = useOfficeEngineerFigures();
  const [byDay, setByDay] = useState(false);
  const s = stats.data;
  const f = look.data;
  const openList = (list: OfficeListKey) => navigate(officeListLink(list, 'today'));
  const openQuotation = (inquiryId: string) => navigate(quotationFlowLinks.technicalOffice(inquiryId));
  // The oldest is one of the rows below when it is with the office; at Procurement it is not, and its working days show alone.
  const oldest = s?.myOldest ? f?.mine.find((r) => r.inquiryId === s.myOldest!.inquiryId) : undefined;
  const attention = s ? engineerBoxAttention(s) : [];

  return (
    <LookPage
      title="My work"
      note="Days count Sunday to Thursday only"
      testId="home-engineer"
      generatedAt={f?.generatedAt}
      nowMs={look.nowMs}
      loading={stats.loading || look.loading}
      errors={[stats.error, look.error]}
      onRefresh={() => {
        void stats.refresh();
        void look.refresh();
      }}
      refreshTestId="home-engineer-refresh"
    >
      <StateCards
        tiles
        counts={f?.states ?? null}
        how={{
          finished: `Mine today${f ? `, ${f.finishedThisWeek} this week` : ''}`,
          pending: `My work and the box${f ? ` (${f.inBox} in the box${f.states.onHold ? `, ${f.states.onHold} on hold` : ''})` : ''}`,
          late: `Mine, over 3 working days${f?.boxLate ? `; ${f.boxLate} more in the box` : ''}`,
        }}
        onOpen={openList}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          {f && (
            <>
              <div className="eq-tabs flex gap-1 border-b border-line" role="group" aria-label="Show my quotations">
                <button type="button" className={byDay ? '' : 'is-on'} aria-pressed={!byDay} onClick={() => setByDay(false)}>
                  Oldest first <span className="eq-chip ml-1">{f.mine.length}</span>
                </button>
                <button type="button" className={byDay ? 'is-on' : ''} aria-pressed={byDay} onClick={() => setByDay(true)}>By day</button>
              </div>
              <LookPanel title={`My quotations (${f.mine.length})`} testId="my-quotations">
                {f.mine.length === 0 ? (
                  <p className="text-[15px]">Nothing is with you now. The box has {f.inBox}.</p>
                ) : byDay ? (
                  <DaysGrid columns={f.days} onOpen={openQuotation} />
                ) : (
                  <ul className="eq-rows grid-cols-[minmax(0,1fr)]">
                    {f.mine.map((row) => (
                      <MineRow key={row.inquiryId} row={row} onOpen={openQuotation} />
                    ))}
                  </ul>
                )}
              </LookPanel>
            </>
          )}
          {s && (
            <LookPanel
              title="My work at a glance"
              testId="to-at-a-glance"
              actions={
                <div className="flex gap-2">
                  <button type="button" className="eq-btn2" onClick={() => navigate(MY_FOLLOW_UP)}>
                    <BarChart3 className="h-4 w-4" aria-hidden /> My follow-up
                  </button>
                </div>
              }
            >
              <dl className="eq-glance">
                <div><dt>Done this week:</dt> <dd>{s.doneThisWeek}</dd></div>
                <div>
                  <dt>My oldest:</dt>{' '}
                  <dd>
                    {s.myOldest ? (
                      <button type="button" className="dl-link" onClick={() => openQuotation(s.myOldest!.inquiryId)}>
                        {s.myOldest.number} · {oldest ? `${formatElapsed(oldest.ageMs)} · ` : ''}{s.myOldest.days.toFixed(1)} working days
                      </button>
                    ) : (
                      'none'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>VIP cable requests with me:</dt>{' '}
                  <dd><button type="button" className="dl-link" onClick={() => navigate(VIP_CABLES_PATH)}>{s.myVipRequests}</button></dd>
                </div>
              </dl>
              {s.sectionHead?.note && <p className="mt-2 text-[13px] text-accent-700" role="note" data-testid="to-section-head-note">{s.sectionHead.note}</p>}
            </LookPanel>
          )}
        </div>
        {s && (
          <LookPanel title="Needs attention" testId="needs-attention">
            {attention.length === 0 && <p className="text-[15px] text-muted">Nothing needs attention right now.</p>}
            <ul className="divide-y divide-line">
              {attention.map((a) => {
                const Icon = ATTENTION[a.key] ?? AlertTriangle;
                return (
                  <li key={a.key}>
                    <button type="button" className="eq-attn" data-tone={a.tone} onClick={() => navigate(engineerAttentionLink(a.target, currentUser?.id))} data-testid={`attention-${a.key}`}>
                      <span className="eq-icotile" aria-hidden>{CABLE_ITEMS.has(a.key) ? <NavIcon name="cable" className="h-[18px] w-[18px]" /> : <Icon className="h-[18px] w-[18px]" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="eq-attn-title">{a.label}</span>
                        <span className="block text-[15px] text-muted">{a.detail}</span>
                      </span>
                      <span className="eq-chip tabular-nums" data-tone={a.tone === 'critical' ? 'late' : a.tone === 'warning' ? 'near' : undefined}>
                        {a.tone === 'warning' ? '● ' : ''}{a.count}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </LookPanel>
        )}
      </div>
      <WorkCards stats={s} onOpen={(card) => navigate(engineerBoxLink(card))} />
    </LookPage>
  );
};
