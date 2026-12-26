/**
 * The activity of an inquiry in plain words: the known action codes of the audit log, by what a reader would call them.
 * A code that is not in the list stays readable ("SOME_NEW_STEP" reads "Some new step"), so nothing is hidden.
 */
const ACTION_WORDS: Record<string, string> = {
  CREATE: 'Created',
  UPDATE: 'Changed',
  DELETE: 'Removed',
  SUBMIT: 'Submitted',
  V2_CREATE: 'Created',
  V2_LINE_CREATE: 'Cable line added',
  V2_SUBMIT: 'Submitted',
  V2_CUTTING_PLAN_LINK: 'Cutting plan saved',
  V2_DRUM_PLAN_LINK: 'Drum plan saved',
  V2_ENGINEERING_TRANSITION: 'Engineering check moved on',
  CONFIRM_DRUM_SCHEDULE: 'Drum schedule confirmed',
  STATUS_CHANGE: 'Status changed',
  VERSION_CREATED: 'Version created',
  VERSION_SUPERSEDED: 'Replaced by a newer version',
  REVISION_CREATED: 'New version made',
  REVISION_DISCARDED: 'New version discarded',
  COPIED_TO_NEW_VERSION: 'Copied to a new version',
  INQUIRY_COPIED: 'Copied as a new inquiry',
  RFQ_INTAKE_COMMIT: 'Made from a customer request',
  INQUIRY_APPROVED: 'Approved',
  SEND_TO_SALES: 'Sent to Sales',
  CANCEL: 'Cancelled',
  CANCELED: 'Cancelled',
  CANCEL_REQUESTED: 'Cancellation asked for',
  CANCEL_REQUEST_CONFIRMED: 'Cancellation confirmed by Sales',
  CANCEL_REQUEST_DECLINED: 'Cancellation declined by Sales',
  VIP_CALCULATE_STARTED: 'Calculation started',
  VIP_CALCULATE_COMPLETED: 'Prices calculated',
  VIP_CALCULATE_PRICE_PENDING: 'Calculated, a price is still missing',
  VIP_CALCULATE_BLOCKED: 'Calculation stopped',
  PRICED_WITH_CORRECTED_DESIGN: 'Priced again with the corrected design',
  CUSTOMER_REPLY_RECORDED_BY_SALES: 'Customer reply recorded',
  INQUIRY_PROCESS_ASSIGNED: 'Process set',
  VIP_FAST_TRACK_WORKFLOW_BOUNDARY: 'Process set',
  STANDARD_WORKFLOW_STARTED: 'Workflow started',
  STANDARD_WORKFLOW_BLOCKED: 'Workflow could not start',
  SALES_TAKE: 'Taken by Sales',
  SALES_ASSIGN: 'Given to a Sales user',
  SALES_OWNER_TAKEN: 'Taken by Sales',
  SALES_OWNER_CHANGED: 'Sales owner changed',
  SALES_MARK_LOST: 'Closed as lost',
};

const ENTITY_WORDS: Record<string, string> = {
  CommercialInquiry: 'Inquiry',
  CommercialInquiryLine: 'Cable line',
};

const readable = (code: string) => {
  const text = code.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
};

export function activityActionWords(action: string | null | undefined): string {
  const code = String(action ?? '').trim();
  return ACTION_WORDS[code.toUpperCase()] ?? readable(code);
}

/** `noun` is what this page calls the record ("Quotation" on a Sales quotation, "Inquiry" elsewhere). */
export function activityEntityWords(entity: string | null | undefined, noun = 'Inquiry'): string {
  const name = String(entity ?? '').trim();
  if (name === 'CommercialInquiry') return noun;
  return ENTITY_WORDS[name] ?? readable(name);
}
