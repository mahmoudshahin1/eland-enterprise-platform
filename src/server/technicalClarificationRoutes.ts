import { assertThreadOpenToActor, withCustomerVisibility } from './requestCommentRepository';
import { Router } from 'express';
import { resolveRequestActor } from './auth';
import { getPrisma } from './db';
import { DomainError } from '../platform/errors/domainError';

export const technicalClarificationRouter = Router();

function sendErr(res: any, err: unknown) {
  if (err instanceof DomainError) {
    return res.status(err.code === 'UNAUTHORIZED' ? 403 : 400).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: err instanceof Error ? err.message : 'Clarification request failed' });
}

technicalClarificationRouter.post('/threads', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email) {
    return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  }
  try {
    const prisma = getPrisma();
    if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

    const { inquiryId, inquiryLineId, quotationId, topic, message, customerId } = req.body || {};
    if (!topic || !topic.trim()) {
      return res.status(400).json({ error: 'Topic is required', code: 'VALIDATION_FAILED' });
    }

    const resolvedCustomerId = customerId || actor.customerId || 'CUST-ELAND-01';

    const thread = await prisma.technicalClarificationThread.create({
      data: {
        inquiryId,
        inquiryLineId,
        quotationId,
        customerId: resolvedCustomerId,
        topic: topic.trim(),
        status: 'OPEN',
        createdByUserId: actor.id || 'system-user',
        messages: message
          ? {
              create: [
                {
                  authorUserId: actor.id || 'system-user',
                  authorRole: actor.userType === 'customer' ? 'CUSTOMER' : 'TECHNICAL_OFFICE',
                  content: message.trim(),
                },
              ],
            }
          : undefined,
      },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        createdByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    res.status(201).json({ thread });
  } catch (err) {
    sendErr(res, err);
  }
});

technicalClarificationRouter.get('/threads', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    const prisma = getPrisma();
    if (!prisma) return res.json({ threads: [] });

    const { inquiryId, quotationId, status } = req.query;
    const where: any = {};
    if (inquiryId && typeof inquiryId === 'string') where.inquiryId = inquiryId;
    if (quotationId && typeof quotationId === 'string') where.quotationId = quotationId;
    if (status && typeof status === 'string') where.status = status;
    if (actor.userType === 'customer' && actor.customerId) where.customerId = actor.customerId;
    // Internal ticket comments live in INTERNAL threads and are never listed here.
    Object.assign(where, withCustomerVisibility(where));

    const threads = await prisma.technicalClarificationThread.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { authorUser: { select: { id: true, fullName: true, email: true } } },
        },
        createdByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    res.json({ threads });
  } catch (err) {
    sendErr(res, err);
  }
});

technicalClarificationRouter.post('/threads/:id/messages', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email) {
    return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  }
  try {
    const prisma = getPrisma();
    if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

    const { id } = req.params;
    const { content, attachments } = req.body || {};
    if (!content || !content.trim()) {
      return res.status(400).json({ error: 'Message content is required', code: 'VALIDATION_FAILED' });
    }

    const thread = await prisma.technicalClarificationThread.findUnique({ where: { id } });
    if (!thread) return res.status(404).json({ error: 'Clarification thread not found' });
    assertThreadOpenToActor(thread, actor);

    const msg = await prisma.technicalClarificationMessage.create({
      data: {
        threadId: id,
        authorUserId: actor.id || 'system-user',
        authorRole: actor.userType === 'customer' ? 'CUSTOMER' : 'TECHNICAL_OFFICE',
        content: content.trim(),
        attachments: attachments || undefined,
      },
      include: { authorUser: { select: { id: true, fullName: true, email: true } } },
    });

    // Touch thread updatedAt
    await prisma.technicalClarificationThread.update({
      where: { id },
      data: { updatedAt: new Date() },
    });

    res.status(201).json({ message: msg });
  } catch (err) {
    sendErr(res, err);
  }
});

technicalClarificationRouter.patch('/threads/:id/resolve', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    const prisma = getPrisma();
    if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

    const { id } = req.params;
    const { status = 'RESOLVED' } = req.body || {};

    const thread = await prisma.technicalClarificationThread.update({
      where: { id },
      data: { status, updatedAt: new Date() },
      include: { messages: true },
    });

    res.json({ thread });
  } catch (err) {
    sendErr(res, err);
  }
});
