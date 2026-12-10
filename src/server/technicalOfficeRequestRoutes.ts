import { Router, type Response } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { sendToTechnicalOffice, type CustomCableRequestDeps, type TechnicalOfficeRequestInput } from './customCableRequestService';
import { prismaCustomCableRequestDeps } from './customCableRequestDeps';

/**
 * POST /api/inquiries/:id/technical-office-requests — "Send to Technical Office" from the configurator.
 * 201 created, 401 no session, 403 not the inquiry's owner, 404 unknown inquiry,
 * 409 catalog match / too many open requests / inquiry not a draft, 422 configuration or requester invalid (field errors).
 */

export interface TechnicalOfficeRequestRouterDeps {
  resolveActor(authorization?: string): Promise<RequestActor>;
  service: CustomCableRequestDeps;
}

function sendError(res: Response, err: unknown) {
  if (err instanceof DomainError) {
    const status =
      err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : err.code === 'CONFLICT' ? 409 : err.code === 'VALIDATION_FAILED' ? 422 : 400;
    const reason = typeof err.details?.reason === 'string' ? err.details.reason : undefined;
    return res.status(status).json({ error: err.message, code: reason || err.code, details: err.details });
  }
  const coded = err as { code?: string };
  if (coded?.code === 'DB_UNAVAILABLE') return res.status(503).json({ error: 'The database is not available.', code: 'DB_UNAVAILABLE' });
  return res.status(500).json({ error: 'The cable request could not be sent.', code: 'INTERNAL' });
}

function readInput(body: unknown): TechnicalOfficeRequestInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const selections = b.selections && typeof b.selections === 'object' && !Array.isArray(b.selections) ? b.selections : {};
  return {
    selections: selections as TechnicalOfficeRequestInput['selections'],
    requesterName: String(b.requesterName ?? ''),
    requesterEmail: String(b.requesterEmail ?? ''),
    company: String(b.company ?? ''),
    notes: b.notes == null ? undefined : String(b.notes),
    quantity: b.quantity == null ? undefined : Number(b.quantity),
    totalLengthMeters: b.totalLengthMeters == null || b.totalLengthMeters === '' ? undefined : Number(b.totalLengthMeters),
    drums: b.drums == null || b.drums === '' ? undefined : Number(b.drums),
    cuttingLengthMeters: b.cuttingLengthMeters == null || b.cuttingLengthMeters === '' ? undefined : Number(b.cuttingLengthMeters),
    requestAnyway: b.requestAnyway === true,
  };
}

export function createTechnicalOfficeRequestRouter(
  deps: TechnicalOfficeRequestRouterDeps = { resolveActor: resolveRequestActor, service: prismaCustomCableRequestDeps }
): Router {
  const router = Router();
  router.post('/:id/technical-office-requests', async (req, res) => {
    try {
      const actor = await deps.resolveActor(req.headers.authorization);
      if (!actor.id && !actor.email && !actor.name) {
        return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
      }
      const result = await sendToTechnicalOffice(actor, String(req.params.id), readInput(req.body), deps.service);
      res.status(201).json({ request: result });
    } catch (err) {
      sendError(res, err);
    }
  });
  return router;
}

export const technicalOfficeRequestRouter = createTechnicalOfficeRequestRouter();
