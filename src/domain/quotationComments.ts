/**
 * R13-4: directed comments and return requests on a quotation. Pure rules, no database.
 *
 * - A COMMENT may be general (no department) or directed to one department. Anyone who reads the chat may post
 *   one, Planning included.
 * - A RETURN_REQUEST goes to the department that owns the quotation now. Only departments in the flow ask
 *   (Sales, Technical Office, Costing, Procurement; never Planning); the owner never asks itself; a reason is
 *   mandatory. The request never changes owner, stage, holder or edit rights.
 * - Only the owning department accepts or declines. Accepting means the owner runs the matching formal step;
 *   declining needs a reason.
 */

import type { FlowActorRoles, FlowDepartment, FlowAction } from './quotationFlow';
import { isViewOnlyPlanning } from './quotationFlow';

export const COMMENT_DEPARTMENTS: readonly FlowDepartment[] = ['SALES', 'TECHNICAL_OFFICE', 'COSTING', 'PROCUREMENT', 'PLANNING'];
export const CHAT_MESSAGE_TYPES = ['COMMENT', 'RETURN_REQUEST'] as const;
export type ChatMessageType = (typeof CHAT_MESSAGE_TYPES)[number];
export const RETURN_REQUEST_STATUSES = ['OPEN', 'ACCEPTED', 'DECLINED'] as const;
export type ReturnRequestStatus = (typeof RETURN_REQUEST_STATUSES)[number];

export const DEPARTMENT_LABEL: Record<FlowDepartment, string> = {
  SALES: 'Sales',
  TECHNICAL_OFFICE: 'Technical Office',
  COSTING: 'Costing',
  PROCUREMENT: 'Procurement',
  PLANNING: 'Planning',
};

export function isCommentDepartment(value: unknown): value is FlowDepartment {
  return typeof value === 'string' && (COMMENT_DEPARTMENTS as readonly string[]).includes(value);
}

export function isChatMessageType(value: unknown): value is ChatMessageType {
  return typeof value === 'string' && (CHAT_MESSAGE_TYPES as readonly string[]).includes(value);
}

/** The departments an actor speaks for. An administrator speaks for every department in the flow. */
export function actorDepartments(roles: FlowActorRoles): FlowDepartment[] {
  const out: FlowDepartment[] = [];
  if (roles.sales) out.push('SALES');
  if (roles.technicalOffice) out.push('TECHNICAL_OFFICE');
  if (roles.procurement) out.push('PROCUREMENT');
  if (roles.costing) out.push('COSTING');
  if (roles.planning) out.push('PLANNING');
  return out;
}

export type ChatRuleViolation = { code: 'FORBIDDEN' | 'VALIDATION_FAILED' | 'INVALID_STATE'; message: string };

export interface ChatPostInput {
  type: ChatMessageType;
  toDepartment: FlowDepartment | null;
  reason: string;
  /** The department that owns the quotation now (null once it is closed). */
  ownerDepartment: FlowDepartment | null;
}

/** Plain refusal for a chat message the actor may not post, or null. */
export function chatPostViolation(roles: FlowActorRoles, input: ChatPostInput): ChatRuleViolation | null {
  if (input.type === 'COMMENT') return null;
  if (isViewOnlyPlanning(roles)) {
    return { code: 'FORBIDDEN', message: 'Planning writes comments only. A return request comes from a department in the flow.' };
  }
  if (!input.ownerDepartment) {
    return { code: 'INVALID_STATE', message: 'This quotation is closed, so there is nothing to return.' };
  }
  if (input.toDepartment && input.toDepartment !== input.ownerDepartment) {
    return { code: 'VALIDATION_FAILED', message: `A return request goes to the department that owns the quotation now: ${DEPARTMENT_LABEL[input.ownerDepartment]}.` };
  }
  const mine: FlowDepartment[] = actorDepartments(roles).filter((d) => d !== 'PLANNING');
  if (!mine.length) return { code: 'FORBIDDEN', message: 'Your role cannot send a return request.' };
  if (mine.includes(input.ownerDepartment)) {
    return { code: 'VALIDATION_FAILED', message: 'Your department owns this quotation. Use the step itself, not a return request.' };
  }
  if (!input.reason.trim()) return { code: 'VALIDATION_FAILED', message: 'A return request needs a reason.' };
  return null;
}

/** The department a requester speaks for: the first flow department the actor belongs to. */
export function requesterDepartment(roles: FlowActorRoles, ownerDepartment: FlowDepartment | null): FlowDepartment | null {
  const mine: FlowDepartment[] = actorDepartments(roles).filter((d) => d !== 'PLANNING');
  return mine.find((d) => d !== ownerDepartment) ?? null;
}

/** Only the owning department resolves a request (an administrator speaks for every department). */
export function mayResolveReturnRequest(roles: FlowActorRoles, requestDepartment: FlowDepartment): boolean {
  if (isViewOnlyPlanning(roles)) return false;
  return actorDepartments(roles).includes(requestDepartment);
}

/** The formal step that "accept" runs for each owning department. */
export type AcceptStep = { kind: 'FLOW_ACTION'; action: FlowAction } | { kind: 'COPY_TO_NEW_VERSION' } | { kind: 'NONE'; reason: string };

export function acceptStepFor(ownerDepartment: FlowDepartment): AcceptStep {
  switch (ownerDepartment) {
    case 'COSTING':
      return { kind: 'FLOW_ACTION', action: 'costing_return_to_technical_office' };
    case 'TECHNICAL_OFFICE':
      return { kind: 'FLOW_ACTION', action: 'return_to_sales' };
    case 'SALES':
      return { kind: 'COPY_TO_NEW_VERSION' };
    default:
      return { kind: 'NONE', reason: 'Procurement answers through its own reply step, so a return request cannot be accepted there.' };
  }
}

/** The status a resolution moves an OPEN request to; any other start is refused. */
export function resolutionViolation(status: string, decision: 'ACCEPT' | 'DECLINE', reason: string): ChatRuleViolation | null {
  if (status !== 'OPEN') return { code: 'INVALID_STATE', message: `This request is already ${status.toLowerCase()}.` };
  if (decision === 'DECLINE' && !reason.trim()) return { code: 'VALIDATION_FAILED', message: 'Say why the request is declined.' };
  return null;
}
