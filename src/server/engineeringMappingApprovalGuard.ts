/** Attribute mappings can only be approved by a Technical Office supervisor (team supervisor/manager, TO manager role or admin). */

import type { RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { actorRoleCodes, loadOrgContext } from './orgStructureRepository';
import { isTechnicalOfficeSupervisor } from '../domain/orgStructure';

export const SUPERVISOR_ONLY_APPROVAL_MESSAGE = 'Only a Technical Office supervisor can approve attributes.';

export async function isMappingSupervisor(actor: RequestActor): Promise<boolean> {
  const { memberships } = await loadOrgContext(actor.id || '');
  return isTechnicalOfficeSupervisor(actorRoleCodes(actor), memberships);
}

/** Pure rule: throws unless the actor is a supervisor. Runs after the existing RBAC approve check. */
export function assertSupervisorMayApprove(isSupervisor: boolean): void {
  if (!isSupervisor) throw new DomainError('UNAUTHORIZED', SUPERVISOR_ONLY_APPROVAL_MESSAGE);
}

export async function assertCanApproveMappingInOrg(actor: RequestActor): Promise<void> {
  assertSupervisorMayApprove(await isMappingSupervisor(actor));
}

/** PUT / import must never store APPROVED for a non-supervisor: a requested APPROVED is downgraded to SUBMITTED. */
export function sanitizeRequestedMappingStatus(requested: unknown, isSupervisor: boolean): string | undefined {
  if (typeof requested !== 'string') return undefined;
  const value = requested.trim().toUpperCase();
  if (value === 'APPROVED' && !isSupervisor) return 'SUBMITTED';
  return value;
}
