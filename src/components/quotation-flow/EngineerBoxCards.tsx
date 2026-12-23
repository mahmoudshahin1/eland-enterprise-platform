import React from 'react';
import { AlertTriangle, CheckCircle2, Hand, Hourglass, Inbox, PauseCircle } from 'lucide-react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import { DashboardStatCard } from '../common/DashboardStatCard';
import type { EngineerDashboard } from '../../services/quotationFlowApiService';
import { workingDays, type EngineerCard } from './ToFlowModel';

type CardProps = { selected?: boolean; onViewAll?: () => void; viewAllLabel?: string };

/**
 * The engineer's six cards (items 15, 17): in the box, my work, on hold, mine close to the limit, late, done today.
 * In the box they are the filter of the list; on the home page (R5) each opens the box on its card.
 */
export const EngineerBoxCards: React.FC<{ stats: EngineerDashboard | null; cardProps: (card: EngineerCard) => CardProps }> = ({ stats: s, cardProps: pick }) => (
  <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="to-box-counters">
    <DashboardStatCard size="compact" icon={Inbox} label="In the box" value={s?.inBox ?? '—'} subtitle={s && s.urgentInBox > 0 ? <span>{s.urgentInBox} urgent</span> : undefined} {...pick('inBox')} />
    <DashboardStatCard size="compact" icon={Hand} label="My work" value={s?.myWork ?? '—'} subtitle={s ? <span>{s.mineInProgress} in progress · {s.mineAtProcurement} at Procurement</span> : undefined} {...pick('myWork')} />
    <DashboardStatCard size="compact" icon={PauseCircle} label="On hold" value={s?.onHold ?? '—'} subtitle={s ? <span>Mine: {s.mineOnHold}</span> : undefined} {...pick('onHold')} />
    <DashboardStatCard size="compact" icon={Hourglass} label="Mine close to the limit" value={s?.mineNearLimit ?? '—'} subtitle={<span>Within a day of {TECHNICAL_OFFICE_DUE_WORKING_DAYS} days</span>} {...pick('nearLimit')} />
    <DashboardStatCard
      size="compact"
      icon={AlertTriangle}
      label={`Late (over ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} days)`}
      value={s?.late ?? '—'}
      subtitle={s ? <span className={s.mineLate > 0 ? 'text-red-700' : undefined}>Mine: {s.mineLate}</span> : undefined}
      {...pick('late')}
    />
    <DashboardStatCard
      size="compact"
      icon={CheckCircle2}
      label="Done today (mine)"
      value={s?.doneToday ?? '—'}
      subtitle={s ? <span>{s.releasedToday} released · {s.returnedToday} returned · {s.rejectedToday} rejected</span> : undefined}
      {...pick('doneToday')}
    />
  </div>
);

/** One line with the engineer's own work at a glance: done this week, my oldest, VIP requests with me, my follow-up. */
export const EngineerAtAGlance: React.FC<{
  stats: EngineerDashboard;
  /** Its age as "1 d 6 h", shown before the working days (the new look). */
  oldestAge?: string;
  onOpenOldest: (inquiryId: string) => void;
  onOpenVip: () => void;
  onOpenFollowUp?: () => void;
}> = ({ stats: s, oldestAge, onOpenOldest, onOpenVip, onOpenFollowUp }) => (
  <p className="flex flex-wrap items-center gap-x-5 gap-y-1 border border-[#ccdcec] bg-[#f8fafd] px-4 py-2 text-[13px] text-slate-800" data-testid="to-at-a-glance">
    <span>
      Done this week: <strong className="tabular-nums">{s.doneThisWeek}</strong>
    </span>
    <span>
      My oldest:{' '}
      {s.myOldest ? (
        <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => onOpenOldest(s.myOldest!.inquiryId)}>
          {s.myOldest.number} · {oldestAge ? `${oldestAge} · ` : ''}{workingDays(s.myOldest.days)}
        </button>
      ) : (
        'none'
      )}
    </span>
    <span>
      VIP cable requests with me:{' '}
      <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={onOpenVip}>
        {s.myVipRequests}
      </button>
    </span>
    {onOpenFollowUp && (
      <button type="button" className="ml-auto text-[#0050a2] hover:underline" onClick={onOpenFollowUp}>
        My follow-up
      </button>
    )}
  </p>
);
