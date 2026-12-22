import { Router } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { getPrisma } from './db';
import { customerCompanyGateDenial } from './customerScope';
import { resolveCustomerPortalPermissions } from './customerPortalPermissions';
import {
  customerOwnsInquiry,
  customerPortalPermissionDenial,
  invalidStatus,
  isCustomerActor,
  isDenial,
  messageAuthorRole,
  parseThreadStatus,
  resolveDenial,
  resolveNewThreadBinding,
  signInDenial,
  staffPermissionDenial,
  threadAccessDenial,
  threadListWhere,
  type ClarificationDenial,
  type ClarificationNeed,
} from './technicalClarificationAccess';
import {
  clarificationNeedsSalesScope,
  salesScopeDenialForInquiry,
  salesScopeThreadWhere,
  type ClarificationSalesScope,
} from './technicalClarificationSalesScope';

/**
 * Customer clarification threads. Q1: every route needs a signed-in user; customers pass the P4 company gate and
 * need the customer portal inquiry permissions and reach only their own company's CUSTOMER threads; staff need the inquiry permissions; the company of a new thread
 * comes from its inquiry (or, for a customer, its own company), never from a fixed fallback. See
 * technicalClarificationAccess.ts for the rules. R13-4: one access rule for both route sets (technicalClarificationSalesScope.ts).
 */
export interface TechnicalClarificationRouteDeps {
  resolveActor: (authorization: string | undefined) => Promise<RequestActor>;
  getPrisma: typeof getPrisma;
  /** The customer user's active portal permission codes (empty for staff). */
  customerPortalPermissions: (actor: RequestActor) => Promise<string[]>;
  /** The Sales scope of staff requests (the real rule by default; tests with a mocked database pass their own). */
  salesScope?: ClarificationSalesScope;
}

const defaultDeps: TechnicalClarificationRouteDeps = {
  resolveActor: resolveRequestActor,
  getPrisma,
  customerPortalPermissions: resolveCustomerPortalPermissions,
};

const realSalesScope: ClarificationSalesScope = {
  needsScope: clarificationNeedsSalesScope,
  denialForInquiry: salesScopeDenialForInquiry,
  threadWhere: salesScopeThreadWhere,
};

type Res = { status: (n: number) => { json: (b: unknown) => unknown } };
type Prisma = NonNullable<ReturnType<typeof getPrisma>>;

const sendDenial = (res: Res, denial: ClarificationDenial) => res.status(denial.status).json({ error: denial.error, code: denial.code });

/** Unexpected failures answer a plain message; the detail stays in the server log. */
function sendErr(res: Res, err: unknown) {
  console.error('[clarifications] request failed', err instanceof Error ? err.message : err);
  return res.status(500).json({ error: 'Clarification request failed.' });
}

/** Customers see author names only; staff e-mail addresses are not sent to customers. */
const authorSelect = (actor: RequestActor) =>
  isCustomerActor(actor) ? { id: true, fullName: true } : { id: true, fullName: true, email: true };

const inquiryOwnerSelect = { select: { customerId: true, customerMasterId: true } } as const;

export function createTechnicalClarificationRouter(deps: TechnicalClarificationRouteDeps = defaultDeps) {
  const salesScope = deps.salesScope ?? realSalesScope;
  const technicalClarificationRouter = Router();

  /**
   * Sign-in (401), the P4 customer company gate (403), the customer portal inquiry permission (403, customers only)
   * and the staff permission (403), in that order.
   */
  async function authorize(req: { headers: { authorization?: string } }, res: Res, need: ClarificationNeed): Promise<RequestActor | null> {
    const actor = await deps.resolveActor(req.headers.authorization);
    const signIn = signInDenial(actor);
    if (signIn) {
      sendDenial(res, signIn);
      return null;
    }
    const gate = await customerCompanyGateDenial(actor);
    if (gate) {
      res.status(403).json({ error: gate.message, code: gate.code });
      return null;
    }
    if (isCustomerActor(actor)) {
      const portal = customerPortalPermissionDenial(actor, need, await deps.customerPortalPermissions(actor));
      if (portal) {
        sendDenial(res, portal);
        return null;
      }
    }
    const permission = staffPermissionDenial(actor, need);
    if (permission) {
      sendDenial(res, permission);
      return null;
    }
    return actor;
  }

  /** The thread with what the ownership check needs, or the denial (404 outside the actor's reach). */
  async function loadAccessibleThread(prisma: Prisma, id: string, actor: RequestActor) {
    const thread = await prisma.technicalClarificationThread.findUnique({
      where: { id },
      include: { inquiry: inquiryOwnerSelect },
    });
    const denial = threadAccessDenial(actor, thread);
    if (denial || !thread) return { denial: denial ?? null, thread: null };
    return { denial: null, thread };
  }

  technicalClarificationRouter.post('/threads', async (req, res) => {
    try {
      const actor = await authorize(req, res, 'write');
      if (!actor) return;
      const prisma = deps.getPrisma();
      if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

      const body = (req.body || {}) as Record<string, unknown>;
      const { topic, message } = body;
      if (typeof topic !== 'string' || !topic.trim()) {
        return res.status(400).json({ error: 'Topic is required', code: 'VALIDATION_FAILED' });
      }
      if (message !== undefined && message !== null && typeof message !== 'string') {
        return res.status(400).json({ error: 'The message must be text.', code: 'VALIDATION_FAILED' });
      }

      const binding = await resolveNewThreadBinding(actor, body, {
        findInquiry: (id) =>
          prisma.commercialInquiry.findUnique({ where: { id }, select: { id: true, customerId: true, customerMasterId: true } }),
        findInquiryLine: (id) => prisma.commercialInquiryLine.findUnique({ where: { id }, select: { id: true, inquiryId: true } }),
        findQuotation: (id) => prisma.commercialQuotation.findUnique({ where: { id }, select: { id: true, inquiryId: true } }),
        existingCustomerIds: async (ids) =>
          ids.length ? (await prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((row) => row.id) : [],
      });
      if (isDenial(binding)) return sendDenial(res, binding);
      if (salesScope.needsScope(actor, 'write')) {
        const scope = await salesScope.denialForInquiry(actor, binding.inquiryId, null);
        if (scope) return sendDenial(res, scope);
      }

      const text = typeof message === 'string' ? message.trim() : '';
      const thread = await prisma.technicalClarificationThread.create({
        data: {
          ...binding,
          topic: topic.trim(),
          status: 'OPEN',
          createdByUserId: actor.id!,
          messages: text
            ? {
                create: [
                  {
                    authorUserId: actor.id!,
                    authorRole: messageAuthorRole(actor),
                    content: text,
                  },
                ],
              }
            : undefined,
        },
        include: {
          messages: { orderBy: { createdAt: 'asc' } },
          createdByUser: { select: authorSelect(actor) },
        },
      });

      res.status(201).json({ thread });
    } catch (err) {
      sendErr(res, err);
    }
  });

  technicalClarificationRouter.get('/threads', async (req, res) => {
    try {
      const actor = await authorize(req, res, 'read');
      if (!actor) return;
      const baseWhere = threadListWhere(actor, req.query as Record<string, unknown>);
      if (isDenial(baseWhere)) return sendDenial(res, baseWhere);
      let where: Record<string, unknown> = baseWhere;
      if (salesScope.needsScope(actor, 'read')) {
        // The Sales scope (technicalClarificationSalesScope.ts).
        const named = typeof req.query.inquiryId === 'string' && req.query.inquiryId ? req.query.inquiryId : null;
        if (named) {
          const scope = await salesScope.denialForInquiry(actor, named, null);
          if (scope) return sendDenial(res, scope);
        }
        const scoped = await salesScope.threadWhere(actor);
        if (scoped) where = { AND: [baseWhere, scoped] };
      }
      const prisma = deps.getPrisma();
      if (!prisma) return res.json({ threads: [] });

      const rows = await prisma.technicalClarificationThread.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        include: {
          inquiry: inquiryOwnerSelect,
          messages: {
            orderBy: { createdAt: 'asc' },
            include: { authorUser: { select: authorSelect(actor) } },
          },
          createdByUser: { select: authorSelect(actor) },
        },
      });
      // A customer also has to own the thread's inquiry (an older row could name another company's inquiry).
      const threads = rows
        .filter((row) => !isCustomerActor(actor) || !row.inquiry || customerOwnsInquiry(actor, row.inquiry))
        .map(({ inquiry: _inquiry, ...row }) => row);

      res.json({ threads });
    } catch (err) {
      sendErr(res, err);
    }
  });

  technicalClarificationRouter.post('/threads/:id/messages', async (req, res) => {
    try {
      const actor = await authorize(req, res, 'write');
      if (!actor) return;
      const prisma = deps.getPrisma();
      if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

      const { content, attachments } = (req.body || {}) as { content?: unknown; attachments?: unknown };
      if (typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ error: 'Message content is required', code: 'VALIDATION_FAILED' });
      }

      const loaded = await loadAccessibleThread(prisma, req.params.id, actor);
      if (!loaded.thread) return sendDenial(res, loaded.denial!);
      if (salesScope.needsScope(actor, 'write')) {
        const scope = await salesScope.denialForInquiry(actor, loaded.thread.inquiryId, loaded.thread.createdByUserId);
        if (scope) return sendDenial(res, scope);
      }
      const threadId = loaded.thread.id;

      const msg = await prisma.technicalClarificationMessage.create({
        data: {
          threadId,
          authorUserId: actor.id!,
          authorRole: messageAuthorRole(actor),
          content: content.trim(),
          attachments: (attachments as never) || undefined,
        },
        include: { authorUser: { select: authorSelect(actor) } },
      });

      // Touch thread updatedAt
      await prisma.technicalClarificationThread.update({
        where: { id: threadId },
        data: { updatedAt: new Date() },
      });

      res.status(201).json({ message: msg });
    } catch (err) {
      sendErr(res, err);
    }
  });

  technicalClarificationRouter.patch('/threads/:id/resolve', async (req, res) => {
    try {
      const actor = await authorize(req, res, 'write');
      if (!actor) return;
      const customerDenied = resolveDenial(actor);
      if (customerDenied) return sendDenial(res, customerDenied);
      const rawStatus = ((req.body || {}) as { status?: unknown }).status;
      const status = rawStatus === undefined ? 'RESOLVED' : parseThreadStatus(rawStatus);
      if (!status) return sendDenial(res, invalidStatus());
      const prisma = deps.getPrisma();
      if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

      const loaded = await loadAccessibleThread(prisma, req.params.id, actor);
      if (!loaded.thread) return sendDenial(res, loaded.denial!);
      if (salesScope.needsScope(actor, 'write')) {
        const scope = await salesScope.denialForInquiry(actor, loaded.thread.inquiryId, loaded.thread.createdByUserId);
        if (scope) return sendDenial(res, scope);
      }

      const thread = await prisma.technicalClarificationThread.update({
        where: { id: loaded.thread.id },
        data: { status, updatedAt: new Date() },
        include: { messages: true },
      });

      res.json({ thread });
    } catch (err) {
      sendErr(res, err);
    }
  });

  return technicalClarificationRouter;
}

export const technicalClarificationRouter = createTechnicalClarificationRouter();
