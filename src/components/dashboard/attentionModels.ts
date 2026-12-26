/**
 * "Needs attention" items of the Technical Office pages (item 36), as pure rules: which numbers need
 * someone now, in what tone, and which list each one opens. The pages draw them with the shared
 * NeedsAttentionStrip (DashboardShell).
 */
import type { EngineerDashboard } from '../../services/quotationFlowApiService';
import type { AttentionTone, FollowUpPage } from '../../services/technicalOfficeDashboardApiService';
import type { FollowNowCard } from './dashboardLinks';

export interface AttentionModelItem<T> {
  key: string;
  label: string;
  detail: string;
  count: number;
  tone: AttentionTone;
  /** What a click opens: a card of the page (the page turns it into its list link). */
  target: T;
}

/**
 * A follow-up page (an engineer, a team or the office): late and close to the limit among the work its
 * people hold; for an engineer the VIP requests they hold, for a team or the office the box waiting
 * for an engineer. Each item opens the same list as the "Now" card with that number.
 */
export function followUpAttention(page: Pick<FollowUpPage, 'scope' | 'now'>): AttentionModelItem<FollowNowCard>[] {
  const n = page.now;
  const engineer = page.scope === 'engineer';
  const items: AttentionModelItem<FollowNowCard>[] = [
    { key: 'late', label: 'Late', detail: 'Over 3 working days', count: n.late, tone: 'critical', target: 'late' },
    { key: 'nearLimit', label: 'Close to the limit', detail: 'Within a working day of 3 days', count: n.nearLimit, tone: 'warning', target: 'nearLimit' },
    engineer
      ? { key: 'vipOpen', label: 'VIP requests held', detail: 'Custom cables to build', count: n.vipOpen, tone: 'info', target: 'vipOpen' }
      : { key: 'inBox', label: 'In the box', detail: 'Nobody took it yet', count: n.inBox, tone: 'info', target: 'inBox' },
  ];
  return items.filter((i) => i.count > 0);
}

/** Where an engineer box item goes: one of the box's cards (with the engineer's own filter), or a page. */
export type EngineerAttentionTarget = { card: 'late' | 'nearLimit'; mine: boolean } | { page: 'vip' | 'cables' };

/** The engineer's box: mine late, mine close to the limit, and the VIP requests with me. */
export function engineerBoxAttention(s: Pick<EngineerDashboard, 'mineLate' | 'mineNearLimit' | 'myVipRequests' | 'sectionHead'>): AttentionModelItem<EngineerAttentionTarget>[] {
  const items: AttentionModelItem<EngineerAttentionTarget>[] = [
    { key: 'mineLate', label: 'Mine late', detail: 'Over 3 working days', count: s.mineLate, tone: 'critical', target: { card: 'late', mine: true } },
    { key: 'mineNearLimit', label: 'Mine close to the limit', detail: 'Within a working day of 3 days', count: s.mineNearLimit, tone: 'warning', target: { card: 'nearLimit', mine: false } },
    { key: 'myVip', label: 'VIP requests with me', detail: 'Custom cables to build', count: s.myVipRequests, tone: 'info', target: { page: 'vip' } },
    // A Section Head decides the cables the own team brought.
    { key: 'cables', label: 'Cables waiting for approval', detail: 'Of your team, to be added to the Cable Master', count: s.sectionHead?.cablesWaiting ?? 0, tone: 'warning', target: { page: 'cables' } },
  ];
  return items.filter((i) => i.count > 0);
}
