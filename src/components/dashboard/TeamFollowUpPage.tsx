import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { MARKET_REGIONS } from '../../services/quotationFlowApiService';
import type { FollowUpScope } from '../../services/technicalOfficeDashboardApiService';
import { DashboardShell } from './DashboardShell';
import { LoadSection, NowSection, OutputSection, TeamsSection, TimeQualitySection } from './FollowUpSections';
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

  return (
    <div className="space-y-4" data-testid="team-follow-up">
      <div className="flex flex-wrap items-center gap-3">
        {(trail.length > 0 || onBack) && (
          <button type="button" className="eq-btn2" onClick={back}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back
          </button>
        )}
        <h2 className="eq-h2" data-testid="follow-title">
          {data?.label ?? (at.scope === 'office' ? 'Whole office' : 'Follow-up')}
        </h2>
        {!ownPage && (
          <nav className="ml-auto flex flex-wrap gap-1" aria-label="Follow-up of">
            {!ownRegions && <button type="button" className={`px-2 py-1 text-[12px] ${at.scope === 'office' ? 'bg-[#0050a2] text-white' : 'border border-[#ccdcec] text-[#0050a2]'}`} onClick={() => go('office', null)}>
              Whole office
            </button>}
            {MARKET_REGIONS.filter((r) => !ownRegions || ownRegions.includes(r.value)).map((r) => (
              <button
                key={r.value}
                type="button"
                className={`px-2 py-1 text-[12px] ${at.scope === 'team' && (at.id ?? data?.id) === r.value ? 'bg-[#0050a2] text-white' : 'border border-[#ccdcec] text-[#0050a2]'}`}
                onClick={() => go('team', r.value)}
              >
                {r.label}
              </button>
            ))}
          </nav>
        )}
      </div>
      <DashboardShell
        generatedAt={data?.generatedAt}
        nowMs={page.nowMs}
        loading={page.loading}
        error={page.error}
        onRefresh={() => void page.refresh()}
        note="Working days are Sunday to Thursday, hold time left out. This week starts on Sunday."
        attention={data ? followUpAttention(data).map((a) => ({ ...a, onPick: () => navigate(nowLink(a.target)) })) : null}
      >
        {data && (
          <>
            {data.limited && <p className="bg-amber-50 px-3 py-2 text-[12px] text-amber-900">This month has more finished work than one page reads; the oldest finished rounds are left out of the averages.</p>}
            <NowSection page={data} onPick={(card) => navigate(nowLink(card))} onOpenQuotation={(id) => navigate(`/internal/technical-office/quotations/${encodeURIComponent(id)}`)} />
            <OutputSection page={data} onOpenToday={() => navigate(nowLink('doneToday'))} />
            <TimeQualitySection page={data} />
            {data.scope !== 'engineer' && <LoadSection page={data} onOpenEngineer={(id) => go('engineer', id)} />}
            <TeamsSection page={data} onOpenTeam={(region) => go('team', region)} />
          </>
        )}
      </DashboardShell>
    </div>
  );
};
