/**
 * The one Sales quotation page (R2): its sections, the section an address or the quotation's state opens on, who
 * gets the page, and the one next step for the signed-in Sales user. The page only renders these answers; the
 * server still decides every step (availableActions, copy access, offer readiness) and checks it again.
 */

/** The V2 offer's next step (the same values as the offer panel's quotationNextStep). */
export type QuotationNextStep = 'CREATE_DRAFT' | 'PRICE' | 'APPROVE' | 'ISSUE' | 'DONE';

export type SalesSection = 'details' | 'lines' | 'technical' | 'offer' | 'drums' | 'versions' | 'workflow';

export const SALES_SECTIONS: ReadonlyArray<{ id: SalesSection; label: string }> = [
  { id: 'details', label: 'Details' },
  { id: 'lines', label: 'Lines' },
  { id: 'technical', label: 'Technical Office & Costing' },
  { id: 'offer', label: 'Offer' },
  { id: 'drums', label: 'Drums & cutting' },
  { id: 'versions', label: 'Versions' },
  { id: 'workflow', label: 'Workflow' },
];

const SECTION_IDS = new Set<string>(SALES_SECTIONS.map((s) => s.id));
const WORKFLOW_TABS = new Set(['workflow', 'workflow_status']);

/**
 * The section an address asks for: ?section=<id>, or the older ?tab=workflow links (notifications, Sales orders)
 * that opened the register on its Workflow tab. Null when the address names none.
 */
export function salesSectionFromSearch(search: string): SalesSection | null {
  const p = new URLSearchParams(search);
  const section = p.get('section');
  if (section && SECTION_IDS.has(section)) return section as SalesSection;
  const tab = p.get('tab');
  if (tab && WORKFLOW_TABS.has(tab)) return 'workflow';
  return null;
}

/** The quotation's state, as the flow detail gives it, that decides the opening section and the next step. */
export interface SalesFlowState {
  isCurrent: boolean;
  stage: string;
  toStatus: string;
  availableActions: readonly string[];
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

/**
 * Who gets the page: a Sales representative or Sales manager. Everyone else (Costing, Finance, an administrator
 * without a Sales role, ...) keeps the register page as it is.
 */
export function isSalesStaff(user: { roles?: readonly string[] | null; role?: string | null } | null | undefined): boolean {
  if (!user) return false;
  const roles = new Set([...(user.roles || []), user.role || ''].map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')));
  return roles.has('SALES_REPRESENTATIVE') || roles.has('SALES_MANAGER');
}

export type SalesFlowSend = 'send_to_technical_office' | 'send_to_costing';
export type SalesOfferStep = Exclude<QuotationNextStep, 'DONE'>;

export type SalesStep =
  | { kind: 'flow'; action: SalesFlowSend; label: string }
  | { kind: 'offer'; step: SalesOfferStep; label: string; disabledReason: string | null }
  | { kind: 'copy'; label: string; disabledReason: string | null }
  | { kind: 'sales_order'; label: string };

export const SALES_STEP_LABEL = {
  send_to_technical_office: 'Send to Technical Office',
  send_to_costing: 'Send to Costing',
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
  /** The Sales order can be created now. */
  salesOrder: { canCreate: boolean; label: string };
}

/**
 * The one next step for the Sales user (the header's primary button) and the other steps open to them now
 * (shown beside it, never again elsewhere on the page):
 * - an older version: Copy to new version;
 * - a Sales order ready to create, then the offer step once Costing is done (Create draft, Price, Approve
 *   pricing, Issue), then Send to Technical Office, then Send to Costing;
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

/** The offer step the header offers, after the Approve pricing rule (D2): none while waiting, Price for REPRICE. */
function offerStepFor(input: SalesStepsInput): { step: SalesOfferStep | null; note: string | null } {
  const step = input.offerStep;
  if (!step || step === 'DONE') return { step: null, note: null };
  if (step !== 'APPROVE') return { step, note: null };
  const view = input.offerApprove?.view ?? 'BUTTON';
  const note = input.offerApprove?.text?.trim() || null;
  if (view === 'WAITING') return { step: null, note };
  if (view === 'REPRICE') return { step: 'PRICE', note };
  return { step, note: null };
}

export function salesQuotationSteps(input: SalesStepsInput): SalesSteps {
  const { flow } = input;
  const copy: SalesStep | null = input.copy.offered
    ? { kind: 'copy', label: SALES_STEP_LABEL.copy, disabledReason: input.copy.blockedReason }
    : null;
  if (!flow.isCurrent) return { primary: copy, others: [], offerNote: null };

  const steps: SalesStep[] = [];
  let offerNote: string | null = null;
  if (input.salesOrder.canCreate) steps.push({ kind: 'sales_order', label: input.salesOrder.label });
  if (flow.stage === 'SALES' && salesCostingDone(flow)) {
    const { step, note } = offerStepFor(input);
    offerNote = note;
    if (step) {
      steps.push({
        kind: 'offer',
        step,
        label: SALES_STEP_LABEL[step],
        disabledReason: step === 'ISSUE' && input.offerReady !== true ? 'Not ready to issue yet. The Offer section says why.' : null,
      });
    }
  }
  if (flow.stage === 'SALES') {
    for (const action of SENDS) if (flow.availableActions.includes(action)) steps.push({ kind: 'flow', action, label: SALES_STEP_LABEL[action] });
  }
  if (copy) steps.push(copy);
  const [primary = null, ...others] = steps;
  // Copy is never the first step on the current version: it is offered beside the work, not instead of it.
  if (primary?.kind === 'copy') return { primary: null, others: [primary, ...others], offerNote };
  return { primary, others, offerNote };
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
