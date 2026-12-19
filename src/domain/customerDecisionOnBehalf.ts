/**
 * The customer's reply to an issued Sales quotation, recorded by Sales on the customer's behalf (pure rules).
 *
 * A customer who is not on the portal answers Sales by e-mail, a letter or a purchase order. Sales records that
 * reply so the quotation reaches the same place as a portal decision (Accept prepares the draft Sales Order, the
 * Sales Order can then be created). The server checks every rule here again; the page only mirrors them.
 *
 * Who it is for (decision, B2): every Sales quotation (made by Sales, CREATED_BY_SALES), whether or not the customer
 * also has portal users. Sales issues these offers itself and the reply comes back to Sales; the portal stays open
 * and the existing race-safe gate lets only the first decision count. Never for a customer's own inquiry (the Eland
 * / VIP portal flow), and never for a VIP Fast Track customer who has active portal users: that customer decides on
 * the portal, exactly as today.
 */

export type CustomerDecision = 'ACCEPT' | 'REJECT' | 'CLARIFICATION';

/** Who recorded a decision: the customer on the portal, or Sales on the customer's behalf. */
export type CustomerDecisionActorKind = 'CUSTOMER' | 'SALES_ON_BEHALF';

/** commercialMetadata key on the inquiry version: the reply Sales recorded on the customer's behalf. */
export const CUSTOMER_REPLY_ON_BEHALF_KEY = 'customerReplyOnBehalf';

export const CUSTOMER_DECISION_LABEL: Record<CustomerDecision, string> = {
  ACCEPT: 'Accepted',
  REJECT: 'Rejected',
  CLARIFICATION: 'Clarification requested',
};

export const RECORD_CUSTOMER_REPLY_LABEL = 'Record customer reply';
export const CLOSE_AS_LOST_LABEL = 'Close as lost';

const MAX_REFERENCE = 100;
const MAX_TEXT = 2000;

/** Today in Cairo (YYYY-MM-DD): the customer's date may not be after it. */
export function cairoToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export interface CustomerReplyInput {
  decision: CustomerDecision;
  /** Accept: the customer's PO or reference number. */
  customerReference: string | null;
  /** Accept: the date on the customer's PO or written acceptance (YYYY-MM-DD). */
  customerDecisionDate: string | null;
  /** Reject: the reason. Clarification: what the customer asks. */
  reason: string | null;
}

export type CustomerReplyParse = { ok: true; value: CustomerReplyInput } | { ok: false; message: string };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isValidYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Checks what Sales entered. Accept needs the customer's PO / reference number and its date (not after today);
 * Reject needs a reason; Clarification needs the customer's question. `today` is YYYY-MM-DD.
 */
export function parseCustomerReplyInput(raw: unknown, today: string): CustomerReplyParse {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const decision = body.decision;
  if (decision !== 'ACCEPT' && decision !== 'REJECT' && decision !== 'CLARIFICATION') {
    return { ok: false, message: 'Choose the customer reply: Accepted, Rejected or Clarification requested.' };
  }
  const reason = text(body.reason);
  if (reason.length > MAX_TEXT) return { ok: false, message: `Keep the text under ${MAX_TEXT} characters.` };
  if (decision === 'ACCEPT') {
    const customerReference = text(body.customerReference);
    const customerDecisionDate = text(body.customerDecisionDate);
    if (!customerReference) return { ok: false, message: "Enter the customer's PO or reference number." };
    if (customerReference.length > MAX_REFERENCE) return { ok: false, message: `Keep the PO or reference number under ${MAX_REFERENCE} characters.` };
    if (!customerDecisionDate) return { ok: false, message: "Enter the date of the customer's PO or acceptance." };
    if (!isValidYmd(customerDecisionDate)) return { ok: false, message: 'Enter the date as YYYY-MM-DD.' };
    if (customerDecisionDate > today) return { ok: false, message: "The customer's date cannot be in the future." };
    return { ok: true, value: { decision, customerReference, customerDecisionDate, reason: reason || null } };
  }
  if (!reason) {
    return { ok: false, message: decision === 'REJECT' ? 'Enter the reason the customer gave.' : 'Enter what the customer asks.' };
  }
  return { ok: true, value: { decision, customerReference: null, customerDecisionDate: null, reason } };
}

export interface CustomerReplyEligibilityInput {
  /** The record is a Sales quotation (commercialMetadata.inquiryProcessSource = CREATED_BY_SALES). */
  isSalesQuotation: boolean;
  /** The customer runs VIP Fast Track and has active portal users: they decide on the portal. */
  vipPortalCustomer: boolean;
  isSalesOwner: boolean;
  /** A Sales manager (or a system administrator). */
  isSalesManager: boolean;
}

export const CUSTOMER_REPLY_REFUSED = {
  NOT_SALES_QUOTATION: 'The customer records their decision on this inquiry in the portal.',
  VIP_PORTAL_CUSTOMER: 'This customer decides on the portal. Their decision is recorded there.',
  NOT_OWNER: "Only the quotation's Sales owner or a Sales manager can record the customer's reply.",
} as const;

/** Why this user may not record the customer's reply on this quotation, or null when they may. */
export function customerReplyRefusal(input: CustomerReplyEligibilityInput): string | null {
  if (!input.isSalesQuotation) return CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION;
  if (input.vipPortalCustomer) return CUSTOMER_REPLY_REFUSED.VIP_PORTAL_CUSTOMER;
  if (!input.isSalesOwner && !input.isSalesManager) return CUSTOMER_REPLY_REFUSED.NOT_OWNER;
  return null;
}

/** A VIP Fast Track customer with at least one active portal user decides on the portal. */
export function isVipPortalCustomer(input: { customerProcessCode: string | null | undefined; activePortalUsers: number }): boolean {
  return input.customerProcessCode === 'VIP_FAST_TRACK' && input.activePortalUsers > 0;
}

/** What the quotation's own state allows, whoever asks. */
export interface CustomerReplyQuotationState {
  isCurrent: boolean;
  issued: boolean;
  /** The decision recorded so far (null, or CLARIFICATION, which can still be followed by a final decision). */
  decision: string | null;
}

export function customerReplyStateRefusal(state: CustomerReplyQuotationState): string | null {
  if (!state.isCurrent) return 'This is an earlier version. Open the current version to record the customer reply.';
  if (!state.issued) return 'Issue the offer before recording the customer reply.';
  if (state.decision === 'ACCEPT' || state.decision === 'REJECT') return `The customer reply is already recorded (${CUSTOMER_DECISION_LABEL[state.decision]}).`;
  return null;
}

/**
 * Close as lost: after the customer rejected the offer (on the portal or recorded by Sales), the Sales owner or a
 * Sales manager closes the Sales quotation in Sales with the existing outcome (salesOutcome LOST, its reason).
 */
export function closeAsLostRefusal(input: {
  isSalesQuotation: boolean;
  isSalesOwner: boolean;
  isSalesManager: boolean;
  decision: string | null;
  salesOutcome: string | null;
}): string | null {
  if (!input.isSalesQuotation) return 'Only a Sales quotation is closed as lost here.';
  if (!input.isSalesOwner && !input.isSalesManager) return "Only the quotation's Sales owner or a Sales manager can close it.";
  if (input.salesOutcome) return 'This quotation is already closed in Sales.';
  if (input.decision !== 'REJECT') return 'Only an offer the customer rejected is closed as lost.';
  return null;
}

/** The reply as kept on the inquiry version (CUSTOMER_REPLY_ON_BEHALF_KEY). */
export interface CustomerReplyRecord {
  decision: CustomerDecision;
  customerReference: string | null;
  customerDecisionDate: string | null;
  reason: string | null;
  recordedByUserId: string | null;
  recordedByName: string;
  recordedAt: string;
  attachmentId: string | null;
  attachmentName: string | null;
}

export function readCustomerReplyRecord(metadata: unknown): CustomerReplyRecord | null {
  const meta = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  const v = meta[CUSTOMER_REPLY_ON_BEHALF_KEY];
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (r.decision !== 'ACCEPT' && r.decision !== 'REJECT' && r.decision !== 'CLARIFICATION') return null;
  const str = (x: unknown) => (typeof x === 'string' && x ? x : null);
  return {
    decision: r.decision,
    customerReference: str(r.customerReference),
    customerDecisionDate: str(r.customerDecisionDate),
    reason: str(r.reason),
    recordedByUserId: str(r.recordedByUserId),
    recordedByName: str(r.recordedByName) ?? 'Sales',
    recordedAt: str(r.recordedAt) ?? '',
    attachmentId: str(r.attachmentId),
    attachmentName: str(r.attachmentName),
  };
}

/** customerDecisionBy for a reply Sales recorded: who recorded it, and that it was on the customer's behalf. */
export function onBehalfDecidedBy(recorderName: string): string {
  return `${recorderName} (on behalf of the customer)`;
}

/** One line for the audit log and the history: what the customer replied and who recorded it. */
export function customerReplySummary(record: Pick<CustomerReplyRecord, 'decision' | 'customerReference' | 'customerDecisionDate' | 'reason' | 'recordedByName'>): string {
  const parts: string[] = [`Customer reply: ${CUSTOMER_DECISION_LABEL[record.decision]}`];
  if (record.customerReference) parts.push(`PO / reference ${record.customerReference}`);
  if (record.customerDecisionDate) parts.push(`dated ${record.customerDecisionDate}`);
  if (record.reason) parts.push(record.reason);
  return `${parts.join(' · ')}. Recorded by ${record.recordedByName} on behalf of the customer.`;
}
