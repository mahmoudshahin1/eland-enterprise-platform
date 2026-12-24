/**
 * The customer's reply to an issued Sales quotation, recorded by Sales on the customer's behalf (pure rules).
 *
 * A customer who is not on the portal answers Sales by e-mail, a letter or a purchase order. Sales records that
 * reply so the quotation reaches the same place as a portal decision (Accept prepares the draft Sales Order, the
 * Sales Order can then be created). The server checks every rule here again; the page only mirrors them.
 *
 * Who it is for (the user's decision, B2): a customer who is not on the portal. Only on a Sales quotation (made by
 * Sales, CREATED_BY_SALES), and never when the quotation's customer has an active portal user, whatever the
 * customer's process: that customer records their decision on the portal, exactly as today. Never for a customer's
 * own inquiry (the Eland / VIP portal flow).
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
  /**
   * The quotation's customer resolves to a Customer Master record. When it does not, nobody can tell whether the
   * customer is on the portal, so the reply is refused (fail closed).
   */
  customerResolved: boolean;
  /** The quotation's customer has at least one active portal user: they record their decision on the portal. */
  hasActivePortalUser: boolean;
  isSalesOwner: boolean;
  /** A Sales manager (or a system administrator). */
  isSalesManager: boolean;
}

export const CUSTOMER_REPLY_REFUSED = {
  NOT_SALES_QUOTATION: 'The customer records their decision on this inquiry in the portal.',
  ON_PORTAL: 'This customer is on the portal and records their decision there.',
  NOT_OWNER: "Only the quotation's Sales owner or a Sales manager can record the customer's reply.",
  NO_CUSTOMER: "This quotation is not linked to a customer record, so the customer's reply cannot be recorded. Link the customer first.",
} as const;

/** Why this user may not record the customer's reply on this quotation, or null when they may. */
export function customerReplyRefusal(input: CustomerReplyEligibilityInput): string | null {
  if (!input.isSalesQuotation) return CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION;
  if (!input.customerResolved) return CUSTOMER_REPLY_REFUSED.NO_CUSTOMER;
  if (input.hasActivePortalUser) return CUSTOMER_REPLY_REFUSED.ON_PORTAL;
  if (!input.isSalesOwner && !input.isSalesManager) return CUSTOMER_REPLY_REFUSED.NOT_OWNER;
  return null;
}

/**
 * The one line Sales sees on the Offer section while nobody has replied and the reply step is not offered because of
 * who the customer is: on the portal (they decide there), or not linked to a customer record. Null in every other
 * case (a reason about the offer's state or the user's role is not repeated here). Reads only what the server sent.
 */
export function customerReplyNoteForSales(state: { decision: unknown; recordRefusedReason: string | null } | null | undefined): string | null {
  if (!state || state.decision) return null;
  const reason = state.recordRefusedReason;
  return reason === CUSTOMER_REPLY_REFUSED.ON_PORTAL || reason === CUSTOMER_REPLY_REFUSED.NO_CUSTOMER ? reason : null;
}

/** A customer with at least one active portal user is on the portal, whatever their process (VIP or Standard). */
export function hasActivePortalUser(input: { activePortalUsers: number }): boolean {
  return input.activePortalUsers > 0;
}

/** The longest reason kept when a quotation is closed as lost (the server refuses a longer one). */
export const MAX_LOST_REASON = MAX_TEXT;

/**
 * The reason a quotation is closed as lost: what Sales entered, or else the customer's own reason. Refused when
 * empty or longer than MAX_LOST_REASON characters.
 */
export function lostReasonFor(given: unknown, customerReason: string | null | undefined): { ok: true; reason: string } | { ok: false; message: string } {
  const entered = typeof given === 'string' ? given.trim() : '';
  const reason = entered || (customerReason ?? '').trim();
  if (!reason) return { ok: false, message: 'Enter the reason the quotation was lost.' };
  if (reason.length > MAX_LOST_REASON) return { ok: false, message: `Keep the reason under ${MAX_LOST_REASON} characters.` };
  return { ok: true, reason };
}

/** The customer's written acceptance or letter: the file types allowed, and the size limit. */
export const CUSTOMER_REPLY_FILE_MIME: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.msg': 'application/vnd.ms-outlook',
  '.eml': 'message/rfc822',
};
export const CUSTOMER_REPLY_FILE_TYPES = Object.keys(CUSTOMER_REPLY_FILE_MIME);
export const CUSTOMER_REPLY_FILE_ACCEPT = CUSTOMER_REPLY_FILE_TYPES.join(',');

function extensionOf(fileName: string): string {
  const name = fileName.trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot) : '';
}

/** The stored type of an allowed file, from its extension (what the browser sends is not trusted). */
export function customerReplyFileMime(fileName: string): string | null {
  return CUSTOMER_REPLY_FILE_MIME[extensionOf(fileName)] ?? null;
}
export const CUSTOMER_REPLY_MAX_FILE_BYTES = 8 * 1024 * 1024;

/** Why this file cannot be attached to the customer's reply, or null when it can. */
export function customerReplyFileRefusal(file: { fileName: string; byteSize: number }): string | null {
  if (!customerReplyFileMime(file.fileName)) {
    return 'Attach a PDF, a picture (PNG or JPG), a Word or Excel file, or an e-mail (MSG or EML).';
  }
  if (file.byteSize <= 0) return 'The attached file is empty.';
  if (file.byteSize > CUSTOMER_REPLY_MAX_FILE_BYTES) return 'The attached file is larger than 8 MB. Attach a smaller file.';
  return null;
}

/**
 * Who on the page is told when the customer's reply could not be loaded: the quotation's Sales owner and a Sales
 * manager (the people who record it). Others simply see no reply steps.
 */
export function seesCustomerReplyLoadError(input: { userId: string | null | undefined; salesOwnerUserId: string | null | undefined; roles: ReadonlySet<string> }): boolean {
  if (input.roles.has('SALES_MANAGER') || input.roles.has('SYSTEM_ADMINISTRATOR')) return true;
  return Boolean(input.userId && input.salesOwnerUserId && input.userId === input.salesOwnerUserId);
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

/**
 * The reply Sales recorded belongs to the decision now on the offer only when both say the same thing at the same
 * moment (the server writes the record with the decision's own time). Otherwise the decision came from the portal.
 */
export function replyRecordMatchesDecision(
  record: { decision: string; recordedAt: string | null } | null | undefined,
  decision: { decision: string; at: string | null } | null | undefined
): boolean {
  if (!record || !decision || record.decision !== decision.decision) return false;
  if (!record.recordedAt || !decision.at) return false;
  const a = Date.parse(record.recordedAt);
  const b = Date.parse(decision.at);
  return Number.isFinite(a) && a === b;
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
