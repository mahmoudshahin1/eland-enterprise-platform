import type { Request, Response } from 'express';
import type { RequestActor } from './auth';
import type { CustomerScope } from './customerScope';
import { assertCustomerScopeStatus, customerScopeForbidden } from './customerScopeGuard';
import type { CustomerCatalogScope } from './customerCatalogScope';
import type { CableSearchQuery } from './masterDataRepository';

/**
 * GET /api/cables/search (Q2). Signed-in users only. Staff search the whole Cable Master as before. A customer is
 * held to the customer catalog rules every other catalog route applies: GLOBAL cables plus the CUSTOMER_ONLY cables
 * of its own one company (by company id, never by code text), and the ASSIGNED_ONLY catalog policy. The customer
 * code filter of a customer is always its own company code from the signed-in scope; `?customerCode=` from the
 * query string is ignored. A customer with no established company (or more than one) gets 403.
 */
export interface CableSearchRouteDeps {
  resolveActor(authorization: string | undefined): Promise<RequestActor>;
  resolveCustomerScope(actor: RequestActor): Promise<CustomerScope>;
  catalogScopeFor(customerMasterIds: string[]): Promise<CustomerCatalogScope>;
  searchCables(query: CableSearchQuery): Promise<object>;
  sendError(res: Response, err: unknown): unknown;
}

export interface CustomerCableSearchScope {
  customerCode: string;
  customerMasterIds: string[];
  assignedOnlyCustomerIds: string[] | null;
}

function uniqueNonEmpty(values: ReadonlyArray<string | null | undefined> | undefined): string[] {
  return [...new Set((values || []).filter((v): v is string => Boolean(v && String(v).trim())))];
}

/** The search scope of a customer actor: exactly one company id and its code, or FORBIDDEN (fails closed). */
export async function customerCableSearchScope(
  actor: RequestActor,
  deps: Pick<CableSearchRouteDeps, 'resolveCustomerScope' | 'catalogScopeFor'>
): Promise<CustomerCableSearchScope> {
  assertCustomerScopeStatus(actor);
  const scope = await deps.resolveCustomerScope(actor);
  const masterIds = uniqueNonEmpty(scope.masterIds);
  if (masterIds.length > 1) throw customerScopeForbidden('ambiguous');
  const customerCode = scope.primaryCode?.trim();
  if (masterIds.length !== 1 || !customerCode) throw customerScopeForbidden('none');
  const catalog = await deps.catalogScopeFor(masterIds);
  return {
    customerCode,
    customerMasterIds: masterIds,
    assignedOnlyCustomerIds: catalog.assignedOnlyCustomerIds?.length ? catalog.assignedOnlyCustomerIds : null,
  };
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

export function createCableSearchHandler(deps: CableSearchRouteDeps) {
  return async (req: Request, res: Response) => {
    try {
      const actor = await deps.resolveActor(req.headers.authorization);
      if (!actor.id && !actor.email && !actor.name) {
        return res.status(401).json({ error: 'Sign in is required to search Cable Master.', code: 'UNAUTHORIZED' });
      }
      const isCustomer = actor.userType === 'customer';
      const customerScope = isCustomer ? await customerCableSearchScope(actor, deps) : null;
      const result = await deps.searchCables({
        q: text(req.query.q),
        customerCode: customerScope ? customerScope.customerCode : text(req.query.customerCode),
        itemCode: text(req.query.itemCode),
        materialNumber: text(req.query.materialNumber),
        family: text(req.query.family),
        voltage: text(req.query.voltage),
        conductor: text(req.query.conductor),
        cores: text(req.query.cores),
        diameter: text(req.query.diameter),
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25,
        excludeTestCables: isCustomer,
        // Staff: null (no restriction). Customer: GLOBAL + its own CUSTOMER_ONLY cables, by company id.
        customerMasterIds: customerScope ? customerScope.customerMasterIds : null,
        assignedOnlyCustomerIds: customerScope ? customerScope.assignedOnlyCustomerIds : null,
      });
      res.json({ ...result, customerScopeApplied: customerScope ? customerScope.customerCode : null });
    } catch (err) {
      deps.sendError(res, err);
    }
  };
}
