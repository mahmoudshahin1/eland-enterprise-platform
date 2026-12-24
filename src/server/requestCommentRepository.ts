/**
 * Internal ticket comments on a Technical Office request. They reuse the clarification thread/message
 * tables with visibility INTERNAL so the customer-facing clarification endpoints never expose them.
 */

import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { resolveActorVisibility } from './orgStructureRepository';
import { assertRequestInScope } from './technicalOfficeVisibilityWhere';
import { isSystemAdministrator } from '../domain/orgStructure';
import { actorRoleCodes } from './orgStructureRepository';
import { customCableActorFrom } from '../domain/customCableWorkflow';
import { primaryStaffRole } from '../domain/staffRoleLabel';
import { assertEnglishOnlyText } from '../domain/englishOnlyValidation';
import { getTechnicalOfficeDelegationScope } from './orgHierarchyConcurrency';
import { getDelegationPolicyMode, resolveServerDelegationContextForRequest } from './delegationRepository';

export const INTERNAL_VISIBILITY = 'INTERNAL';
export const CUSTOMER_VISIBILITY = 'CUSTOMER';
export const MAX_COMMENT_LENGTH = 2000;

type CodedError = Error & { code: string };
const fail = (code: 'NOT_FOUND' | 'VALIDATION_FAILED' | 'UNAUTHORIZED' | 'FORBIDDEN', message: string): never => {
  throw Object.assign(new Error(message), { code }) as CodedError;
};

export interface RequestCommentView {
  id: string;
  authorName: string;
  authorRole: string;
  content: string;
  metadata?: unknown;
  createdAt: string;
}

/** The customer-facing clarification list must never include internal threads. */
export function withCustomerVisibility<T extends Record<string, unknown>>(where: T): T & { visibility: string } {
  return { ...where, visibility: CUSTOMER_VISIBILITY };
}

/** Customers cannot see or post into an INTERNAL thread (it does not exist for them). */
export function assertThreadOpenToActor(thread: { visibility: string }, actor: RequestActor): void {
  if (thread.visibility === INTERNAL_VISIBILITY && actor.userType === 'customer') fail('NOT_FOUND', 'Clarification thread not found');
}

export function validateCommentContent(raw: unknown): string {
  const content = assertEnglishOnlyText(String(raw ?? ''), 'Comment').trim();
  if (!content) fail('VALIDATION_FAILED', 'Write a comment before adding it.');
  if (content.length > MAX_COMMENT_LENGTH) fail('VALIDATION_FAILED', `A comment can have at most ${MAX_COMMENT_LENGTH} characters.`);
  return content;
}

function prisma() {
  const client = getPrisma();
  if (!client) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return client;
}

async function loadScopedRequest(requestId: string, actor: RequestActor) {
  if (actor.userType === 'customer') fail('UNAUTHORIZED', 'Customers cannot use internal comments.');
  const row = await prisma().technicalOfficeRequest.findFirst({
    where: { OR: [{ id: requestId }, { requestNumber: requestId }] },
    select: { id: true, requestNumber: true, customerId: true, teamId: true, assignedToUserId: true },
  });
  if (!row) return fail('NOT_FOUND', `Request ${requestId} not found.`);
  const caps = customCableActorFrom(actor);
  if (!(caps.canWorkTechnicalOffice || caps.canApproveCustomCable || caps.canWorkCosting || caps.canWorkSales || isSystemAdministrator(actorRoleCodes(actor)))) {
    fail('UNAUTHORIZED', 'Your role cannot use request comments.');
  }
  // Technical Office staff only inside their scope; Costing and Sales follow the request through their own queues.
  if (caps.canWorkTechnicalOffice && !caps.canWorkCosting && !caps.canWorkSales) {
    const [visibility, delegationScope] = await Promise.all([
      resolveActorVisibility(actor),
      getTechnicalOfficeDelegationScope(actor.id),
    ]);
    assertRequestInScope(visibility, row, delegationScope);
  }
  return row;
}

export async function listRequestComments(requestId: string, actor: RequestActor): Promise<RequestCommentView[]> {
  const row = await loadScopedRequest(requestId, actor);
  const thread = await prisma().technicalClarificationThread.findFirst({
    where: { technicalOfficeRequestId: row.id, visibility: INTERNAL_VISIBILITY },
    include: { messages: { orderBy: { createdAt: 'asc' }, include: { authorUser: { select: { fullName: true } } } } },
  });
  return (thread?.messages || []).map((m) => ({
    id: m.id,
    authorName: m.authorUser?.fullName || 'Unknown',
    authorRole: m.authorRole,
    content: m.content,
    metadata: m.metadata ?? null,
    createdAt: m.createdAt.toISOString(),
  }));
}

export async function addRequestComment(requestId: string, rawContent: unknown, actor: RequestActor): Promise<RequestCommentView> {
  const content = validateCommentContent(rawContent);
  const row = await loadScopedRequest(requestId, actor);
  const caps = customCableActorFrom(actor);
  let commentMeta: Record<string, unknown> | undefined;
  if (!caps.canApproveCustomCable && !caps.canWorkCosting && !caps.canWorkSales && row.assignedToUserId !== actor.id) {
    const delegation = await resolveServerDelegationContextForRequest(prisma(), actor.id, row);
    if (!delegation || getDelegationPolicyMode() === 'OPTION_A') {
      fail('FORBIDDEN', 'Only the assigned work owner or an authorized B1/B2 delegate may post internal comments.');
    }
    const owner = row.assignedToUserId
      ? await prisma().userAccount.findUnique({ where: { id: row.assignedToUserId }, select: { fullName: true } })
      : null;
    commentMeta = {
      executedViaDelegation: true,
      delegationId: delegation.delegationId,
      workOwnerUserId: delegation.workOwnerUserId,
      workOwnerName: owner?.fullName || null,
      createdByUserId: delegation.createdByUserId,
    };
  }
  return appendInternalComment(row, content, actor, commentMeta);
}

/**
 * Writes one internal comment on a request the caller has already authorized (e.g. the reason a Tech Lead
 * gives when returning a cable to the engineer). Creates the INTERNAL thread on first use.
 */
export async function appendInternalComment(
  row: { id: string; requestNumber: string; customerId: string | null },
  rawContent: string,
  actor: RequestActor,
  metadata?: Record<string, unknown>
): Promise<RequestCommentView> {
  const content = validateCommentContent(rawContent);
  if (!row.customerId) fail('VALIDATION_FAILED', 'This request has no customer; comments are not available.');
  if (!actor.id) fail('UNAUTHORIZED', 'Sign in is required.');
  const client = prisma();
  let thread = await client.technicalClarificationThread.findFirst({
    where: { technicalOfficeRequestId: row.id, visibility: INTERNAL_VISIBILITY },
    select: { id: true },
  });
  if (!thread) {
    thread = await client.technicalClarificationThread.create({
      data: {
        customerId: row.customerId!,
        topic: row.requestNumber,
        createdByUserId: actor.id!,
        technicalOfficeRequestId: row.id,
        visibility: INTERNAL_VISIBILITY,
      },
      select: { id: true },
    });
  }
  const role = primaryStaffRole(actorRoleCodes(actor));
  const message = await client.technicalClarificationMessage.create({
    data: {
      threadId: thread.id,
      authorUserId: actor.id!,
      authorRole: role,
      content,
      ...(metadata ? { metadata: metadata as any } : {}),
    },
    include: { authorUser: { select: { fullName: true } } },
  });
  await client.technicalClarificationThread.update({ where: { id: thread.id }, data: { updatedAt: new Date() } });
  return {
    id: message.id,
    authorName: message.authorUser?.fullName || actor.name || 'Unknown',
    authorRole: message.authorRole,
    content: message.content,
    metadata: message.metadata ?? null,
    createdAt: message.createdAt.toISOString(),
  };
}
