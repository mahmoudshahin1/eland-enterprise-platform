/**
 * Customer cancellation of an inquiry (owner decision, 16 Dec).
 *
 * - The customer always gives a reason (at least CANCEL_REASON_MIN_LENGTH characters once trimmed).
 * - Before a sales order exists the inquiry is cancelled at once.
 * - Once a sales order exists the customer can only ask: a cancel request waits on commercialMetadata.cancelRequest
 *   until Sales confirms it (the inquiry and its sales order are cancelled) or declines it with a reply.
 *
 * Pure helpers shared by the server and the screens. Both metadata keys are server-owned (see inquiryPortalLifecycle).
 */

import { isInquiryOrdered } from './inquiryOrderState';

export const CANCEL_REASON_MIN_LENGTH = 10;

export type CancelRequestStatus = 'PENDING' | 'CONFIRMED' | 'DECLINED';

export interface InquiryCancelRequest {
  requestedAt: string;
  requestedBy: string | null;
  requestedById: string | null;
  reason: string;
  status: CancelRequestStatus;
  /** When Sales confirmed or declined. */
  decidedAt: string | null;
  decidedBy: string | null;
  /** Sales' reply when it declined (required then). */
  replyReason: string | null;
}

/** The trimmed text, with runs of blank space folded, or '' when nothing was typed. */
export function normalizeCancelReason(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

/** null when the reason is long enough, otherwise the message to show. */
export function cancelReasonProblem(raw: unknown, what = 'the reason for cancelling'): string | null {
  const reason = normalizeCancelReason(raw);
  if (!reason) return `Please write ${what}.`;
  if (reason.length < CANCEL_REASON_MIN_LENGTH) return `Please write ${what} in at least ${CANCEL_REASON_MIN_LENGTH} characters.`;
  return null;
}

function record(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function readCancelRequest(metadata: unknown): InquiryCancelRequest | null {
  const raw = record(record(metadata).cancelRequest);
  const status = raw.status;
  if (status !== 'PENDING' && status !== 'CONFIRMED' && status !== 'DECLINED') return null;
  const reason = text(raw.reason);
  if (!reason) return null;
  return {
    requestedAt: text(raw.requestedAt) ?? '',
    requestedBy: text(raw.requestedBy),
    requestedById: text(raw.requestedById),
    reason,
    status,
    decidedAt: text(raw.decidedAt),
    decidedBy: text(raw.decidedBy),
    replyReason: text(raw.replyReason),
  };
}

export function isCancelRequestPending(metadata: unknown): boolean {
  return readCancelRequest(metadata)?.status === 'PENDING';
}

/** The customer's reason stored when the inquiry was cancelled. */
export function readCancelNote(metadata: unknown): string | null {
  return text(record(metadata).cancelNote);
}

/**
 * A sales order exists for the inquiry: released on the inquiry metadata, or a CONFIRMED (not cancelled) sales order
 * row found by the server. Before that, a customer cancel takes effect at once.
 */
export function salesOrderExistsForCancel(metadata: unknown, hasConfirmedSalesOrder: boolean): boolean {
  return hasConfirmedSalesOrder || isInquiryOrdered(metadata);
}

/** What the customer reads about a cancel request, or null when there is none to show. */
export function customerCancelRequestNotice(metadata: unknown): { tone: 'pending' | 'declined'; title: string; body: string } | null {
  const request = readCancelRequest(metadata);
  if (!request) return null;
  if (request.status === 'PENDING') {
    return {
      tone: 'pending',
      title: 'Cancel requested, waiting for Sales',
      body: `Your sales order already exists, so Sales must confirm the cancellation. Your reason: "${request.reason}"`,
    };
  }
  if (request.status === 'DECLINED') {
    return {
      tone: 'declined',
      title: 'Sales declined your cancel request',
      body: `Your reason: "${request.reason}". Sales replied: "${request.replyReason ?? ''}"`,
    };
  }
  return null;
}
