/**
 * Guard for the inquiry-line costing endpoints (calculate-cost, read costing, V2 costing runs).
 *
 * Costing users run costing for a line without holding any COMMERCIAL·INQUIRY permission, so the generic
 * inquiry guard (`assertCanManageInquiry`) would refuse them. This guard only ever WIDENS access for the
 * costing endpoints: whoever passed the inquiry guard still passes; in addition an internal user who may
 * calculate inquiry costs (COSTING_RUN calculate/recalculate) passes. Technical Office engineers are refused,
 * customers behave exactly as before, and no inquiry permission is granted to anyone.
 */
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import {
  assertCanCalculateInquiryCost,
  assertCanManageInquiry,
  assertNotTechnicalOfficeEngineer,
} from './rbac';
import { assertCustomerBusinessScope, auditAmbiguousCustomerScope } from './customerScope';

interface GuardRequest {
  headers: { authorization?: string };
}
interface GuardResponse {
  status: (code: number) => { json: (body: unknown) => unknown };
}

/** Throws when the actor may not use the inquiry costing endpoints. Pure (no I/O). */
export function assertCanUseInquiryCostingEndpoints(actor: RequestActor): void {
  if (actor.userType === 'customer') {
    assertCanManageInquiry(actor);
    assertCustomerBusinessScope(actor);
    return;
  }
  assertNotTechnicalOfficeEngineer(actor, 'inquiry costing');
  try {
    assertCanManageInquiry(actor);
  } catch (err) {
    if (!(err instanceof DomainError) || err.code !== 'UNAUTHORIZED') throw err;
    // Not an inquiry manager: allowed only through the costing permission.
    assertCanCalculateInquiryCost(actor);
  }
  assertCustomerBusinessScope(actor);
}

/** True when the actor also holds the regular inquiry permissions (used to decide how much of the inquiry to return). */
export function canManageInquiryToo(actor: RequestActor): boolean {
  try {
    assertCanManageInquiry(actor);
    return true;
  } catch {
    return false;
  }
}

export async function requireCostingInquiryAuth(
  req: GuardRequest,
  res: GuardResponse,
  options: { unauthorizedStatus?: 401 | 403 } = {}
): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanUseInquiryCostingEndpoints(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      if (err.code === 'CONFIGURATION_REQUIRED') await auditAmbiguousCustomerScope(actor);
      const status = err.code === 'UNAUTHORIZED' ? (options.unauthorizedStatus ?? 403) : 403;
      res.status(status).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}
