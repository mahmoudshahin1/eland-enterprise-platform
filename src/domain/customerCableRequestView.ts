/**
 * Customer-facing read models of custom cable requests and their message thread (pure).
 *
 * Every DTO here is a strict whitelist built field by field: DB rows are never spread, so internal data
 * (return reasons, BOM, costing, margins, engineer names, INTERNAL threads) cannot leak even when the
 * underlying row carries it.
 */

import {
  customerCableLifecycle,
  customerReplyDepartmentLabel,
  type CustomerCableLifecycle,
  type CustomerCableLifecycleFlags,
} from './customerCableLifecycle';
import { isWithTechnicalOffice } from './customCableWorkflow';

export const CUSTOMER_MESSAGE_MAX_LENGTH = 2000;
export const CUSTOMER_MESSAGE_PREVIEW_LENGTH = 140;
export const CUSTOMER_VISIBILITY = 'CUSTOMER';

export interface CustomerCableRequestDto {
  id: string;
  /** Permanent TCR number, e.g. TCR-2026-000012. */
  requestNumber: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  lineNumber: number | null;
  construction: string;
  /** Cable Master material number once the Technical Office created / coded the cable. */
  materialNumber: string | null;
  /** Only shown once the quotation was issued: before that the length is not confirmed. */
  quantity: number | null;
  quantityUom: string | null;
  submittedAt: string;
  /** When the cable request was closed (rejected, cancelled or turned into a sales order). */
  closedAt: string | null;
  /** The customer may still withdraw this cable (it is still with the Technical Office). */
  canCancel: boolean;
  lifecycle: CustomerCableLifecycle;
  messageCount: number;
  lastMessageAt: string | null;
}

export interface CustomerCableMessageDto {
  id: string;
  /** "customer" = written by the signed-in customer's organization, "staff" = an Energya reply. */
  from: 'customer' | 'staff';
  /** "You" for customer messages, the department for staff replies; never a person's name. */
  senderLabel: string;
  body: string;
  createdAt: string;
}

/** Shape of the DB request row; extra columns may be present and are ignored by the mapper. */
export interface CableRequestRowInput {
  id: string;
  requestNumber: string;
  customCableState: string | null;
  createdAt: Date | string;
  updatedAt?: Date | string | null;
  createdMaterialNumber?: string | null;
  codedMaterialNumber?: string | null;
  inquiry: { id: string; inquiryNumber: string } | null;
  inquiryLine: {
    lineNumber: number;
    cableDescription: string;
    requestedQuantity: unknown;
    quantityUom: string | null;
    materialNumber?: string | null;
  } | null;
}

export interface ThreadSummaryInput {
  messageCount: number;
  lastMessageAt: Date | string | null;
}

export interface ThreadMessageRowInput {
  id: string;
  authorRole: string;
  content: string;
  createdAt: Date | string;
}

export interface ThreadRowInput {
  visibility: string;
  messages: ThreadMessageRowInput[];
}

const iso = (value: Date | string): string => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

function toNumber(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(String(value));
  return Number.isFinite(n) ? n : null;
}

export function toCustomerCableRequestDto(
  row: CableRequestRowInput,
  flags: CustomerCableLifecycleFlags,
  summary?: ThreadSummaryInput
): CustomerCableRequestDto {
  const lifecycle = customerCableLifecycle(row.customCableState, flags);
  const closed = lifecycle.holderDepartment === 'CLOSED' || lifecycle.holderDepartment === 'SALES_ORDER';
  return {
    id: row.id,
    requestNumber: row.requestNumber,
    inquiryId: row.inquiry?.id ?? null,
    inquiryNumber: row.inquiry?.inquiryNumber ?? null,
    lineNumber: row.inquiryLine?.lineNumber ?? null,
    construction: row.inquiryLine?.cableDescription ?? '',
    materialNumber: row.createdMaterialNumber || row.codedMaterialNumber || row.inquiryLine?.materialNumber || null,
    quantity: flags.quotationIssued ? toNumber(row.inquiryLine?.requestedQuantity) : null,
    quantityUom: flags.quotationIssued ? row.inquiryLine?.quantityUom ?? null : null,
    submittedAt: iso(row.createdAt),
    closedAt: closed && row.updatedAt ? iso(row.updatedAt) : null,
    canCancel: isWithTechnicalOffice(row.customCableState),
    lifecycle,
    messageCount: summary?.messageCount ?? 0,
    lastMessageAt: summary?.lastMessageAt ? iso(summary.lastMessageAt) : null,
  };
}

/** Customer thread messages only: INTERNAL threads are dropped even if the repository returned them. */
export function toCustomerMessageDtos(threads: readonly ThreadRowInput[]): CustomerCableMessageDto[] {
  return threads
    .filter((thread) => thread.visibility === CUSTOMER_VISIBILITY)
    .flatMap((thread) => thread.messages)
    .map((m): CustomerCableMessageDto => {
      const fromCustomer = String(m.authorRole).toUpperCase() === 'CUSTOMER';
      return {
        id: m.id,
        from: fromCustomer ? 'customer' : 'staff',
        senderLabel: fromCustomer ? 'You' : customerReplyDepartmentLabel(m.authorRole),
        body: m.content,
        createdAt: iso(m.createdAt),
      };
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Internal view of the same thread (leaders): names the department, still never touches INTERNAL threads. */
export interface StaffCustomerMessageDto {
  id: string;
  from: 'customer' | 'staff';
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

/** Trimmed message body, or an error message when empty or longer than the limit. */
export function validateCustomerMessageBody(raw: unknown): { ok: true; body: string } | { ok: false; message: string } {
  const body = typeof raw === 'string' ? raw.trim() : '';
  if (!body) return { ok: false, message: 'Write a message before sending it.' };
  if (body.length > CUSTOMER_MESSAGE_MAX_LENGTH) {
    return { ok: false, message: `A message can have at most ${CUSTOMER_MESSAGE_MAX_LENGTH} characters.` };
  }
  return { ok: true, body };
}

/** Short single-line preview used in notifications (never the full text). */
export function messagePreview(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length <= CUSTOMER_MESSAGE_PREVIEW_LENGTH ? flat : `${flat.slice(0, CUSTOMER_MESSAGE_PREVIEW_LENGTH - 1).trimEnd()}…`;
}

export interface CustomerOwnershipKeys {
  customerId?: string;
  customerCode?: string;
  customerScopeKeys?: readonly string[];
  customerMasterIds?: readonly string[];
}

/** The customer identifiers an actor may own records under (no user id / e-mail: those are not customers). */
export function customerOwnerKeys(actor: CustomerOwnershipKeys): string[] {
  return [...new Set([actor.customerId, actor.customerCode, ...(actor.customerScopeKeys || []), ...(actor.customerMasterIds || [])].filter((v): v is string => Boolean(v)))];
}

/** True when any of the request's customer references is one of the actor's customer keys. */
export function customerOwnsRequest(keys: readonly string[], refs: ReadonlyArray<string | null | undefined>): boolean {
  const set = new Set(keys);
  return refs.some((ref) => Boolean(ref) && set.has(ref as string));
}
