import { Router, type Response } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { createSalesOrderForInquiry, type SalesOrderCreationDeps } from './salesOrderCreationService';
import { prismaSalesOrderCreationDeps } from './salesOrderCreationDeps';

/** POST /api/inquiries/:id/sales-order. 201 created, 401 no session, 403 not allowed, 404 unknown, 409 already created, 422 not ready. */

export interface SalesOrderRouterDeps {
  resolveActor(authorization?: string): Promise<RequestActor>;
  service: SalesOrderCreationDeps;
}

function sendError(res: Response, err: unknown) {
  if (err instanceof DomainError) {
    const status =
      err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : err.code === 'CONFLICT' ? 409 : err.code === 'BUSINESS_RULE_REQUIRED' ? 422 : 400;
    return res.status(status).json({ error: err.message, code: err.code, details: err.details });
  }
  const coded = err as { code?: string; message?: string };
  if (coded?.code === 'NOT_FOUND') return res.status(404).json({ error: coded.message, code: 'NOT_FOUND' });
  return res.status(500).json({ error: 'The Sales Order could not be created.', code: 'VALIDATION_FAILED' });
}

export function createSalesOrderRouter(
  deps: SalesOrderRouterDeps = { resolveActor: resolveRequestActor, service: prismaSalesOrderCreationDeps }
): Router {
  const router = Router();
  router.post('/:id/sales-order', async (req, res) => {
    try {
      const actor = await deps.resolveActor(req.headers.authorization);
      if (!actor.id && !actor.email && !actor.name) {
        return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
      }
      const result = await createSalesOrderForInquiry(actor, String(req.params.id), deps.service);
      res.status(201).json({ salesOrderId: result.salesOrderId, salesOrderNumber: result.salesOrderNumber, adopted: result.adopted });
    } catch (err) {
      sendError(res, err);
    }
  });
  return router;
}

export const salesOrderRouter = createSalesOrderRouter();
