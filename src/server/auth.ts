import jwt from 'jsonwebtoken';
import { getPrisma } from './db';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { permissionCode } from '../domain/permissionCatalog';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { DEV_JWT_SECRET_MARKER } from './seedPasswordPolicy';
import { ACTIVE_COMPANY_LINK } from './customerCompanyStatus';
import { resolveInquiryProcessFromCustomer, type CustomerProcessRecord } from '../domain/inquiryProcessResolver';

export const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32;

/**
 * Reject missing, development-marked (seedPasswordPolicy DEV_JWT_SECRET_MARKER, the shape of the former fixed
 * development key) or short JWT secrets for production/demo public hosts.
 */
export function validateProductionJwtSecret(configured: string | undefined): string {
  if (!configured || !configured.trim()) {
    throw new Error('JWT_SECRET must be configured to a non-default value in production.');
  }
  const trimmed = configured.trim();
  if (DEV_JWT_SECRET_MARKER.test(trimmed)) {
    throw new Error('JWT_SECRET must be configured to a non-default value in production.');
  }
  if (trimmed.length < MIN_PRODUCTION_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_PRODUCTION_JWT_SECRET_LENGTH} characters in production.`
    );
  }
  return trimmed;
}

/**
 * Outside production without JWT_SECRET, a random key for this process only (no key is kept in code): sessions end
 * when the server restarts, and a second process that must verify the same tokens needs JWT_SECRET set.
 */
export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.JWT_SECRET;
  if (env.NODE_ENV === 'production') {
    return validateProductionJwtSecret(configured);
  }
  if (configured && configured.trim()) return configured;
  console.warn('[auth] JWT_SECRET is not set: using a random key for this process (sessions end on restart).');
  return randomBytes(48).toString('base64url');
}

export const JWT_SECRET = resolveJwtSecret();
export const JWT_ISSUER = 'Energya.DotNet9.JwtAuthority';
export const JWT_AUDIENCE = 'Energya.Connect.Api';

export type CustomerScopeStatus = 'resolved' | 'none' | 'ambiguous' | 'internal';

export interface RequestActor {
  id?: string;
  name?: string;
  email?: string;
  userType?: string;
  role?: string;
  roles?: string[];
  permissions?: Record<string, boolean>;
  permissionCodes?: string[];
  customerId?: string;
  customerCode?: string;
  customerScopeKeys?: string[];
  customerMasterIds?: string[];
  customerScopeStatus?: CustomerScopeStatus;
  sessionId?: string;
  department?: string;
  username?: string;
  accountStatus?: string;
  /**
   * R13-18: the customer's one active company runs the VIP process (its own setting, else its classification, segment or group). Set only by
   * hydrateActorFromDatabase, never from a token or a request; anything else leaves it unset, which means an ordinary customer.
   */
  vipCustomer?: boolean;
  /** The account is marked Section Head of the Technical Office. Set only by hydrateActorFromDatabase, never from a token or a request. */
  technicalOfficeSectionHead?: boolean;
}

export function actorFromAuthorizationHeader(authorization?: string): RequestActor {
  if (!authorization?.startsWith('Bearer ')) return {};
  try {
    const decoded: any = jwt.verify(authorization.slice(7), JWT_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    return {
      id: decoded.sub || decoded.id,
      name: decoded.name || decoded.email || decoded.unique_name,
      email: decoded.email,
      userType: decoded.userType,
      role: decoded.role,
      roles: Array.isArray(decoded.roles) ? decoded.roles : decoded.role ? [decoded.role] : [],
      permissions: decoded.permissions,
      permissionCodes: Array.isArray(decoded.permissionCodes) ? decoded.permissionCodes : undefined,
      customerId: decoded.customerId,
      customerCode: decoded.customerCode,
      customerScopeKeys: Array.isArray(decoded.customerScopeKeys) ? decoded.customerScopeKeys : undefined,
      customerMasterIds: Array.isArray(decoded.customerMasterIds) ? decoded.customerMasterIds : undefined,
      sessionId: typeof decoded.sid === 'string' ? decoded.sid : undefined,
      department: decoded.department,
      username: decoded.username,
      accountStatus: decoded.accountStatus,
    };
  } catch {
    return {};
  }
}

async function sessionIsActive(sessionId: string | undefined, userId: string | undefined): Promise<boolean> {
  if (!sessionId || !userId) return false;
  const prisma = getPrisma();
  if (!prisma) return false;
  const session = await prisma.userSession.findUnique({ where: { id: sessionId } });
  if (!session) return false;
  if (session.userId !== userId) return false;
  if (session.revokedAt) return false;
  if (session.expiresAt < new Date()) return false;
  return true;
}

/** R13-18: a customer account whose one active company runs the VIP process. No company, several, or no process recorded: an ordinary customer. */
export function isVipCompanyUser(userType: string, scope: CustomerScopeStatus, company: CustomerProcessRecord | null | undefined): boolean {
  return userType === 'customer' && scope === 'resolved' && resolveInquiryProcessFromCustomer(company).processCode === 'VIP_FAST_TRACK';
}

export async function hydrateActorFromDatabase(actor: RequestActor): Promise<RequestActor> {
  if (!actor.id) return actor;
  const prisma = getPrisma();
  if (!prisma) return actor;
  try {
    const user = await prisma.userAccount.findUnique({
      where: { id: actor.id },
      include: {
        roles: {
          include: {
            role: {
              include: { permissions: { include: { permission: true } } },
            },
          },
        },
        // A6: a link counts only when the link and its company are ACTIVE (company status controls access).
        customerUsers: { where: ACTIVE_COMPANY_LINK, include: {
            customer: {
              include: {
                customerGroup: { select: { defaultInquiryProcessCode: true } },
                classification: { select: { defaultInquiryProcessCode: true } },
                segment: { select: { defaultInquiryProcessCode: true } },
              },
            },
          },
        },
      },
    });
    if (!user) {
      // A6: a session-bound customer token whose account cannot be read back keeps no access (fail closed).
      if (actor.userType === 'customer' && actor.sessionId) return {};
      // Increment 1–11 / unit-test JWTs (no session id): no UserAccount row, claims stay as signed.
      return actor;
    }
    if (!actor.sessionId || !(await sessionIsActive(actor.sessionId, user.id))) {
      return {};
    }
    if (!user.isActive || user.isLocked || user.status === 'INACTIVE' || user.status === 'LOCKED') {
      return {};
    }
    const codes = [
      ...new Set(
        user.roles.flatMap((ur) =>
          ur.role.isActive
            ? ur.role.permissions
                .filter((rp) => rp.permission.isActive)
                .map((rp) => permissionCode(rp.permission))
            : []
        )
      ),
    ];
    // The role codes come from active roles, like the permissions above.
    const roleCodes = user.roles.filter((ur) => ur.role.isActive).map((ur) => ur.role.code);
    const links = user.customerUsers;
    const isCustomer = user.userType === 'customer';
    let customerScopeStatus: CustomerScopeStatus = 'internal';
    let scopedLinks = links;
    if (isCustomer) {
      if (links.length === 1) {
        customerScopeStatus = 'resolved';
        scopedLinks = links;
      } else if (links.length === 0) {
        customerScopeStatus = 'none';
        scopedLinks = [];
      } else {
        customerScopeStatus = 'ambiguous';
        scopedLinks = [];
      }
    }
    const masterIds = scopedLinks.map((l) => l.customerId);
    const customerScopeKeys =
      isCustomer && customerScopeStatus !== 'resolved'
        ? []
        : [
            ...new Set(
              [
                ...(isCustomer ? [] : [user.id, user.email, user.customerId]),
                ...(isCustomer && customerScopeStatus === 'resolved'
                  ? [user.id, user.email, user.customerId, scopedLinks[0].customerId, scopedLinks[0].customer.code]
                  : [...masterIds, ...scopedLinks.map((l) => l.customer.code), user.id, user.email, user.customerId]),
              ].filter((v): v is string => Boolean(v))
            ),
          ];
    const primary = scopedLinks[0]?.customer;
    return {
      id: user.id,
      name: user.fullName,
      email: user.email,
      username: user.username,
      userType: user.userType,
      role: roleCodes[0],
      roles: roleCodes,
      sessionId: actor.sessionId,
      customerId: primary?.id || (isCustomer ? undefined : user.customerId || undefined),
      customerCode: primary?.code || (isCustomer ? undefined : user.customerId || undefined),
      customerMasterIds: masterIds,
      customerScopeKeys,
      customerScopeStatus,
      department: user.department || undefined,
      accountStatus: user.status,
      ...(isVipCompanyUser(user.userType, customerScopeStatus, primary) ? { vipCustomer: true } : {}),
      ...(user.userType !== 'customer' && user.isTechnicalOfficeSectionHead ? { technicalOfficeSectionHead: true } : {}),
      permissionCodes: codes,
      permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
    };
  } catch {
    return {};
  }
}

interface ActorOfRequest {
  authorization: string | undefined;
  actor: RequestActor;
  until: number;
}
const actorOfRequest = new AsyncLocalStorage<ActorOfRequest>();
/** Long enough for the checks at the start of one request; work that goes on longer reads the account again. */
const REUSE_ACTOR_MS = 2000;

/** Runs the rest of a request with the actor the access gate has just read, so its route does not read the same account and roles again. */
export function runWithRequestActor(authorization: string | undefined, actor: RequestActor, rest: () => void): void {
  actorOfRequest.run({ authorization, actor, until: Date.now() + REUSE_ACTOR_MS }, rest);
}

export async function resolveRequestActor(authorization?: string): Promise<RequestActor> {
  const known = actorOfRequest.getStore();
  if (known && authorization && known.authorization === authorization && Date.now() < known.until) return { ...known.actor };
  const actor = actorFromAuthorizationHeader(authorization);
  return hydrateActorFromDatabase(actor);
}

export function signTestToken(actor: RequestActor): string {
  return jwt.sign(
    {
      sub: actor.id || 'u-test',
      sid: actor.sessionId,
      name: actor.name,
      email: actor.email,
      userType: actor.userType,
      role: actor.role,
      roles: actor.roles,
      permissions: actor.permissions,
      permissionCodes: actor.permissionCodes,
      customerId: actor.customerId,
      customerCode: actor.customerCode,
      department: actor.department,
      username: actor.username,
    },
    JWT_SECRET,
    { expiresIn: '1h', issuer: JWT_ISSUER, audience: JWT_AUDIENCE }
  );
}
