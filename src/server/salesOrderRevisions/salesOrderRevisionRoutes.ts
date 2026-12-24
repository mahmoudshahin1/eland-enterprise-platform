/**
 * Sales Order revision routes (R13-10B), mounted under /api/sales-orders. Thin: each route reads the request and calls one service.
 * The only write is the approval of an amendment; there is no route that creates, changes or deletes a revision or an amendment.
 *
 *   GET  /by-inquiry/:inquiryId                the live Sales Order of the inquiry's family (so a revised version's page can show it), or null
 *   GET  /:id/revisions                        Rev.0 ... Rev.N, the amendments, and whether the viewer may approve the pending one
 *   GET  /:id/revisions/compare?from=&to=      the difference of two revisions, or of a revision and the prepared version (to=pending)
 *   POST /amendments/:amendmentId/approve      "Approve Sales Order Amendment": { reason } (the quotation's Sales owner only)
 */
import { Router, type Request, type Response } from 'express';
import { resolveRequestActor } from '../auth';
import { DomainError } from '../../platform/errors/domainError';
import { approveSalesOrderAmendment } from './salesOrderAmendmentService';
import { compareSalesOrderRevisions, loadSalesOrderRevisionsView, salesOrderOfInquiryFamily } from './salesOrderRevisionService';

export const salesOrderRevisionRouter = Router();

function fail(res: Response, err: unknown) {
  if (err instanceof DomainError) {
    const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'UNAUTHORIZED' ? 403 : err.code === 'CONFLICT' ? 409 : err.code === 'VALIDATION_FAILED' ? 422 : 422;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  const e = err as { code?: string; message?: string };
  if (e?.code === 'FORBIDDEN') return res.status(403).json({ error: e.message, code: 'FORBIDDEN' });
  console.error('[sales-order-revisions]', err);
  return res.status(500).json({ error: 'The Sales Order revision request failed.' });
}

async function signedIn(req: Request, res: Response) {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

salesOrderRevisionRouter.get('/by-inquiry/:inquiryId', async (req, res) => {
  try {
    const actor = await signedIn(req, res);
    if (!actor) return;
    res.json({ salesOrder: await salesOrderOfInquiryFamily(req.params.inquiryId, actor) });
  } catch (err) {
    fail(res, err);
  }
});

salesOrderRevisionRouter.get('/:id/revisions', async (req, res) => {
  try {
    const actor = await signedIn(req, res);
    if (!actor) return;
    res.json(await loadSalesOrderRevisionsView(req.params.id, actor));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderRevisionRouter.get('/:id/revisions/compare', async (req, res) => {
  try {
    const actor = await signedIn(req, res);
    if (!actor) return;
    const to = String(req.query.to ?? '');
    res.json(await compareSalesOrderRevisions(req.params.id, Number(req.query.from), to === 'pending' ? 'pending' : Number(to), actor));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderRevisionRouter.post('/amendments/:amendmentId/approve', async (req, res) => {
  try {
    const actor = await signedIn(req, res);
    if (!actor) return;
    res.json(await approveSalesOrderAmendment(req.params.amendmentId, (req.body || {}) as { reason?: unknown }, actor));
  } catch (err) {
    fail(res, err);
  }
});
