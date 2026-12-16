/** Sales workbench status pills (pure; shared by the API counts and the UI filter). */

import type { SalesWorkbenchState } from './salesWorkbench';

export type SalesStatusPill = 'all' | 'ready' | 'inProgress' | 'quoted' | 'won' | 'lostReturned' | 'cancelledByCustomer';

export const SALES_STATUS_PILLS: readonly { id: SalesStatusPill; label: string }[] = [
  { id: 'all', label: 'All Requests' },
  { id: 'ready', label: 'Ready for Sales' },
  { id: 'inProgress', label: 'In Progress' },
  { id: 'quoted', label: 'Quoted' },
  { id: 'won', label: 'Approved / Won' },
  { id: 'lostReturned', label: 'Returned / Lost' },
  { id: 'cancelledByCustomer', label: 'Cancelled by customer' },
];

const PILL_STATES: Record<Exclude<SalesStatusPill, 'all'>, readonly SalesWorkbenchState[]> = {
  ready: ['READY_FOR_SALES'],
  inProgress: ['IN_PROGRESS'],
  quoted: ['QUOTED'],
  won: ['WON'],
  lostReturned: ['LOST', 'RETURNED'],
  cancelledByCustomer: ['CANCELLED_BY_CUSTOMER'],
};

export type SalesStatusCounts = Record<SalesStatusPill, number>;

export function salesPillMatches(pill: SalesStatusPill, state: SalesWorkbenchState): boolean {
  return pill === 'all' || PILL_STATES[pill].includes(state);
}

export function countBySalesPill(states: readonly SalesWorkbenchState[]): SalesStatusCounts {
  const counts: SalesStatusCounts = { all: states.length, ready: 0, inProgress: 0, quoted: 0, won: 0, lostReturned: 0, cancelledByCustomer: 0 };
  for (const state of states) {
    for (const pill of Object.keys(PILL_STATES) as Exclude<SalesStatusPill, 'all'>[]) {
      if (PILL_STATES[pill].includes(state)) counts[pill] += 1;
    }
  }
  return counts;
}
