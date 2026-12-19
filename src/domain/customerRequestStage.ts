/**
 * Owner decision (18 Dec): the Eland (VIP) customer follows where their request is, by department only, without an
 * email or a notification for each internal step (such as an engineer being assigned). Pure: the server loads the
 * facts (the request's custom cable states, whether Sales has it, whether an offer was issued) and asks here.
 * Nothing here may name a person or carry internal comments.
 */

import { isCustomCableState, type CustomCableState } from './customCableWorkflow';
import { SALES_OUTCOME_CANCELLED_BY_CUSTOMER } from './salesWorkbench';

export type CustomerRequestStage = 'RECEIVED' | 'TECHNICAL_REVIEW' | 'COSTING' | 'PREPARING_OFFER' | 'OFFER_SENT';

export const CUSTOMER_REQUEST_STAGES: readonly CustomerRequestStage[] = [
  'RECEIVED',
  'TECHNICAL_REVIEW',
  'COSTING',
  'PREPARING_OFFER',
  'OFFER_SENT',
];

export const CUSTOMER_REQUEST_STAGE_LABEL: Record<CustomerRequestStage, string> = {
  RECEIVED: 'Received',
  TECHNICAL_REVIEW: 'Technical review',
  COSTING: 'Costing',
  PREPARING_OFFER: 'Preparing your offer',
  OFFER_SENT: 'Offer sent',
};

/** The department that holds the request at each stage (never a person). */
export const CUSTOMER_REQUEST_STAGE_DEPARTMENT: Record<CustomerRequestStage, string> = {
  RECEIVED: 'Sales',
  TECHNICAL_REVIEW: 'Technical Office',
  COSTING: 'Costing',
  PREPARING_OFFER: 'Sales',
  OFFER_SENT: 'Sales',
};

export interface CustomerRequestStageFacts {
  /** The customer sent the request to Sales (Approve & Send to Sales, or the request was submitted). */
  sentToSales: boolean;
  /** A Sales user has taken or been given the request. */
  salesHasIt: boolean;
  /** The current version's offer was issued to the customer. */
  offerIssued: boolean;
  /** The internal state of each custom cable request on this version (one per custom cable). */
  customCableStates: ReadonlyArray<string | null | undefined>;
}

const WITH_TECHNICAL_OFFICE = new Set<CustomCableState>(['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO']);
const WITH_COSTING = new Set<CustomCableState>(['COSTING_IN_PROGRESS', 'COSTING_APPROVAL']);

/**
 * Where the request is, or null while it is still the customer's draft (nothing sent yet).
 * Open custom cable work comes first, since a new or revised offer waits for it: a cable with the Technical Office
 * puts the request in Technical review, then a cable with Costing in Costing, then a costed cable waiting for Sales
 * in Preparing your offer. Otherwise an issued offer (or a cable the customer was told about) is Offer sent; a
 * request Sales holds is Preparing your offer; a request sent but not yet taken is Received.
 * Rejected and cancelled cables are left out; a request with nothing else sent stays a draft.
 */
export function customerRequestStage(facts: CustomerRequestStageFacts): CustomerRequestStage | null {
  const states = facts.customCableStates.filter(isCustomCableState);
  const open = states.filter((s) => s !== 'REJECTED' && s !== 'CANCELLED');
  if (open.some((s) => WITH_TECHNICAL_OFFICE.has(s))) return 'TECHNICAL_REVIEW';
  if (open.some((s) => WITH_COSTING.has(s))) return 'COSTING';
  if (open.includes('SALES_READY')) return 'PREPARING_OFFER';
  if (facts.offerIssued || open.includes('CUSTOMER_NOTIFIED') || open.includes('CUSTOMER_APPROVED')) return 'OFFER_SENT';
  if (facts.salesHasIt && (facts.sentToSales || open.length > 0)) return 'PREPARING_OFFER';
  if (facts.sentToSales || open.length > 0) return 'RECEIVED';
  return null;
}

/**
 * A request that is over shows no stage: cancelled or closed, or a version the customer cancelled and replaced with a
 * new one (the new version carries the stage).
 */
export function customerRequestStageEnded(inquiry: { status?: string | null; salesOutcome?: string | null }): boolean {
  const status = String(inquiry.status || '').toUpperCase();
  return status === 'CANCELLED' || status === 'CLOSED' || inquiry.salesOutcome === SALES_OUTCOME_CANCELLED_BY_CUSTOMER;
}

export type CustomerRequestStepState = 'done' | 'current' | 'upcoming';

export interface CustomerRequestStep {
  stage: CustomerRequestStage;
  label: string;
  department: string;
  state: CustomerRequestStepState;
}

/** The five steps in order, marked done / current / upcoming for the stage the request is in. */
export function customerRequestSteps(stage: CustomerRequestStage): CustomerRequestStep[] {
  const at = CUSTOMER_REQUEST_STAGES.indexOf(stage);
  return CUSTOMER_REQUEST_STAGES.map((s, i) => ({
    stage: s,
    label: CUSTOMER_REQUEST_STAGE_LABEL[s],
    department: CUSTOMER_REQUEST_STAGE_DEPARTMENT[s],
    // The offer being sent is the last step: once there, it is done, not waiting.
    state: i < at || (s === 'OFFER_SENT' && at === i) ? 'done' : i === at ? 'current' : 'upcoming',
  }));
}

/** One calm line under the steps: which department has it now. */
export function customerRequestStageLine(stage: CustomerRequestStage): string {
  if (stage === 'OFFER_SENT') return 'Your offer has been sent.';
  return `With ${CUSTOMER_REQUEST_STAGE_DEPARTMENT[stage]} now.`;
}

export function isCustomerRequestStage(value: unknown): value is CustomerRequestStage {
  return typeof value === 'string' && (CUSTOMER_REQUEST_STAGES as readonly string[]).includes(value);
}

/** The short stage under the status in the customer's request list; none once the offer is sent (the status says it). */
export function customerRequestStageListLabel(stage: unknown): string | null {
  if (!isCustomerRequestStage(stage) || stage === 'OFFER_SENT') return null;
  return CUSTOMER_REQUEST_STAGE_LABEL[stage];
}
