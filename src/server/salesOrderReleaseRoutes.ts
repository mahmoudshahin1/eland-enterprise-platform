/**
 * Order release routes (rc5): PO review -> finance release -> production release, and the commercial audit trail.
 *   GET  /api/order-release                       queue (?stage=)
 *   GET  /api/order-release/audit                 audit trail (?q=&entity=&limit=)
 *   GET  /api/order-release/:salesOrderId         release record with live checks
 *   PUT  /api/order-release/:salesOrderId/po      save purchase order fields (Sales)
 *   POST /api/order-release/:salesOrderId/validate-po        (Sales)
 *   POST /api/order-release/:salesOrderId/finance-release    (Finance)
 *   POST /api/order-release/:salesOrderId/technical-release  (Plant production)
 *   POST /api/order-release/:salesOrderId/return             (owner of the current stage)
 */
import { Router } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor } from './auth';
import {
  financeRelease,
  getRelease,
  listCommercialAudit,
  listReleaseQueue,
  returnRelease,
  savePurchaseOrder,
  technicalRelease,
  validatePurchaseOrder,
} from './salesOrderReleaseService';

export const salesOrderReleaseRouter = Router();

type Res = { status: (n: number) => { json: (b: unknown) => unknown } };

function fail(res: Res, err: unknown) {
  if (err instanceof DomainError) {
    const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'UNAUTHORIZED' ? 403 : err.code === 'CONFLICT' ? 409 : 422;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  const e = err as { code?: string; message?: string };
  if (e?.code === 'VALIDATION_FAILED') return res.status(422).json({ error: e.message, code: e.code });
  if (e?.code === 'INVALID_STATE') return res.status(409).json({ error: e.message, code: e.code });
  console.error('[order-release]', err);
  return res.status(500).json({ error: 'Unexpected error' });
}

async function actorOf(req: { headers: { authorization?: string } }, res: Res) {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

salesOrderReleaseRouter.get('/', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await listReleaseQueue(actor, typeof req.query.stage === 'string' ? req.query.stage : undefined));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.get('/audit', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(
      await listCommercialAudit(actor, {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        entity: typeof req.query.entity === 'string' ? req.query.entity : undefined,
        actorId: typeof req.query.actorId === 'string' ? req.query.actorId : undefined,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      })
    );
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.get('/:salesOrderId', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await getRelease(actor, req.params.salesOrderId));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.put('/:salesOrderId/po', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await savePurchaseOrder(actor, req.params.salesOrderId, req.body || {}));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.post('/:salesOrderId/validate-po', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await validatePurchaseOrder(actor, req.params.salesOrderId, req.body || {}));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.post('/:salesOrderId/finance-release', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await financeRelease(actor, req.params.salesOrderId, req.body?.overrideReason));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.post('/:salesOrderId/technical-release', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await technicalRelease(actor, req.params.salesOrderId, req.body || {}));
  } catch (err) {
    fail(res, err);
  }
});

salesOrderReleaseRouter.post('/:salesOrderId/return', async (req, res) => {
  const actor = await actorOf(req, res);
  if (!actor) return;
  try {
    res.json(await returnRelease(actor, req.params.salesOrderId, String(req.body?.reason || '')));
  } catch (err) {
    fail(res, err);
  }
});
