import { attachMissingLineTds } from './lineTdsAttachment';
import { Router, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { sendHttpError } from './httpErrorMapper';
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
import { customCableDetailFor, nearestCableFor } from './bomAccess';
import { getCustomCableDetail } from './customCableDetailRepository';
import { getNearestCable } from './nearestCableRepository';
import { countByStatusPill } from '../domain/customCableStatusGroups';
import { getTechnicalOfficeKpi } from './technicalOfficeKpiRepository';
import { addRequestComment, listRequestComments } from './requestCommentRepository';
import { prismaStaffCustomerMessageDeps } from './customerCableRequestRepository';
import { listStaffCustomerMessages, postStaffCustomerReply } from './customerMessagesStaffService';
import {
  getMatchesForRequest,
  linkMatchToRequest,
  listUploadedDesignBoms,
  rejectMatchForRequest,
  suggestMatchesForRequest,
} from './inquiryCableMatchRepository';
import { uploadSingleTicketWorkbook } from './ticketCableUploadService';
import { chaseRequest, escalateRequest, resolveEscalation } from './escalationRepository';
import { cableLibraryRouter } from './cableLibrary/cableLibraryRoutes';

export const customCableRouter = Router();

/** The cable library (read files, Rematch, history, VIP build page); registered before the `/:id` routes. */
customCableRouter.use('/library', cableLibraryRouter);

/**
 * Workflow actions served by `POST /:id/:action`. The route only forwards them: every role, state, holder and reason
 * rule lives in the state machine (src/domain/customCableWorkflow.ts) and the repository (fail closed).
 * `customer_approve` and `customer_cancel` have their own routes above. `take` stays routed so a caller gets the
 * workflow's plain refusal (self-claiming is disabled; a Tech Lead or supervisor assigns), not "Unknown action".
 * B2: the Sales drawer's Return to Costing / Return to Technical Office post `sales_return_to_costing` and
 * `sales_return_to_to`; before, this list left them out and the route answered 404 "Unknown action". B2 review: the
 * repository limits both to the inquiry's Sales holder, a Sales manager / administrator, or (inquiry unheld) a rep whose
 * Sales team owns the customer (src/server/customCableSalesReturnAccess.ts); others get 403.
 */
export const STAFF_TRANSITION_ROUTE_ACTIONS: readonly CustomCableAction[] = [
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
  'cancel',
  'sales_return_to_costing',
  'sales_return_to_to',
];

export function isStaffTransitionRouteAction(value: string): value is CustomCableAction {
  return (STAFF_TRANSITION_ROUTE_ACTIONS as readonly string[]).includes(value);
}

async function requireActor(authorization: string | undefined, res: Response, opts: { internalOnly: boolean }): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (opts.internalOnly && actor.userType === 'customer') {
    res.status(403).json({ error: 'Customer users cannot use internal custom cable queues.', code: 'FORBIDDEN' });
    return null;
  }
  return actor;
}

function sendError(res: Response, err: unknown) {
  return sendHttpError(res, err, {
    fallbackMessage: 'Custom cable request failed.',
    authenticated: true,
  });
}

/** Internal queue (Technical Office / Costing / Sales see only their own stage). */
customCableRouter.get('/', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const stage = typeof req.query.stage === 'string' ? req.query.stage : 'all';
    // VIP Custom Cables: an engineer gets their own list (assigned or delegated requests); the repository
    // scopes the Technical Office stage by the org structure, so managers and supervisors see their teams.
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
    res.json({ detail: customCableDetailFor(actor, await getCustomCableDetail(req.params.id, actor)) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Read-only comparison with the closest released cable (Technical Office approval & release). */
customCableRouter.get('/:id/nearest', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json(nearestCableFor(actor, await getNearestCable(req.params.id, actor)));
  } catch (err) {
    sendError(res, err);
  }
});

/** Read-only paged Uploaded Cables / DesignBom pool (BOM:VIEW, never requires masterData). Must stay above /:id. */
customCableRouter.get('/design-boms', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json(
      await listUploadedDesignBoms(actor, {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      })
    );
  } catch (err) {
    sendError(res, err);
  }
});

/** Option 1 (T14): read persisted candidate/linked cable matches for one Technical Office request. */
customCableRouter.get('/:id/matches', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ matches: await getMatchesForRequest(req.params.id, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Option 1 (T14): compute and persist top-N scored DesignBom candidates with matchedFields breakdown. */
customCableRouter.post('/:id/matches/suggest', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const limit = typeof req.body?.limit === 'number' ? req.body.limit : undefined;
    res.json(await suggestMatchesForRequest(req.params.id, actor, { limit }));
  } catch (err) {
    sendError(res, err);
  }
});

/** Option 1 (T14): link a suggested DesignBom match to the inquiry line. */
customCableRouter.post('/:id/matches/:matchId/link', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ match: await linkMatchToRequest(req.params.id, req.params.matchId, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

customCableRouter.post('/:id/matches/:matchId/reject', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json({ match: await rejectMatchForRequest(req.params.id, req.params.matchId, actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Option 3 (T18): single-ticket workbook upload reusing Import Center stages, skipping maker-checker per D-B. Must stay above /:id/:action. */
const handleTicketUpload = async (req: import('express').Request, res: import('express').Response) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const fileName =
      typeof req.query.name === 'string' && req.query.name.trim()
        ? req.query.name.trim()
        : typeof req.headers['x-file-name'] === 'string' && req.headers['x-file-name'].trim()
          ? req.headers['x-file-name'].trim()
          : 'ticket-upload.xlsx';
    res.status(201).json(await uploadSingleTicketWorkbook(req.params.id, req, fileName, actor));
  } catch (err) {
    sendError(res, err);
  }
};
customCableRouter.post('/:id/ticket-upload', handleTicketUpload);
customCableRouter.put('/:id/ticket-upload', handleTicketUpload);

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

/**
 * Item 12: the work-item fields added for staff (who sent the request, the inquiry version) are left out of
 * the answer a customer gets from the two customer actions below; the rest of that answer is unchanged.
 */
export function withoutStaffWorkFields<T extends object>(view: T, actor: { userType?: string }): T {
  if (actor.userType !== 'customer') return view;
  const { sentByName: _sentBy, inquiryVersion: _version, ...rest } = view as T & { sentByName?: unknown; inquiryVersion?: unknown };
  return rest as T;
}

/** Customer-facing quotation approval — the only action customers may perform directly. */
customCableRouter.post('/:id/customer_approve', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: false });
  if (!actor) return;
  try {
    res.json({ request: withoutStaffWorkFields(await transitionCustomCableRequest(req.params.id, 'customer_approve', {}, actor), actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** Customer withdraws one cable while it is still with the Technical Office. */
customCableRouter.post('/:id/customer_cancel', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: false });
  if (!actor) return;
  if (actor.userType !== 'customer') return res.status(403).json({ error: 'Only the customer can cancel their own cable request.', code: 'FORBIDDEN' });
  try {
    res.json({ request: withoutStaffWorkFields(await transitionCustomCableRequest(req.params.id, 'customer_cancel', {}, actor), actor) });
  } catch (err) {
    sendError(res, err);
  }
});

/** S1 Manual Chase reminder (non-mutating event). */
customCableRouter.post('/:id/chase', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    res.json(await chaseRequest(actor, req.params.id, typeof req.body?.note === 'string' ? req.body.note : undefined));
  } catch (err) {
    sendError(res, err);
  }
});

/** S1 Open Escalation cycle (201 Created, 409 CONFLICT if cycle already open, 422 if sole-admin). */
customCableRouter.post('/:id/escalate', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const escalatedToUserId = typeof req.body?.escalatedToUserId === 'string' ? req.body.escalatedToUserId : undefined;
    const request = await escalateRequest(actor, req.params.id, { reason, escalatedToUserId });
    res.status(201).json({ request });
  } catch (err) {
    sendError(res, err);
  }
});

/** S5 Resolve open Escalation cycle (403 if self-resolution, 409 if already resolved). */
customCableRouter.post('/:id/resolve-escalation', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  try {
    const outcome = req.body?.outcome;
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const recoveryOverride = req.body?.recoveryOverride === true;
    const request = await resolveEscalation(actor, req.params.id, { outcome, note, recoveryOverride });
    res.json({ request });
  } catch (err) {
    sendError(res, err);
  }
});

customCableRouter.post('/:id/:action', async (req, res) => {
  const actor = await requireActor(req.headers.authorization, res, { internalOnly: true });
  if (!actor) return;
  const action = req.params.action;
  if (!isStaffTransitionRouteAction(action)) return res.status(404).json({ error: `Unknown action ${req.params.action}.`, code: 'NOT_FOUND' });
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const assigneeUserId = typeof req.body?.assigneeUserId === 'string' ? req.body.assigneeUserId : undefined;
    res.json({ request: await transitionCustomCableRequest(req.params.id, action, { reason, assigneeUserId }, actor) });
  } catch (err) {
    sendError(res, err);
  }
});
