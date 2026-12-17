import type { CableParams } from './cableParameters';
import { compareCableParams } from './cableRematch';

/**
 * VIP Custom Cables: the engineer's requests grouped by inquiry, so one build page holds every cable the
 * customer asked for on one inquiry. A request without an inquiry is a group of its own.
 */
export interface VipRequestLike {
  id: string;
  requestNumber: string;
  state: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  customerName: string | null;
  updatedAt: string;
}

export interface VipCableGroup<T extends VipRequestLike = VipRequestLike> {
  /** The inquiry id, or `request:<id>` for a request without an inquiry. */
  key: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  customerName: string | null;
  requests: T[];
  /** Cables still to build (in design or returned). */
  openCount: number;
  /** Sent for the Tech Lead's approval. */
  waitingCount: number;
  /** Approved and later steps. */
  doneCount: number;
  updatedAt: string;
}

export type VipBuildPhase = 'TO_BUILD' | 'WAITING' | 'DONE';

const TO_BUILD = new Set(['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'RETURNED_TO_TO']);
const WAITING = new Set(['CABLE_CREATED']);

export function vipBuildPhase(state: string): VipBuildPhase {
  if (TO_BUILD.has(state)) return 'TO_BUILD';
  if (WAITING.has(state)) return 'WAITING';
  return 'DONE';
}

export const VIP_PHASE_LABEL: Record<VipBuildPhase, string> = {
  TO_BUILD: 'To build',
  WAITING: 'Waiting for approval',
  DONE: 'Done',
};

export function vipGroupKey(r: Pick<VipRequestLike, 'id' | 'inquiryId'>): string {
  return r.inquiryId || `request:${r.id}`;
}

/** Groups with cables to build first, then the most recently changed. */
export function groupVipRequests<T extends VipRequestLike>(requests: readonly T[]): VipCableGroup<T>[] {
  const groups = new Map<string, VipCableGroup<T>>();
  for (const r of requests) {
    const key = vipGroupKey(r);
    let g = groups.get(key);
    if (!g) {
      g = { key, inquiryId: r.inquiryId, inquiryNumber: r.inquiryNumber, customerName: r.customerName, requests: [], openCount: 0, waitingCount: 0, doneCount: 0, updatedAt: r.updatedAt };
      groups.set(key, g);
    }
    g.requests.push(r);
    const phase = vipBuildPhase(r.state);
    if (phase === 'TO_BUILD') g.openCount += 1;
    else if (phase === 'WAITING') g.waitingCount += 1;
    else g.doneCount += 1;
    if (r.updatedAt > g.updatedAt) g.updatedAt = r.updatedAt;
    if (!g.customerName && r.customerName) g.customerName = r.customerName;
  }
  for (const g of groups.values()) g.requests.sort((a, b) => a.requestNumber.localeCompare(b.requestNumber));
  return [...groups.values()].sort((a, b) => {
    if ((a.openCount > 0) !== (b.openCount > 0)) return a.openCount > 0 ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/** Groups that hold at least one request in the phase (all groups for 'ALL'). */
export function filterVipGroups<T extends VipRequestLike>(groups: readonly VipCableGroup<T>[], phase: VipBuildPhase | 'ALL', query = ''): VipCableGroup<T>[] {
  const q = query.trim().toLowerCase();
  return groups.filter((g) => {
    if (phase === 'TO_BUILD' && g.openCount === 0) return false;
    if (phase === 'WAITING' && g.waitingCount === 0) return false;
    if (phase === 'DONE' && g.doneCount === 0) return false;
    if (!q) return true;
    const hay = [g.inquiryNumber, g.customerName, ...g.requests.map((r) => r.requestNumber)].join(' ').toLowerCase();
    return hay.includes(q);
  });
}

/**
 * Which cable of the build page a cable read from a document belongs to: the one whose requested parameters
 * it matches best (ties keep the page order). Null when the page has no cable or nothing in common.
 */
export function pairEntryWithCable<T extends { id: string; params: CableParams }>(
  entryParams: CableParams,
  cables: readonly T[]
): { id: string; matchPercent: number } | null {
  let best: { id: string; matchPercent: number } | null = null;
  for (const c of cables) {
    const { matchPercent } = compareCableParams(c.params, entryParams);
    if (matchPercent > 0 && (!best || matchPercent > best.matchPercent)) best = { id: c.id, matchPercent };
  }
  return best;
}
