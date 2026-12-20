/**
 * A6 (Ehab, 19 Dec): "All customer-facing requests must fail with HTTP 403" once the user's company is INACTIVE,
 * and an existing session cannot bypass it. Routes that check neither company scope nor portal permission
 * (notifications, the live stream, /api/auth/me) call this guard. Staff are never refused here.
 */
import { customerCompanyClosesAccess } from './identityService';
import { actorFromAuthorizationHeader } from './auth';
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

/**
 * Paths under /api that stay open for a customer of an INACTIVE company: sign-in and refresh refuse with
 * COMPANY_INACTIVE themselves, logout ends the session, the password-reset steps need no company, and health is public.
 */
export const COMPANY_GATE_EXEMPT_PATHS: readonly string[] = Object.freeze([
  '/auth/login',
  '/auth/refresh-token',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/health',
  '/platform/health',
]);

export function companyGateExempt(path: string): boolean {
  const clean = path.replace(/\/+$/, '') || '/';
  return COMPANY_GATE_EXEMPT_PATHS.includes(clean.toLowerCase());
}

interface GateRequest {
  path: string;
  headers: { authorization?: string };
}

/**
 * A6 review round 2: one gate for every /api request, mounted before the routers, so no customer-reachable route
 * (master data, workflows, v2 platform, the AI assistant, change-password, ...) answers a customer of an INACTIVE
 * company with 200. Only a verified token whose user type is customer costs a database read; staff and requests without
 * a token pass straight on (each route still checks sign-in). The per-route guards stay as a second line.
 */
export function createCompanyInactiveGate(
  options: { readActor?: (authorization: string | undefined) => GuardActor; closes?: CompanyClosesAccess } = {},
) {
  return async (req: GateRequest, res: GuardResponse, next: (err?: unknown) => void) => {
    try {
      if (companyGateExempt(req.path)) return next();
      const readActor = options.readActor ?? actorFromAuthorizationHeader;
      const actor = readActor(req.headers.authorization);
      if (await refuseIfCompanyInactive(actor, res, options.closes)) return;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
