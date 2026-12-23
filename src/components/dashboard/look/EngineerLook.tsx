import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import type { OfficeListKey } from '../../../domain/dashboardStates';
import { formatElapsed } from '../../../domain/elapsedFormat';
import { VIP_CABLES_PATH } from '../../../domain/technicalOfficeTabs';
import { quotationFlowLinks } from '../../../services/quotationFlowApiService';
import { EngineerAtAGlance, EngineerBoxCards } from '../../quotation-flow/EngineerBoxCards';
import { engineerBoxAttention } from '../attentionModels';
import { engineerAttentionLink, engineerBoxLink, officeListLink } from '../dashboardLinks';
import { useOfficeEngineerFigures, type useEngineerDashboard } from '../useDashboardData';
import { LookPage, LookPanel, WorkRowLine } from './LookParts';
import { DaysGrid } from './OfficeWork';
import { StateCards } from './StateCards';

const MY_FOLLOW_UP = '/internal/technical-office?tab=quotations&follow=me';

/**
 * A Technical Office engineer's dashboard in the new look (R13-15): their Finished, Pending and Late, their own work oldest first (or by
 * day), then the box's cards and the line with their week, as before. Their own work and the shared box only.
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
      attention={s ? engineerBoxAttention(s).map((a) => ({ ...a, onPick: () => navigate(engineerAttentionLink(a.target, currentUser?.id)) })) : null}
    >
      <StateCards
        counts={f?.states ?? null}
        how={{
          finished: `Mine today${f ? `, ${f.finishedThisWeek} this week` : ''}`,
          pending: `My work and the box${f ? ` (${f.inBox} in the box${f.states.onHold ? `, ${f.states.onHold} on hold` : ''})` : ''}`,
          late: `Mine, over 3 working days${f?.boxLate ? `; ${f.boxLate} more in the box` : ''}`,
        }}
        onOpen={openList}
      />
      {f && (
        <LookPanel
          title={`My quotations (${f.mine.length})`}
          testId="my-quotations"
          actions={
            <div className="flex gap-2" role="group" aria-label="Show my quotations">
              <button type="button" className="dl-btn" aria-pressed={!byDay} onClick={() => setByDay(false)}>Oldest first</button>
              <button type="button" className="dl-btn" aria-pressed={byDay} onClick={() => setByDay(true)}>By day</button>
            </div>
          }
        >
          {f.mine.length === 0 ? (
            <p className="text-[13px]">Nothing is with you now. The box has {f.inBox}.</p>
          ) : byDay ? (
            <DaysGrid columns={f.days} onOpen={openQuotation} />
          ) : (
            <ul>
              {f.mine.map((row) => (
                <WorkRowLine key={row.inquiryId} row={row} onOpen={openQuotation} showHolder={false} />
              ))}
            </ul>
          )}
        </LookPanel>
      )}
      <EngineerBoxCards stats={s} cardProps={(card) => ({ onViewAll: () => navigate(engineerBoxLink(card)), viewAllLabel: 'Open list' })} />
      {s && (
        <EngineerAtAGlance
          stats={s}
          oldestAge={oldest ? formatElapsed(oldest.ageMs) : undefined}
          onOpenOldest={openQuotation}
          onOpenVip={() => navigate(VIP_CABLES_PATH)}
          onOpenFollowUp={() => navigate(MY_FOLLOW_UP)}
        />
      )}
    </LookPage>
  );
};
