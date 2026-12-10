import { attachMissingLineTds } from './lineTdsAttachment';
import { Router, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import {
  createCustomCableMaster,
  getCustomCableRequest,
  getQuotationRevisionDiff,
  listCustomCableRequests,
  listCustomerCableLineStatuses,
  reviseQuotationWithReadyCustomCables,
  transitionCustomCableRequest,
} from './customCableRequestRepository';
import type { CustomCableAction } from '../domain/customCableWorkflow';
import { getCustomCableDetail } from './customCableDetailRepository';
import { getNearestCable } from './nearestCableRepository';
import { countByStatusPill } from '../domain/customCableStatusGroups';
import { getTechnicalOfficeKpi } from './technicalOfficeKpiRepository';
import { addRequestComment, listRequestComments } from './requestCommentRepository';
import { prismaStaffCustomerMessageDeps } from './customerCableRequestRepository';
import { listStaffCustomerMessages, postStaffCustomerReply } from './customerMessagesStaffService';

export const customCableRouter = Router();

const ACTIONS: readonly CustomCableAction[] = [
  'take',
  'assign',
  'release',
  'mark_cable_created',
  'approve',
  'return_to_engineer',
  'reject',
  'complete_costing',
  'approve_costing',
  'return_costing',
  'return_to_to',
  'notify_customer',
  'customer_approve',
];

async function requireActor(authorization: string | undefined, res: Response, opts: { internalOnly: boolean }): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (opts.internalOnly && actor.userType === 'customer') {
    res.status(403).json({ error: 'Customer users cannot use internal custom cable queues.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

function sendError(res: Response, err: unknown) {
  const e = err as { code?: string; message?: string; details?: unknown };
  if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
  switch (e.code) {
    case 'NOT_FOUND':
      return res.status(404).json({ error: e.message, code: e.code });
    case 'INVALID_STATE':
    case 'CONFLICT':
      return res.status(409).json({ error: e.message, code: e.code, details: e.details });
    case 'VALIDATION_FAILED':
      return res.status(422).json({ error: e.message, code: e.code, details: e.details });
    case 'UNAUTHORIZED':
      return res.status(403).json({ error: e.message, code: e.code });
    case 'DB_UNAVAILABLE':
      return res.status(503).json({ error: e.message, code: e.code });
    default:
      return res.status(500).json({ error: e.message || 'Custom cable request failed.', code: e.code || 'INTERNAL' });
  }
}

/** Internal queue (Technical Office / Costing / Sales see only their own stage). */
customCableRouter.get('/', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const stage = typeof req.query.stage === 'string' ? req.query.stage : 'all';
    const requests = await listCustomCableRequests(actor, {
      stage: ['technical_office', 'costing', 'sales', 'all'].includes(stage) ? (stage as 'technical_office' | 'costing' | 'sales' | 'all') : 'all',
      inquiryId: typeof req.query.inquiryId === 'string' ? req.query.inquiryId : undefined,
      coworkerUserId: typeof req.query.coworkerUserId === 'string' && req.query.coworkerUserId ? req.query.coworkerUserId : undefined,
    });
    // Pill counts cover the actor's visible set (after the co-worker filter); pills and search filter client-side.
    res.json({ requests, statusCounts: countByStatusPill(requests.map((r) => r.state)) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Customer-safe status of the custom lines on one inquiry (chips + drum-button gating). */
customCableRouter.get('/inquiry/:inquiryId/status', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: false });
  if (!actor) return;
  try {
    res.json({ lines: await listCustomerCableLineStatuses(req.params.inquiryId, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** "Changes vs previous version" (V1 → V2) for an inquiry's current quotation. */
customCableRouter.get('/inquiry/:inquiryId/revision-diff', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: false });
  if (!actor) return;
  try {
    res.json({ revision: await getQuotationRevisionDiff(req.params.inquiryId, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

async function attachMissingCustomLineTds(inquiryId: string, actor: RequestActor): Promise<string[]> {
  // rc7: every mapped line (catalog and custom) gets its Cable Master TDS as technical offer.
  return attachMissingLineTds(inquiryId, actor);
}

/** rc6: attach the released cable TDS as technical offer on custom lines that have none (internal users). */
customCableRouter.post('/inquiry/:inquiryId/attach-tds', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ attachedTds: await attachMissingCustomLineTds(req.params.inquiryId, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Sales: next quotation version including every costed custom cable. */
customCableRouter.post('/inquiry/:inquiryId/revise-quotation', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const revision = await reviseQuotationWithReadyCustomCables(req.params.inquiryId, actor);
    // rc6: a revised custom line gets its released cable's TDS as technical offer (when none was uploaded),
    // so Sales can approve & issue V2 in one step. Never replaces a manual upload; failures do not undo the revision.
    const attachedTds = await attachMissingCustomLineTds(req.params.inquiryId, actor).catch((err) => {
      console.warn('[custom-cable] automatic TDS attachment skipped', err);
      return [] as string[];
    });
    res.json({ revision: { ...revision, attachedTds } });
  } catch (err) {
    sendError(res, err);
  }
});

/** Ticket time KPI (supervisors and managers), scoped by visibility. */
customCableRouter.get('/kpi', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json(
      await getTechnicalOfficeKpi(actor, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        hours: typeof req.query.hours === 'string' ? req.query.hours : undefined,
      })
    );
  } catch (err) {
    sendError(res, err);
  }
});

/** Internal ticket comments (staff only, never shown to the customer). */
customCableRouter.get('/:id/comments', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ comments: await listRequestComments(req.params.id, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

customCableRouter.post('/:id/comments', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.status(201).json({ comment: await addRequestComment(req.params.id, req.body?.content, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Customer messages on a request: read and answered by the leader of a department (404 outside their scope). */
customCableRouter.get('/:id/customer-messages', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ messages: await listStaffCustomerMessages(actor, req.params.id, prismaStaffCustomerMessageDeps) });
  } catch (err) {
    sendError(res, err);
  }
});

customCableRouter.post('/:id/customer-messages', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.status(201).json({ message: await postStaffCustomerReply(actor, req.params.id, req.body?.body, prismaStaffCustomerMessageDeps) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Drawer read model: request, cable specs, BOM, comments, engineer history and elapsed times (404 outside scope). */
customCableRouter.get('/:id/detail', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ detail: await getCustomCableDetail(req.params.id, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Read-only comparison with the closest released cable (Technical Office approval & release). */
customCableRouter.get('/:id/nearest', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json(await getNearestCable(req.params.id, actor));
  } catch (err) {
    sendError(res, err);
  }
});

/** One request, visible only inside the actor's stage and scope (otherwise 404). */
customCableRouter.get('/:id', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ request: await getCustomCableRequest(req.params.id, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

customCableRouter.post('/:id/create-cable', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json(await createCustomCableMaster(req.params.id, req.body || {}, actor));
  } catch (err) {
    sendError(res, err);
  }
});

/** Customer-facing quotation approval — the only action customers may perform directly. */
customCableRouter.post('/:id/customer_approve', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: false });
  if (!actor) return;
  try {
    res.json({ request: await transitionCustomCableRequest(req.params.id, 'customer_approve', {}, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Customer withdraws one cable while it is still with the Technical Office. */
customCableRouter.post('/:id/customer_cancel', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: false });
  if (!actor) return;
  if (actor.userType !== 'customer') return res.status(403).json({ error: 'Only the customer can cancel their own cable request.', code: 'UNAUTHORIZED' });
  try {
    res.json({ request: await transitionCustomCableRequest(req.params.id, 'customer_cancel', {}, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

customCableRouter.post('/:id/:action', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  const action = req.params.action as CustomCableAction;
  if (!ACTIONS.includes(action)) return res.status(404).json({ error: `Unknown action ${req.params.action}.`, code: 'NOT_FOUND' });
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const assigneeUserId = typeof req.body?.assigneeUserId === 'string' ? req.body.assigneeUserId : undefined;
    res.json({ request: await transitionCustomCableRequest(req.params.id, action, { reason, assigneeUserId }, actor) });
  } catch (err) {
    sendError(res, err);
  }
});
