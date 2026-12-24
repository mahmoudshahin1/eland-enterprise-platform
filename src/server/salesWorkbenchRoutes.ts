import { Router, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import {
  decideCancelRequest,
  getSalesRequestDetail,
  listSalesUsers,
  listSalesWorkbench,
  performSalesAction,
  runQuotationStep,
} from './salesWorkbenchService';
import type { SalesAction } from '../domain/salesWorkbench';
import { resolveLegacyInquiryParam } from './legacyInquiryNumber';
import { respondIfCustomerInactiveForQuoting } from './customerCompanyStatus';

export const salesWorkbenchRouter = Router();
// Item 6: an old INQ number of a renumbered Sales quotation still opens it.
salesWorkbenchRouter.param('id', resolveLegacyInquiryParam);

const ACTIONS: Record<string, SalesAction> = {
  assign: 'assign',
  take: 'take',
  release: 'release',
  'mark-won': 'mark_won',
  'mark-lost': 'mark_lost',
  'return-to-costing': 'return_to_costing',
  'return-to-technical-office': 'return_to_technical_office',
};

async function requireInternalActor(authorization: string | undefined, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (actor.userType === 'customer') {
    res.status(403).json({ error: 'Customer users cannot use the Sales workbench.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

function sendError(res: Response, err: unknown) {
  const e = err as { code?: string; message?: string; details?: unknown };
  if (respondIfCustomerInactiveForQuoting(err, res)) return;
  if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
  switch (e.code) {
    case 'NOT_FOUND':
      return res.status(404).json({ error: e.message, code: e.code });
    case 'INVALID_STATE':
    case 'CONFLICT':
      return res.status(409).json({ error: e.message, code: e.code, details: e.details });
    case 'VALIDATION_FAILED':
    case 'BUSINESS_RULE_REQUIRED':
      return res.status(422).json({ error: e.message, code: e.code, details: e.details });
    case 'UNAUTHORIZED':
    case 'FORBIDDEN':
      return res.status(403).json({ error: e.message, code: e.code });
    case 'DB_UNAVAILABLE':
      return res.status(503).json({ error: e.message, code: e.code });
    default:
      return res.status(500).json({ error: e.message || 'Sales workbench request failed.', code: e.code || 'INTERNAL' });
  }
}

salesWorkbenchRouter.get('/', async (req, res) => {
  const actor = await requireInternalActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json(await listSalesWorkbench(actor));
  } catch (err) {
    sendError(res, err);
  }
});

salesWorkbenchRouter.get('/sales-users', async (req, res) => {
  const actor = await requireInternalActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json({ users: await listSalesUsers(actor) });
  } catch (err) {
    sendError(res, err);
  }
});

salesWorkbenchRouter.get('/:id', async (req, res) => {
  const actor = await requireInternalActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json({ detail: await getSalesRequestDetail(req.params.id, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

salesWorkbenchRouter.post('/:id/quotation/:step', async (req, res) => {
  const actor = await requireInternalActor(req.headers.authorization, res);
  if (!actor) return;
  const step = req.params.step === 'generate' ? 'generate' : req.params.step === 'send' ? 'send' : null;
  if (!step) return res.status(404).json({ error: 'Unknown quotation step.', code: 'NOT_FOUND' });
  try {
    res.json({ detail: await runQuotationStep(req.params.id, step, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Answer a customer's cancel request: confirm (cancels the inquiry and its sales order) or decline (reply required). */
salesWorkbenchRouter.post('/:id/cancel-request/:decision', async (req, res) => {
  const decision = req.params.decision === 'confirm' ? 'confirm' : req.params.decision === 'decline' ? 'decline' : null;
  if (!decision) return res.status(404).json({ error: 'Unknown cancel request decision.', code: 'NOT_FOUND' });
  const actor = await requireInternalActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const body = (req.body || {}) as { reason?: unknown };
    res.json({ detail: await decideCancelRequest(req.params.id, decision, { reason: body.reason }, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

salesWorkbenchRouter.post('/:id/:action', async (req, res) => {
  const action = ACTIONS[req.params.action];
  if (!action) return res.status(404).json({ error: 'Unknown Sales action.', code: 'NOT_FOUND' });
  const actor = await requireInternalActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const body = (req.body || {}) as { userId?: unknown; reason?: unknown };
    res.json({
      detail: await performSalesAction(
        req.params.id,
        action,
        {
          assigneeUserId: typeof body.userId === 'string' ? body.userId : undefined,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
        },
        actor
      ),
    });
  } catch (err) {
    sendError(res, err);
  }
});
