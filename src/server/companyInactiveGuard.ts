/**
 * A6 (Ehab, 19 Dec): "All customer-facing requests must fail with HTTP 403" once the user's company is INACTIVE,
 * and an existing session cannot bypass it. Routes that check neither company scope nor portal permission
 * (notifications, the live stream, /api/auth/me) call this guard. Staff are never refused here.
 */
import { customerCompanyClosesAccess } from './identityService';
import { COMPANY_INACTIVE_CODE, COMPANY_INACTIVE_SIGN_IN_MESSAGE } from './customerCompanyStatus';

export type CompanyClosesAccess = (userId: string, userType: string | null | undefined) => Promise<boolean>;

interface GuardActor {
  id?: string | null;
  userType?: string | null;
}

interface GuardResponse {
  status: (code: number) => { json: (body: unknown) => unknown };
}

export const COMPANY_INACTIVE_FORBIDDEN_BODY = Object.freeze({ error: COMPANY_INACTIVE_SIGN_IN_MESSAGE, code: COMPANY_INACTIVE_CODE });

/** True when the actor is a customer user whose company is INACTIVE. Fails closed: an error in the check refuses. */
export async function actorCompanyIsInactive(actor: GuardActor, closes: CompanyClosesAccess = customerCompanyClosesAccess): Promise<boolean> {
  if (actor.userType !== 'customer' || !actor.id) return false;
  try {
    return await closes(actor.id, actor.userType);
  } catch {
    return true;
  }
}

/** Answers 403 COMPANY_INACTIVE and returns true when the actor's company is INACTIVE; otherwise returns false. */
export async function refuseIfCompanyInactive(
  actor: GuardActor,
  res: GuardResponse,
  closes: CompanyClosesAccess = customerCompanyClosesAccess,
): Promise<boolean> {
  if (!(await actorCompanyIsInactive(actor, closes))) return false;
  res.status(403).json({ ...COMPANY_INACTIVE_FORBIDDEN_BODY });
  return true;
}
