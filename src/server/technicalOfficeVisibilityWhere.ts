import type { Prisma } from '@prisma/client';
import { DomainError } from '../platform/errors/domainError';
import { canFilterByCoworker, type TechnicalOfficeVisibility } from '../domain/orgStructure';

/** Prisma filter for the Technical Office requests an actor may see (optionally narrowed to one co-worker). */
export function technicalOfficeRequestWhere(
  visibility: TechnicalOfficeVisibility,
  coworkerUserId?: string
): Prisma.TechnicalOfficeRequestWhereInput {
  let scope: Prisma.TechnicalOfficeRequestWhereInput;
  switch (visibility.kind) {
    case 'unrestricted':
      scope = {};
      break;
    case 'teams':
      scope = {
        OR: [
          { teamId: { in: [...visibility.teamIds] } },
          { assignedToUserId: { in: [...visibility.memberUserIds] } },
          { customerId: { in: [...visibility.customerIds] } },
        ],
      };
      break;
    case 'own':
      // rc7: an engineer sees their own requests AND the unassigned pool, so they can Take one.
      scope = { OR: [{ assignedToUserId: visibility.userId }, { assignedToUserId: null, customCableState: { in: [...POOL_STATES] } }] };
      break;
  }
  if (!coworkerUserId) return scope;
  if (!canFilterByCoworker(visibility, coworkerUserId)) {
    throw new DomainError('UNAUTHORIZED', 'That co-worker is not allowed in your Technical Office scope.');
  }
  return { AND: [scope, { assignedToUserId: coworkerUserId }] };
}

export interface ScopedRequestRow {
  teamId: string | null;
  assignedToUserId: string | null;
  customerId: string | null;
  customCableState?: string | null;
}

/** Unassigned requests waiting in the Technical Office pool (engineers may Take them). */
export const POOL_STATES = ['SUBMITTED_TO_TO', 'RETURNED_TO_TO'] as const;

/** In-memory twin of `technicalOfficeRequestWhere` for single-request checks. */
export function requestIsInScope(visibility: TechnicalOfficeVisibility, row: ScopedRequestRow): boolean {
  switch (visibility.kind) {
    case 'unrestricted':
      return true;
    case 'teams':
      return (
        (row.teamId !== null && visibility.teamIds.includes(row.teamId)) ||
        (row.assignedToUserId !== null && visibility.memberUserIds.includes(row.assignedToUserId)) ||
        (row.customerId !== null && visibility.customerIds.includes(row.customerId))
      );
    case 'own':
      return (
        row.assignedToUserId === visibility.userId ||
        (row.assignedToUserId === null && (POOL_STATES as readonly string[]).includes(String(row.customCableState || '')))
      );
  }
}

/** A request outside the actor's scope does not exist for them: 404, never the row. */
export function assertRequestInScope(visibility: TechnicalOfficeVisibility, row: ScopedRequestRow & { requestNumber: string }): void {
  if (requestIsInScope(visibility, row)) return;
  throw Object.assign(new Error(`Custom cable request ${row.requestNumber} not found.`), { code: 'NOT_FOUND' });
}
