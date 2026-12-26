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

/** Release returns a held request to the pool; Tech Lead / supervisor only. */
export function canOfferRelease(state: CustomCableState, holderUserId: string | null, user: { canDistribute: boolean }): boolean {
  return user.canDistribute && state === 'TO_IN_REVIEW' && holderUserId != null;
}
