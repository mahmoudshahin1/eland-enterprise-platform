/**
 * Compare-and-swap guard for custom cable request transitions.
 *
 * Two users can read the same SUBMITTED request and both pass the pure state-machine check. The write is
 * therefore conditional on the state and holder that check was made against: the loser updates zero rows
 * and gets a CONFLICT (HTTP 409) instead of silently overwriting the winner.
 */

import type { CustomCableAction } from '../domain/customCableWorkflow';

export interface TransitionSnapshotRow {
  id: string;
  customCableState: string | null;
  assignedToUserId: string | null;
}

/** The slice of a Prisma transaction client this guard needs (kept structural so tests can fake it). */
export interface GuardedUpdateClient {
  technicalOfficeRequest: {
    updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
}

export const ASSIGN_CONFLICT_MESSAGE = 'Request is already assigned. Release it first.';
export const CHANGED_CONFLICT_MESSAGE = 'This request was changed by someone else. Refresh and try again.';

export function conflictMessageFor(action: CustomCableAction): string {
  return action === 'take' || action === 'assign' ? ASSIGN_CONFLICT_MESSAGE : CHANGED_CONFLICT_MESSAGE;
}

/** Applies `data` only when the row still has the state and holder the transition was validated against. */
export async function updateRequestIfUnchanged(
  tx: GuardedUpdateClient,
  row: TransitionSnapshotRow,
  action: CustomCableAction,
  data: Record<string, unknown>
): Promise<void> {
  const { count } = await tx.technicalOfficeRequest.updateMany({
    where: { id: row.id, customCableState: row.customCableState, assignedToUserId: row.assignedToUserId },
    data,
  });
  if (count === 0) {
    throw Object.assign(new Error(conflictMessageFor(action)), { code: 'CONFLICT' });
  }
}
