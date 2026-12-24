import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { projectApprovedCustomCableForActor } from './commercialProjection';
import type { DomainError } from '../platform/errors/domainError';
import type { TechnicalOfficeVisibility } from '../domain/orgStructure';
import { customCableActorFrom } from '../domain/customCableWorkflow';
import { issue } from '../platform/errors/domainError';
import { assertCanProcessTechnicalOffice } from './rbac';
import { customerScopeForbidden } from './customerScopeGuard';
import { technicalOfficeRequestWhere } from './technicalOfficeVisibilityWhere';
import { customerCatalogPermissionDenial } from './cableSearchRoute';

/**
 * GET /api/technical-office/approved-custom-cables (Q2). The list holds each approved custom cable's design
 * parameters and BOM structure, so it is never served to an anonymous caller (401) and fails closed:
 * - a customer passes the P4 company gate, then needs the customer portal permission CUSTOMER_PORTAL:CATALOG:VIEW
 *   (403 otherwise), and gets only the cables of its own one company (`?customerId=` is ignored);
 * - staff need the Technical Office read gate of `GET /api/technical-office/requests` (which already returns each
 *   request's approved cable) and the Technical Office work capability the route used for its scope
 *   (`customCableActorFrom().canWorkTechnicalOffice`); everyone else gets 403. Their list keeps the
 *   organisation scope (supervisors their teams, engineers their own work, the manager and administrator all), and
 *   they may narrow it to one company with `?customerId=`.
 */
export interface ApprovedCustomCablesRouteDeps {
  resolveActor(authorization: string | undefined): Promise<RequestActor>;
  /** Customers only: throws FORBIDDEN without CUSTOMER_PORTAL:CATALOG:VIEW (wired to assertCustomerPortalPermission). */
  assertCatalogPermission(actor: RequestActor): Promise<void>;
  companyGateDenial(actor: RequestActor): Promise<DomainError | null>;
  resolveVisibility(actor: RequestActor): Promise<TechnicalOfficeVisibility>;
  getPrisma(): { approvedCustomCable: { findMany(args: Prisma.ApprovedCustomCableFindManyArgs): Promise<unknown[]> } } | null;
  sendError(res: Response, err: unknown): unknown;
}

export type ApprovedCustomCablesAccess = { kind: 'customer'; customerId: string } | { kind: 'staff' };

/** Who may read the list (pure): throws UNAUTHORIZED or FORBIDDEN, both answered 403. */
export function approvedCustomCablesAccess(actor: RequestActor): ApprovedCustomCablesAccess {
  if (actor.userType === 'customer') {
    const customerId = actor.customerId?.trim();
    if (!customerId) throw customerScopeForbidden('none');
    return { kind: 'customer', customerId };
  }
  assertCanProcessTechnicalOffice(actor);
  if (!customCableActorFrom(actor).canWorkTechnicalOffice) {
    throw issue('UNAUTHORIZED', 'Your role is not authorized to view approved custom cables.');
  }
  return { kind: 'staff' };
}

/** The list filter: a customer's own company only; staff their Technical Office scope, optionally one company. */
export function approvedCustomCablesWhere(
  access: ApprovedCustomCablesAccess,
  query: { customerId?: unknown },
  visibility: TechnicalOfficeVisibility | null
): Prisma.ApprovedCustomCableWhereInput {
  if (access.kind === 'customer') return { customerId: access.customerId };
  if (!visibility) throw issue('UNAUTHORIZED', 'Your role is not authorized to view approved custom cables.');
  const customerId = typeof query.customerId === 'string' && query.customerId.trim() ? query.customerId.trim() : null;
  return {
    ...(customerId ? { customerId } : {}),
    technicalOfficeRequest: technicalOfficeRequestWhere(visibility),
  };
}

export function createApprovedCustomCablesHandler(deps: ApprovedCustomCablesRouteDeps) {
  return async (req: Request, res: Response) => {
    try {
      const actor = await deps.resolveActor(req.headers.authorization);
      if (!actor.id && !actor.email && !actor.name) {
        return res.status(401).json({ error: 'Sign in is required to view approved custom cables.', code: 'UNAUTHORIZED' });
      }
      // P4 second guard: a customer with no or several companies never gets an unfiltered list.
      const denied = await deps.companyGateDenial(actor);
      if (denied) return res.status(403).json({ error: denied.message, code: denied.code });
      if (actor.userType === 'customer') {
        const noPermission = await customerCatalogPermissionDenial(deps.assertCatalogPermission, actor);
        if (noPermission) return res.status(403).json({ error: noPermission.message, code: 'FORBIDDEN' });
      }
      const access = approvedCustomCablesAccess(actor);
      const prisma = deps.getPrisma();
      if (!prisma) return res.json({ cables: [] });
      const visibility = access.kind === 'staff' ? await deps.resolveVisibility(actor) : null;
      const cables = await prisma.approvedCustomCable.findMany({
        where: approvedCustomCablesWhere(access, req.query, visibility),
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      res.json({ cables: cables.map((cable) => projectApprovedCustomCableForActor(cable, actor)) });
    } catch (err) {
      deps.sendError(res, err);
    }
  };
}
