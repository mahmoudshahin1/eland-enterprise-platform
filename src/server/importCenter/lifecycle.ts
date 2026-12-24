// Import Center (generic import framework) batch lifecycle.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 1.
//
// A batch created by the legacy /api/master/imports/* flow has lifecycleStatus = null in the
// database and never passes through this module. Only batches created by the new
// /api/import-center/* flow (Task 7 onward) carry one of the statuses below.

import { issue } from '../../platform/errors/domainError';

export type ImportLifecycleStatus =
  | 'DRAFT'
  | 'VALIDATED'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'REJECTED'
  | 'FAILED'
  | 'CANCELLED'
  | 'ROLLED_BACK';

/**
 * The full transition graph. A FAILED batch may be retried by re-queuing it (same approval,
 * no re-approval needed) or cancelled outright. COMPLETED (and FAILED, which may hold partial
 * promotion writes) are the statuses a rollback can start from. REJECTED, CANCELLED and ROLLED_BACK are terminal: once there, nothing moves a
 * batch forward again — a correction always starts a new batch.
 */
export const ALLOWED_TRANSITIONS: Record<ImportLifecycleStatus, ImportLifecycleStatus[]> = {
  DRAFT: ['VALIDATED', 'CANCELLED', 'FAILED'],
  VALIDATED: ['DRAFT', 'AWAITING_APPROVAL', 'CANCELLED'],
  AWAITING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['QUEUED', 'CANCELLED'],
  QUEUED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['COMPLETED', 'FAILED'],
  FAILED: ['QUEUED', 'CANCELLED', 'ROLLED_BACK'],
  COMPLETED: ['ROLLED_BACK'],
  REJECTED: [],
  CANCELLED: [],
  ROLLED_BACK: [],
};

/**
 * Throws DomainError('CONFLICT', 'IMPORT_INVALID_TRANSITION', ...) when `to` is not reachable
 * from `from`. This is the single place that decides whether a lifecycle move is legal; callers
 * (batchService.ts, Task 8/9) never inline their own status checks.
 */
export function assertTransition(from: ImportLifecycleStatus, to: ImportLifecycleStatus): void {
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw issue(
      'CONFLICT',
      `IMPORT_INVALID_TRANSITION: cannot move an import batch from ${from} to ${to}.`,
      { from, to }
    );
  }
}

export function isTerminal(status: ImportLifecycleStatus): boolean {
  return ALLOWED_TRANSITIONS[status].length === 0;
}
