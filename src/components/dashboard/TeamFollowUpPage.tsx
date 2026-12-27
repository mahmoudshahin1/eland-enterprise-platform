import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, Clock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { MARKET_REGIONS } from '../../services/quotationFlowApiService';
import type { FollowUpScope } from '../../services/technicalOfficeDashboardApiService';
import { NavIcon } from '../layout/navIcons';
import { LoadSection, NowCards, OldestOpen, OutputSection, TeamsSection, TimeQualitySection, TrendSection, VipNow } from './FollowUpSections';
import { LookPage, LookPanel } from './look/LookParts';
import { useTeamFollowUp } from './useDashboardData';
import { followNowLink, type FollowNowCard } from './dashboardLinks';
import { followUpAttention } from './attentionModels';
import { flowRolesOf } from '../quotation-flow/ToFlowModel';

export interface TeamFollowUpPageProps {
  scope: FollowUpScope;
  /** The engineer's id (scope engineer) or the team's region (scope team). */
  id?: string | null;
  /** Leave the follow-up page (back to the screen that opened it). */
  onBack?: () => void;
}

/** An engineer's own page says whose they are. */
const MINE_WORDS: Record<string, string> = { late: 'Mine late', nearLimit: 'Mine close to the limit', vipOpen: 'VIP requests with me' };

/**
 * Team follow-up (item 32): one engineer, one team (Local, Export Europe, Export Africa) or the whole
 * office. The manager moves between them on the page (office → team → engineer); an engineer sees
 * only their own page. A Section Head moves between the own team and its engineers. Every "Now" number opens its list.
 */
export const TeamFollowUpPage: React.FC<TeamFollowUpPageProps> = ({ scope: startScope, id: startId = null, onBack }) => {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [at, setAt] = useState<{ scope: FollowUpScope; id: string | null }>({ scope: startScope, id: startId });
  const [trail, setTrail] = useState<Array<{ scope: FollowUpScope; id: string | null }>>([]);
  useEffect(() => {
    setAt({ scope: startScope, id: startId });
    setTrail([]);
  }, [startScope, startId]);
  const page = useTeamFollowUp(at.scope, at.id);
  const ownPage = at.scope === 'engineer' && at.id === currentUser?.id;
  const go = (scope: FollowUpScope, id: string | null) => {
    setTrail([...trail, at]);
    setAt({ scope, id });
  };
  const back = () => {
    const prev = trail[trail.length - 1];
    if (prev) {
      setTrail(trail.slice(0, -1));
      setAt(prev);
    } else onBack?.();
  };
  const data = page.data;
  // Only the manager moves over the whole office; a Section Head keeps to the regions the server names.
  const ownRegions = flowRolesOf(currentUser).technicalOfficeManager ? undefined : data?.ownRegions ?? [];
  const nowLink = (card: FollowNowCard) => followNowLink(card, at.scope, at.id, ownPage, currentUser?.id, Boolean(ownRegions));
  const pick = (card: FollowNowCard) => navigate(nowLink(card));
  const canBack = trail.length > 0 || Boolean(onBack);
  const mine = at.scope === 'engineer';
  const open = (inquiryId: string) => navigate(`/internal/technical-office/quotations/${encodeURIComponent(inquiryId)}`);
  const attention = data && mine ? followUpAttention(data) : [];

  return (
    <LookPage
      title={data?.label ?? (at.scope === 'office' ? 'Whole office' : 'Follow-up')}
      titleTestId="follow-title"
      crumbs={
        canBack && (
          <>
            <button type="button" onClick={back}>{ownPage ? 'Technical Office' : 'Back'}</button>
            <span aria-hidden>/</span>
            <span>{ownPage ? 'My follow-up' : 'Follow-up'}</span>
          </>
        )
      }
      note="Working days are Sunday to Thursday, hold time left out. This week starts on Sunday"
      testId="team-follow-up"
      generatedAt={data?.generatedAt}
      nowMs={page.nowMs}
      loading={page.loading}
      errors={[page.error]}
      onRefresh={() => void page.refresh()}
      actions={
        canBack && (
          <button type="button" className="eq-btn2" onClick={back}>
            <ChevronLeft className="h-[18px] w-[18px]" aria-hidden /> Back
          </button>
        )
      }
    >
      {data && (
        <>
          {data.limited && <p className="bg-amber-50 px-3 py-2 text-[12px] text-amber-900">This month has more finished work than one page reads; the oldest finished rounds are left out of the averages.</p>}
          <NowCards page={data} onPick={pick} alerts={!mine} />
          {!ownPage && (
            <div className="dl-panel p-5">
              <p className="mb-1.5 text-[12px] font-semibold text-muted">Follow-up of</p>
              <nav className="eq-seg flex-wrap" aria-label="Follow-up of">
                {!ownRegions && (
                  <button type="button" aria-pressed={at.scope === 'office'} onClick={() => go('office', null)}>Whole office</button>
                )}
                {MARKET_REGIONS.filter((r) => !ownRegions || ownRegions.includes(r.value)).map((r) => (
                  <button key={r.value} type="button" aria-pressed={at.scope === 'team' && (at.id ?? data.id) === r.value} onClick={() => go('team', r.value)}>
                    {r.label}
                  </button>
                ))}
              </nav>
            </div>
          )}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="min-w-0 space-y-5">
              {mine && (
                <LookPanel title="Needs attention" testId="needs-attention">
                  {attention.length === 0 && <p className="text-[15px] text-muted">Nothing needs attention right now.</p>}
                  <ul className="divide-y divide-line">
                    {attention.map((a) => (
                      <li key={a.key}>
                        <button type="button" className="eq-attn" data-tone={a.tone} onClick={() => pick(a.target)} data-testid={`attention-${a.key}`}>
                          <span className="eq-icotile" aria-hidden>
                            {a.key === 'vipOpen' ? <NavIcon name="cable" className="h-[18px] w-[18px]" /> : a.key === 'late' ? <AlertTriangle className="h-[18px] w-[18px]" /> : <Clock className="h-[18px] w-[18px]" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="eq-attn-title">{(ownPage && MINE_WORDS[a.key]) || a.label}</span>
                            <span className="block text-[15px] text-muted">{a.detail}</span>
                          </span>
                          <span className="eq-chip tabular-nums" data-tone={a.tone === 'critical' ? 'late' : a.tone === 'warning' ? 'near' : undefined}>
                            {a.tone === 'warning' ? '● ' : ''}{a.count}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </LookPanel>
              )}
              <OldestOpen page={data} onOpenQuotation={open} />
              {!mine && !ownRegions && <VipNow page={data} onPick={pick} />}
            </div>
            <div className="flex min-w-0 flex-col gap-5 [&>*:last-child]:flex-1">
              <OutputSection page={data} onOpenToday={() => pick('doneToday')} />
              <TrendSection page={data} />
            </div>
          </div>
          <TimeQualitySection page={data} />
          {!mine && <LoadSection page={data} onOpenEngineer={(id) => go('engineer', id)} />}
          <TeamsSection page={data} onOpenTeam={(region) => go('team', region)} />
        </>
      )}
    </LookPage>
  );
};
