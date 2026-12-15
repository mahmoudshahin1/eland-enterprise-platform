import type { Prisma } from '@prisma/client';
import { DomainError } from '../platform/errors/domainError';
import { canFilterByCoworker, type TechnicalOfficeVisibility } from '../domain/orgStructure';

export interface TechnicalOfficeDelegationScope {
  allOwnerIds: readonly string[];
  singleRequestIds: readonly string[];
}

/** Prisma filter for the Technical Office requests an actor may see (optionally narrowed to one co-worker). */
export function technicalOfficeRequestWhere(
  visibility: TechnicalOfficeVisibility,
  coworkerUserId?: string,
  delegationScope?: TechnicalOfficeDelegationScope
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
    case 'own': {
      // Gate 4 (Option A): plain engineers see ONLY their own assigned requests and actively delegated requests (zero unassigned pool).
      const orClauses: Prisma.TechnicalOfficeRequestWhereInput[] = [{ assignedToUserId: visibility.userId }];
      if (delegationScope?.allOwnerIds.length) {
        orClauses.push({ assignedToUserId: { in: [...delegationScope.allOwnerIds] } });
      }
      if (delegationScope?.singleRequestIds.length) {
        orClauses.push({ id: { in: [...delegationScope.singleRequestIds] } });
      }
      scope = orClauses.length === 1 ? orClauses[0] : { OR: orClauses };
      break;
    }
  }
  if (!coworkerUserId) return scope;
  if (!canFilterByCoworker(visibility, coworkerUserId)) {
    throw new DomainError('FORBIDDEN', 'That co-worker is not allowed in your Technical Office scope.');
  }
  return { AND: [scope, { assignedToUserId: coworkerUserId }] };
}

export interface ScopedRequestRow {
  id?: string;
  teamId: string | null;
  assignedToUserId: string | null;
  customerId: string | null;
  customCableState?: string | null;
}

/** Unassigned requests waiting in the Technical Office pool (manager/supervisor S2 dispatch only). */
export const POOL_STATES = ['SUBMITTED_TO_TO', 'RETURNED_TO_TO'] as const;

/** In-memory twin of `technicalOfficeRequestWhere` for single-request checks. */
export function requestIsInScope(
  visibility: TechnicalOfficeVisibility,
  row: ScopedRequestRow,
  delegationScope?: TechnicalOfficeDelegationScope
): boolean {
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
        Boolean(row.assignedToUserId && delegationScope?.allOwnerIds.includes(row.assignedToUserId)) ||
        Boolean(row.id && delegationScope?.singleRequestIds.includes(row.id))
      );
  }
}

/** A request outside the actor's scope does not exist for them: 404, never the row. */
export function assertRequestInScope(
  visibility: TechnicalOfficeVisibility,
  row: ScopedRequestRow & { requestNumber: string },
  delegationScope?: TechnicalOfficeDelegationScope
): void {
  if (requestIsInScope(visibility, row, delegationScope)) return;
  throw Object.assign(new Error(`Custom cable request ${row.requestNumber} not found.`), { code: 'NOT_FOUND' });
}
