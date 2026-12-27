/**
 * The one Sales quotation page (R2): its sections, the section an address or the quotation's state opens on, who
 * gets the page, and the one next step for the signed-in Sales user. The page only renders these answers; the
 * server still decides every step (availableActions, copy access, offer readiness) and checks it again.
 */
import { normalizeRoleCodes } from './internalNavPolicy';
import { CLOSE_AS_LOST_LABEL, customerReplyLabel } from './customerDecisionOnBehalf';

/** The V2 offer's next step (the same values as the offer panel's quotationNextStep). */
export type QuotationNextStep = 'CREATE_DRAFT' | 'PRICE' | 'APPROVE' | 'ISSUE' | 'DONE';

export type SalesSection = 'details' | 'lines' | 'technical' | 'offer' | 'versions';

/**
 * Sales sees its own work only (owner decision, 24 Dec): the drums, cutting and container screens are the Technical
 * Office's, and the workflow steps are on the page's path line and under Replies & progress.
 */
export const SALES_SECTIONS: ReadonlyArray<{ id: SalesSection; label: string }> = [
  { id: 'details', label: 'Details' },
  { id: 'lines', label: 'Files & cables' },
  { id: 'technical', label: 'Replies & progress' },
  { id: 'offer', label: 'Offer' },
  { id: 'versions', label: 'Versions' },
];

const SECTION_IDS = new Set<string>(SALES_SECTIONS.map((s) => s.id));
/** Older links (notifications, Sales orders, bookmarks) to parts Sales no longer has: the page opens on the progress. */
const OLD_SECTIONS = new Set(['workflow', 'workflow_status', 'drums']);

/**
 * The section an address asks for: ?section=<id>, or an older ?tab=workflow / ?section=drums link. Null when the address
 * names none.
 */
export function salesSectionFromSearch(search: string): SalesSection | null {
  const p = new URLSearchParams(search);
  const section = p.get('section');
  if (section && SECTION_IDS.has(section)) return section as SalesSection;
  if (OLD_SECTIONS.has(section ?? '') || OLD_SECTIONS.has(p.get('tab') ?? '')) return 'technical';
  return null;
}

/** The quotation's state, as the flow detail gives it, that decides the opening section and the next step. */
export interface SalesFlowState {
  isCurrent: boolean;
  stage: string;
  toStatus: string;
  availableActions: readonly string[];
  /** The last step of the path, when it is known. */
  lastAction?: string | null;
}

/** The Technical Office released it and Costing finished (Costing done): the offer can be made. */
export function salesCostingDone(flow: Pick<SalesFlowState, 'stage' | 'toStatus'>): boolean {
  return flow.toStatus === 'RELEASED' && flow.stage !== 'COSTING';
}

/**
 * The section the page opens on when the address names none: where the Sales user's work is now. An older
 * version opens on its details; a version back from Costing on the offer; one returned, rejected or away with
 * another department on what they said; a draft with Sales on its details.
 */
export function defaultSalesSection(flow: SalesFlowState): SalesSection {
  if (!flow.isCurrent) return 'details';
  if (flow.stage === 'SALES' && salesCostingDone(flow)) return 'offer';
  if (flow.stage === 'SALES' && flow.toStatus === 'NOT_SENT') return 'details';
  return 'technical';
}

/** The signed-in user's role codes, normalised the one way the app does it (normalizeRoleCodes). */
export function userRoleCodes(user: { roles?: readonly string[] | null; role?: string | null } | null | undefined): Set<string> {
  if (!user) return new Set();
  return new Set(normalizeRoleCodes([...(user.roles || []), user.role || '']));
}

/**
 * Who gets the page: a Sales representative or Sales manager. Everyone else (Costing, Finance, an administrator
 * without a Sales role, ...) keeps the register page as it is.
 */
export function isSalesStaff(user: { roles?: readonly string[] | null; role?: string | null } | null | undefined): boolean {
  const roles = userRoleCodes(user);
  return roles.has('SALES_REPRESENTATIVE') || roles.has('SALES_MANAGER');
}

/** The Sales menu's names for the quotations and the orders of the signed-in Sales user (owner decision, 24 Dec). */
export const MY_QUOTATIONS_LABEL = 'My Quotations';
export const MY_ORDERS_LABEL = 'My Orders';

/**
 * What the page is for (the flow detail says so): a quotation Sales made, on the Technical Office path, or an ordinary customer's own
 * request on it. Sales sends, prices and issues both the same way. A VIP inquiry keeps its own screens.
 */
export function isSalesPathQuotation(
  flow: { onTechnicalOfficePath: boolean; recordNoun?: 'Quotation' | 'Inquiry'; customerRequest?: boolean } | null | undefined
): boolean {
  return Boolean(flow && flow.onTechnicalOfficePath && (flow.recordNoun === 'Quotation' || flow.customerRequest === true));
}

export type SalesFlowSend = 'send_to_technical_office' | 'send_to_costing' | 'return_to_costing';
export type SalesOfferStep = Exclude<QuotationNextStep, 'DONE'>;

export type SalesStep =
  | { kind: 'flow'; action: SalesFlowSend; label: string }
  | { kind: 'offer'; step: SalesOfferStep; label: string; disabledReason: string | null }
  | { kind: 'copy'; label: string; disabledReason: string | null }
  /** B3: disabled, with the server's reason, for a user who is not the Sales owner or a Sales manager. */
  | { kind: 'sales_order'; label: string; disabledReason?: string | null }
  /** B2: record the customer's reply to the issued offer on their behalf, or approve without waiting for them. */
  | { kind: 'customer_reply'; label: string }
  /** B2: the customer rejected the offer: close the quotation in Sales as lost. */
  | { kind: 'close_lost'; label: string };

export const SALES_STEP_LABEL = {
  send_to_technical_office: 'Send to Technical Office',
  send_to_costing: 'Send to Costing',
  return_to_costing: 'Send back to Costing',
  CREATE_DRAFT: 'Create draft',
  PRICE: 'Price',
  APPROVE: 'Approve pricing',
  ISSUE: 'Issue',
  copy: 'Copy to new version',
} as const;

const SENDS: readonly SalesFlowSend[] = ['send_to_technical_office', 'send_to_costing'];

/**
 * The Approve pricing step for this user (D2), as the offer panel decides it (approveStepView): the button, a
 * waiting line (a Sales manager approves), or Price again first (nobody knows who priced the draft).
 */
export type OfferApproveView = 'BUTTON' | 'WAITING' | 'REPRICE' | null;

export interface SalesStepsInput {
  flow: SalesFlowState;
  /** The offer's next step for this user, or null when the offer is not this user's to make (or not loaded). */
  offerStep: QuotationNextStep | null;
  /** At Approve pricing: who approves, and the line to show when it is not this user (the server's words). */
  offerApprove?: { view: OfferApproveView; text: string | null };
  /** Readiness for the offer step (Issue is pressed only when ready). Null while not known. */
  offerReady: boolean | null;
  /** Copy to new version is offered (the register's and the server's copy rules); with the reason it would be refused. */
  copy: { offered: boolean; blockedReason: string | null };
  /** The Sales order can be created now; blockedReason (B3): the server would refuse this user (not owner or manager). */
  salesOrder: { canCreate: boolean; label: string; blockedReason?: string | null };
  /**
   * B3: the server's reason this user may not create, price or issue the offer (not the Sales owner or a Sales
   * manager). Null or absent: they may, or the server did not say (it checks again on each step).
   */
  offerOwnerBlocked?: string | null;
  /** B2: the server's answer on the customer's reply (record it on their behalf, close as lost). Absent: neither. */
  customerReply?: { canRecord: boolean; canCloseAsLost: boolean; vipCustomer?: boolean } | null;
}

/**
 * The one next step for the Sales user (the header's primary button) and the other steps open to them now
 * (shown beside it, never again elsewhere on the page):
 * - an older version: Copy to new version;
 * - a Sales order ready to create, then (B2) Approve offer on an issued offer and Close as lost after a
 *   rejection, then the offer step once Costing is done (Create draft, Price, Approve pricing, Issue), then Send to
 *   Technical Office, then Send to Costing;
 * - Copy to new version on the current version stays a second step.
 */
export interface SalesSteps {
  primary: SalesStep | null;
  others: SalesStep[];
  /**
   * A line about the offer step instead of (or beside) its button: at Approve pricing, "waiting for a Sales manager"
   * for the owner or whoever priced it, or why the draft is priced again first.
   */
  offerNote: string | null;
}

/**
 * Why the header's offer step is disabled: B3 first (Create draft, Price and Issue are the Sales owner's or a Sales
 * manager's; Approve pricing keeps its own D2 / B4 rule), then an Issue that is not ready.
 */
function offerStepDisabledReason(step: SalesOfferStep, input: SalesStepsInput): string | null {
  if (step !== 'APPROVE' && input.offerOwnerBlocked) return input.offerOwnerBlocked;
  return step === 'ISSUE' && input.offerReady !== true ? 'Not ready to issue yet. The Offer section says why.' : null;
}

/** The offer step the header offers, after the Approve pricing rule (D2): none while waiting, Price for REPRICE. */
function offerStepFor(input: SalesStepsInput): { step: SalesOfferStep | null; note: string | null; waiting: boolean } {
  const step = input.offerStep;
  if (!step || step === 'DONE') return { step: null, note: null, waiting: false };
  if (step !== 'APPROVE') return { step, note: null, waiting: false };
  const view = input.offerApprove?.view ?? 'BUTTON';
  const note = input.offerApprove?.text?.trim() || null;
  if (view === 'WAITING') return { step: null, note, waiting: true };
  if (view === 'REPRICE') return { step: 'PRICE', note, waiting: false };
  return { step, note: null, waiting: false };
}

export function salesQuotationSteps(input: SalesStepsInput): SalesSteps {
  const { flow } = input;
  const copy: SalesStep | null = input.copy.offered
    ? { kind: 'copy', label: SALES_STEP_LABEL.copy, disabledReason: input.copy.blockedReason }
    : null;
  if (!flow.isCurrent) return { primary: copy, others: [], offerNote: null };

  // Back to Costing after a missing BOM or price was added: always a second step, and not once the offer is issued.
  const back: SalesStep[] =
    flow.availableActions.includes('return_to_costing') && input.offerStep !== 'DONE'
      ? [{ kind: 'flow', action: 'return_to_costing', label: SALES_STEP_LABEL.return_to_costing }]
      : [];
  const steps: SalesStep[] = [];
  let offerNote: string | null = null;
  // Waiting for a Sales manager to approve the pricing: the offer is the work, so nothing else takes the primary
  // place (a send stays beside it, never instead of the waiting line).
  let waitingForApproval = false;
  if (input.salesOrder.canCreate) {
    steps.push({ kind: 'sales_order', label: input.salesOrder.label, disabledReason: input.salesOrder.blockedReason ?? null });
  }
  // B2: the offer is issued and waits for the customer: Sales records the reply, or closes a rejected one.
  if (input.customerReply?.canRecord) steps.push({ kind: 'customer_reply', label: customerReplyLabel(input.customerReply.vipCustomer) });
  if (input.customerReply?.canCloseAsLost) steps.push({ kind: 'close_lost', label: CLOSE_AS_LOST_LABEL });
  if (flow.stage === 'SALES' && salesCostingDone(flow)) {
    const { step, note, waiting } = offerStepFor(input);
    offerNote = note;
    waitingForApproval = waiting;
    if (step) {
      steps.push({
        kind: 'offer',
        step,
        label: SALES_STEP_LABEL[step],
        disabledReason: offerStepDisabledReason(step, input),
      });
    }
  }
  if (flow.stage === 'SALES') {
    // Once Costing is done and Send back to Costing is open, the question step is left out: two buttons with the same words
    // and different results. A question goes in the quotation chat.
    for (const action of SENDS) if (!(back.length && action === 'send_to_costing') && flow.availableActions.includes(action)) steps.push({ kind: 'flow', action, label: SALES_STEP_LABEL[action] });
  }
  if (copy) steps.push(copy);
  if (waitingForApproval && !steps.some((st) => st.kind === 'offer')) return { primary: null, others: [...steps, ...back], offerNote };
  const [primary = null, ...others] = steps;
  // Copy is never the first step on the current version: it is offered beside the work, not instead of it.
  if (primary?.kind === 'copy') return { primary: null, others: [primary, ...others, ...back], offerNote };
  return { primary, others: [...others, ...back], offerNote };
}

/** The offer is priced (waiting for approval, approved or issued): its total is shown in the page header. */
export function salesOfferPriced(step: QuotationNextStep | null | undefined): boolean {
  return step === 'APPROVE' || step === 'ISSUE' || step === 'DONE';
}

/** A stable key for a step (button keys and test ids). */
export function salesStepKey(step: SalesStep): string {
  if (step.kind === 'flow') return step.action;
  if (step.kind === 'offer') return `offer-${step.step.toLowerCase()}`;
  return step.kind;
}

/** A step on the path, as the flow detail lists it. */
export interface SalesFlowEvent {
  id: string;
  versionNo: number;
  action: string;
  actionLabel: string;
  department: string;
  actorName: string | null;
  comment: string | null;
  answer: string | null;
  createdAt: string;
}

const ANSWERING_DEPARTMENTS = new Set(['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING']);

/**
 * What the Technical Office, Procurement and Costing told Sales: their steps that carry a comment or an answer
 * (a return, a rejection, a release note, a Costing reply, Costing done), newest first.
 */
export function departmentAnswers<T extends SalesFlowEvent>(events: readonly T[]): T[] {
  return events
    .filter((e) => ANSWERING_DEPARTMENTS.has(e.department) && Boolean((e.comment && e.comment.trim()) || e.answer))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** The Technical Office's result on this version, as the page states it (with or without a comment). */
export type TechnicalOfficeResultState = 'not_sent' | 'with_technical_office' | 'released' | 'returned' | 'rejected' | 'replaced';
/** Costing's result on this version. */
export type CostingResultState = 'not_yet' | 'at_costing' | 'question' | 'done' | 'replaced' | 'replaced_at_costing';

export interface SalesPathResult<S extends string> {
  state: S;
  label: string;
  /** Who took the step that gave this result ("Released by", "Sent by" ...), and when (null while nobody has). */
  byVerb: string;
  by: string | null;
  at: string | null;
  comment: string | null;
}

export interface SalesPathResults {
  technicalOffice: SalesPathResult<TechnicalOfficeResultState>;
  costing: SalesPathResult<CostingResultState>;
}

const TO_RESULT_ACTION: Partial<Record<string, TechnicalOfficeResultState>> = {
  release: 'released',
  return_to_sales: 'returned',
  reject: 'rejected',
};
const TO_RESULT_STATUS: Partial<Record<string, TechnicalOfficeResultState>> = {
  RELEASED: 'released',
  RETURNED_TO_SALES: 'returned',
  REJECTED: 'rejected',
};
const TO_RESULT_LABEL: Record<TechnicalOfficeResultState, string> = {
  not_sent: 'Not sent to the Technical Office yet',
  with_technical_office: 'With the Technical Office',
  released: 'Released',
  returned: 'Returned to Sales',
  rejected: 'Rejected',
  replaced: 'Replaced by a new version',
};
const COSTING_RESULT_LABEL: Record<CostingResultState, string> = {
  not_yet: 'Not at Costing yet',
  at_costing: 'At Costing',
  question: 'Question with Costing',
  done: 'Costing done',
  replaced: 'Replaced by a new version',
  replaced_at_costing: 'Replaced while at Costing',
};

function newestOf<T extends SalesFlowEvent>(events: readonly T[], test: (e: T) => boolean): T | null {
  let found: T | null = null;
  for (const e of events) if (test(e) && (!found || e.createdAt > found.createdAt)) found = e;
  return found;
}

const BY_VERB: Record<TechnicalOfficeResultState | CostingResultState, string> = {
  not_sent: '',
  with_technical_office: 'Sent by',
  released: 'Released by',
  returned: 'Returned by',
  rejected: 'Rejected by',
  not_yet: '',
  at_costing: 'Released to Costing by',
  question: 'Asked by',
  done: 'Done by',
  replaced: 'Replaced by',
  replaced_at_costing: 'Replaced by',
};

function resultOf<S extends TechnicalOfficeResultState | CostingResultState>(state: S, label: string, event: SalesFlowEvent | null): SalesPathResult<S> {
  return { state, label, byVerb: BY_VERB[state], by: event ? event.actorName ?? 'System' : null, at: event?.createdAt ?? null, comment: event?.comment?.trim() || null };
}

/** The version had been with Costing: released to it, a question sent to it, or Costing answered or finished it. */
function reachedCosting(flow: { stage: string; toStatus: string }, events: readonly SalesFlowEvent[]): boolean {
  if (flow.toStatus === 'RELEASED' || flow.stage === 'COSTING' || flow.stage === 'COSTING_QUESTION') return true;
  return events.some((e) => e.action === 'release' || e.action === 'send_to_costing' || e.action === 'costing_reply' || e.action === 'costing_complete');
}

/**
 * The results the Sales page states on its Technical Office & Costing section, from the version's place on the path
 * and its steps: the Technical Office's (released, returned or rejected, by whom and when) and Costing's (at
 * Costing, a question with Costing, or done, by whom and when). Shown whether or not a comment was given.
 * A version closed by a new version (CLOSED, not rejected), or an older version still marked at a stage, keeps the
 * results it got; what was still open says it was replaced (by whom and when: the step that made the new version, when
 * there is one). Costing says replaced only when the version had reached Costing; otherwise it was not at Costing yet.
 */
export function salesPathResults(flow: SalesFlowState & { versionNo: number; events: readonly SalesFlowEvent[] }): SalesPathResults {
  const events = flow.events.filter((e) => e.versionNo === flow.versionNo);
  // Closed by a new version (not rejected), or an older version still marked at a stage: a new version replaced it.
  const replaced = (flow.stage === 'CLOSED' && flow.toStatus !== 'REJECTED') || (!flow.isCurrent && flow.stage !== 'CLOSED');
  const replacedEvent = replaced ? newestOf(events, (e) => e.action === 'new_version') : null;
  const toResult = TO_RESULT_STATUS[flow.toStatus];
  const toState: TechnicalOfficeResultState =
    toResult ?? (replaced ? 'replaced' : flow.toStatus === 'NOT_SENT' ? 'not_sent' : 'with_technical_office');
  const toEvent =
    toState === 'not_sent'
      ? null
      : toState === 'replaced'
        ? replacedEvent
        : toState === 'with_technical_office'
          ? newestOf(events, (e) => e.action === 'send_to_technical_office')
          : newestOf(events, (e) => TO_RESULT_ACTION[e.action] === toState);
  const technicalOffice = resultOf(toState, TO_RESULT_LABEL[toState], toEvent);

  let costingState: CostingResultState = 'not_yet';
  let costingEvent: SalesFlowEvent | null = null;
  const costingDone = newestOf(events, (e) => e.action === 'costing_complete');
  if (flow.stage === 'COSTING_QUESTION' && !replaced) {
    // A question with Costing, from any place with Sales (not sent, returned, or back from Costing).
    costingState = 'question';
    costingEvent = newestOf(events, (e) => e.action === 'send_to_costing');
  } else if (flow.toStatus === 'RELEASED' && flow.stage === 'COSTING' && !replaced) {
    costingState = 'at_costing';
    costingEvent = newestOf(events, (e) => e.action === 'release');
  } else if (flow.toStatus === 'RELEASED' && costingDone) {
    costingState = 'done';
    costingEvent = costingDone;
  } else if (replaced && flow.toStatus === 'RELEASED') {
    costingState = 'replaced_at_costing';
    costingEvent = replacedEvent;
  } else if (replaced && reachedCosting(flow, events)) {
    // It had been with Costing (a question) before the new version: Costing's part was replaced too.
    costingState = 'replaced';
    costingEvent = replacedEvent;
  }
  return { technicalOffice, costing: resultOf(costingState, COSTING_RESULT_LABEL[costingState], costingEvent) };
}
