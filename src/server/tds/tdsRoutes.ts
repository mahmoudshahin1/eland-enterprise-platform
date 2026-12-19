import { Router, type Response } from 'express';
import { DomainError } from '../../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from '../auth';
import { PersistenceUnavailableError } from '../masterDataRepository';
import { loadTdsCableInputForActor, loadTdsSheetForActor, type TdsServiceDeps } from './tdsService';
import { prismaTdsServiceDeps } from './tdsServiceDeps';
import { renderTdsPdfFile, tdsPdfFileName, type TdsPdfResult } from './tdsPdfDocument';
import type { TdsSheet } from '../../domain/tds/tdsSheetModel';
import { isCustomerScopeForbidden } from '../customerScopeGuard';

/**
 * Technical Data Sheet endpoints (mounted under /api/cables).
 *   GET /:materialNumber/tds      engineering attributes of one cable (JSON)
 *   GET /:materialNumber/tds.pdf  the full-colour A4 sheet as a PDF download
 * Product data only. Access is decided by the TDS service (404 unknown cable, 403 not allowed).
 */

export interface TdsRouterDeps {
  resolveActor(authorization?: string): Promise<RequestActor>;
  service: TdsServiceDeps;
  renderPdf(sheet: TdsSheet): Promise<TdsPdfResult>;
}

const defaultDeps: TdsRouterDeps = {
  resolveActor: resolveRequestActor,
  service: prismaTdsServiceDeps,
  renderPdf: renderTdsPdfFile,
};

function sendTdsError(res: Response, err: unknown) {
  if (err instanceof PersistenceUnavailableError) {
    return res.status(503).json({ error: 'Cable Master is temporarily unavailable.', code: 'DATA_REQUIRED' });
  }
  if (err instanceof DomainError && err.code === 'NOT_FOUND') {
    return res.status(404).json({ error: err.message, code: err.code });
  }
  if (err instanceof DomainError && (err.code === 'UNAUTHORIZED' || isCustomerScopeForbidden(err))) {
    return res.status(403).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: 'The Technical Data Sheet could not be produced.', code: 'VALIDATION_FAILED' });
}

const signedIn = (actor: RequestActor) => Boolean(actor.id || actor.email || actor.name);

export function createTdsRouter(deps: TdsRouterDeps = defaultDeps): Router {
  const router = Router();

  router.get('/:materialNumber/tds', async (req, res) => {
    try {
      const actor = await deps.resolveActor(req.headers.authorization);
      if (!signedIn(actor)) {
        return res.status(401).json({ error: 'Sign in is required to view a Technical Data Sheet.', code: 'UNAUTHORIZED' });
      }
      res.json({ cable: await loadTdsCableInputForActor(actor, String(req.params.materialNumber || ''), deps.service) });
    } catch (err) {
      sendTdsError(res, err);
    }
  });

  router.get('/:materialNumber/tds.pdf', async (req, res) => {
    try {
      const actor = await deps.resolveActor(req.headers.authorization);
      if (!signedIn(actor)) {
        return res.status(401).json({ error: 'Sign in is required to download a Technical Data Sheet.', code: 'UNAUTHORIZED' });
      }
      const sheet = await loadTdsSheetForActor(actor, String(req.params.materialNumber || ''), deps.service);
      const { buffer } = await deps.renderPdf(sheet);
      res.status(200);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${tdsPdfFileName(sheet.materialNumber)}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(buffer);
    } catch (err) {
      sendTdsError(res, err);
    }
  });

  return router;
}

export const tdsRouter = createTdsRouter();
