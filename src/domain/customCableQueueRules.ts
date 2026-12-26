/** Which Technical Office actions the queue offers (pure; the server enforces the same rules). */

import type { CustomCableState } from './customCableWorkflow';

/** Take / Assign exist only while nobody holds the request; once assigned they stay hidden until Release. */
export function canOfferTakeOrAssign(
  state: CustomCableState,
  holderUserId: string | null,
  user: { canDistribute: boolean }
): boolean {
  return user.canDistribute && holderUserId == null && (state === 'SUBMITTED_TO_TO' || state === 'RETURNED_TO_TO');
}

/** Nobody holds the request and it waits in the Technical Office pool for a Tech Lead or supervisor to assign it. */
export function awaitsAssignment(state: CustomCableState, holderUserId: string | null): boolean {
  return holderUserId == null && (state === 'SUBMITTED_TO_TO' || state === 'RETURNED_TO_TO');
}

/** Release returns a held request to the pool; Tech Lead / supervisor only. */
export function canOfferRelease(state: CustomCableState, holderUserId: string | null, user: { canDistribute: boolean }): boolean {
  return user.canDistribute && state === 'TO_IN_REVIEW' && holderUserId != null;
}
