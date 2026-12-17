/**
 * Who may use the cable library (Rematch, cable history, the C2 library, the VIP build page): the Technical
 * Office only. The history names other customers, their quotations and requests, so it stays with the TO.
 */
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { flowActorRoles } from '../../domain/quotationFlow';
import { customCableActorFrom } from '../../domain/customCableWorkflow';

/** Technical Office engineers and managers (and administrators). */
export function canUseCableLibrary(actor: RequestActor): boolean {
  if (!actor.id && !actor.email && !actor.name) return false;
  if (actor.userType === 'customer') return false;
  const roles = flowActorRoles(actor);
  const caps = customCableActorFrom(actor);
  return Boolean(roles.technicalOffice || caps.canWorkTechnicalOffice || caps.canApproveCustomCable);
}

export function assertCanUseCableLibrary(actor: RequestActor): void {
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The cable library is for the Technical Office.');
  if (!canUseCableLibrary(actor)) throw issue('UNAUTHORIZED', 'Only the Technical Office can rematch cables.');
}
