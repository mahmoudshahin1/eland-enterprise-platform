/** Workbench status pills for custom cable requests (pure; shared by the API counts and the UI filter). */

import type { CustomCableState } from './customCableWorkflow';

export type CustomCableStatusPill = 'all' | 'submitted' | 'inReview' | 'awaitingApproval' | 'approved' | 'returnedRejected';

export const CUSTOM_CABLE_STATUS_PILLS: readonly { id: CustomCableStatusPill; label: string }[] = [
  { id: 'all', label: 'All Requests' },
  { id: 'submitted', label: 'Submitted' },
  { id: 'inReview', label: 'In Review' },
  { id: 'awaitingApproval', label: 'Awaiting Approval' },
  { id: 'approved', label: 'Approved' },
  { id: 'returnedRejected', label: 'Returned / Rejected' },
];

const PILL_STATES: Record<Exclude<CustomCableStatusPill, 'all'>, readonly CustomCableState[]> = {
  submitted: ['SUBMITTED_TO_TO'],
  inReview: ['TO_IN_REVIEW'],
  awaitingApproval: ['CABLE_CREATED'],
  approved: ['COSTING_IN_PROGRESS', 'COSTING_APPROVAL', 'SALES_READY', 'CUSTOMER_NOTIFIED'],
  returnedRejected: ['RETURNED_TO_TO', 'REJECTED'],
};

export type CustomCableStatusCounts = Record<CustomCableStatusPill, number>;

export function statusPillMatches(pill: CustomCableStatusPill, state: CustomCableState): boolean {
  return pill === 'all' || PILL_STATES[pill].includes(state);
}

export function countByStatusPill(states: readonly CustomCableState[]): CustomCableStatusCounts {
  const counts: CustomCableStatusCounts = { all: states.length, submitted: 0, inReview: 0, awaitingApproval: 0, approved: 0, returnedRejected: 0 };
  for (const state of states) {
    for (const pill of Object.keys(PILL_STATES) as Exclude<CustomCableStatusPill, 'all'>[]) {
      if (PILL_STATES[pill].includes(state)) counts[pill] += 1;
    }
  }
  return counts;
}

/** Free-text match over the fields the workbench search covers (case-insensitive, every term must hit). */
export function requestMatchesSearch(
  fields: readonly (string | number | null | undefined)[],
  query: string
): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = fields.map((f) => (f == null ? '' : String(f).toLowerCase())).join(' | ');
  return terms.every((t) => haystack.includes(t));
}
