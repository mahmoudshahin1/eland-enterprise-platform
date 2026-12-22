/**
 * The controlled list of reasons for rejecting a quotation (D1). A Technical Office manager picks one when rejecting;
 * Admin keeps the list. The first values come from the migration; a missing or inactive code is refused.
 */

import type { RequestActor } from './auth';
import { flowActorRoles } from '../domain/quotationFlow';
import { QuotationFlowError, prismaOrThrow } from './quotationFlowService';

export interface RejectReasonView {
  code: string;
  label: string;
  requiresComment: boolean;
  sortOrder: number;
  isActive: boolean;
}

function toView(r: RejectReasonView): RejectReasonView {
  return { code: r.code, label: r.label, requiresComment: r.requiresComment, sortOrder: r.sortOrder, isActive: r.isActive };
}

function requireInternal(actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer') throw new QuotationFlowError('Customers cannot read the reject reasons.', 'FORBIDDEN');
}

function requireAdmin(actor: RequestActor) {
  requireInternal(actor);
  if (!flowActorRoles(actor).admin) throw new QuotationFlowError('Only the system administrator maintains the reject reasons.', 'FORBIDDEN');
}

/** Active reasons for the Reject dialog (Technical Office managers and Admin); Admin may ask for every reason. */
export async function listRejectReasons(actor: RequestActor, options: { includeInactive?: boolean } = {}): Promise<RejectReasonView[]> {
  requireInternal(actor);
  const roles = flowActorRoles(actor);
  if (!roles.technicalOfficeManager) throw new QuotationFlowError('Only Technical Office managers and Admin read the reject reasons.', 'FORBIDDEN');
  const all = Boolean(options.includeInactive) && roles.admin;
  const rows = await prismaOrThrow().rejectReason.findMany({ where: all ? {} : { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
  return rows.map(toView);
}

/** Checks the picked reason and its comment rule; returns the reason, or throws the plain refusal. */
export async function resolveRejectReason(code: unknown, comment: string): Promise<RejectReasonView> {
  const text = typeof code === 'string' ? code.trim() : '';
  if (!text) throw new QuotationFlowError('Choose the reason for rejecting.', 'REASON_REQUIRED');
  const row = await prismaOrThrow().rejectReason.findUnique({ where: { code: text } });
  if (!row || !row.isActive) throw new QuotationFlowError('That reject reason is not on the list.', 'VALIDATION_FAILED');
  if (row.requiresComment && !comment.trim()) throw new QuotationFlowError(`"${row.label}" needs a comment.`, 'REASON_REQUIRED');
  return toView(row);
}

export async function saveRejectReason(
  input: { code?: unknown; label?: unknown; requiresComment?: unknown; sortOrder?: unknown; isActive?: unknown },
  actor: RequestActor
): Promise<RejectReasonView> {
  requireAdmin(actor);
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_') : '';
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!code) throw new QuotationFlowError('A reason needs a code.', 'VALIDATION_FAILED');
  if (!label) throw new QuotationFlowError('A reason needs a label.', 'VALIDATION_FAILED');
  const data = {
    label,
    ...(typeof input.requiresComment === 'boolean' ? { requiresComment: input.requiresComment } : {}),
    ...(Number.isFinite(Number(input.sortOrder)) && input.sortOrder !== undefined && input.sortOrder !== null ? { sortOrder: Math.trunc(Number(input.sortOrder)) } : {}),
    ...(typeof input.isActive === 'boolean' ? { isActive: input.isActive } : {}),
  };
  const row = await prismaOrThrow().rejectReason.upsert({ where: { code }, create: { code, ...data }, update: data });
  return toView(row);
}
