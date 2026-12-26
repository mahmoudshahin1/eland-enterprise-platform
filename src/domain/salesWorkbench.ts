/**
 * Sales workbench rules (pure): the state of an inquiry in the Sales stage and which actions its lock allows.
 * The server enforces the same rules; the UI uses them to decide which buttons to offer.
 */

export type SalesWorkbenchState =
  | 'READY_FOR_SALES'
  | 'IN_PROGRESS'
  | 'QUOTED'
  | 'WON'
  | 'LOST'
  | 'RETURNED'
  /** The customer replaced this version with a new one: the request is closed and read-only for Sales. */
  | 'CANCELLED_BY_CUSTOMER';

export const SALES_WORKBENCH_STATE_LABEL: Record<SalesWorkbenchState, string> = {
  READY_FOR_SALES: 'Ready for Sales',
  IN_PROGRESS: 'In Progress',
  QUOTED: 'Quoted',
  WON: 'Won',
  LOST: 'Lost',
  RETURNED: 'Returned',
  CANCELLED_BY_CUSTOMER: 'Cancelled by the customer',
};

/** salesOutcome written when the customer replaces a version that Sales holds (see copyInquiryToNewVersion). */
export const SALES_OUTCOME_CANCELLED_BY_CUSTOMER = 'CANCELLED_BY_CUSTOMER';

export interface SalesStateInput {
  salesOutcome: string | null | undefined;
  assigneeUserId: string | null | undefined;
  /** Status of the latest live (not superseded / cancelled) quotation, null when none exists. */
  quotationStatus: string | null | undefined;
}

/** Outcome first, then the customer's decision on the quotation, then quotation issue, then the assignment. */
export function deriveSalesState(input: SalesStateInput): SalesWorkbenchState {
  const outcome = String(input.salesOutcome || '').toUpperCase();
  if (outcome === 'WON') return 'WON';
  if (outcome === 'LOST') return 'LOST';
  if (outcome === 'RETURNED') return 'RETURNED';
  if (outcome === SALES_OUTCOME_CANCELLED_BY_CUSTOMER) return 'CANCELLED_BY_CUSTOMER';
  const quotation = String(input.quotationStatus || '').toUpperCase();
  if (quotation === 'ACCEPTED') return 'WON';
  if (quotation === 'REJECTED') return 'LOST';
  if (quotation === 'SUBMITTED') return 'QUOTED';
  return input.assigneeUserId ? 'IN_PROGRESS' : 'READY_FOR_SALES';
}

export const isOpenSalesState = (state: SalesWorkbenchState): boolean =>
  state === 'READY_FOR_SALES' || state === 'IN_PROGRESS' || state === 'QUOTED';

export interface SalesActor {
  userId: string;
  /** Sales manager or system administrator. */
  isManager: boolean;
}

export interface SalesActionFlags {
  canAssign: boolean;
  canTake: boolean;
  canRelease: boolean;
  canMarkWon: boolean;
  canMarkLost: boolean;
  canReturnToCosting: boolean;
  canReturnToTechnicalOffice: boolean;
}

/** The assigned Sales user, or a Sales manager / system administrator (SalesActor.isManager). */
export function isSalesHolderOrManager(assigneeUserId: string | null, actor: SalesActor): boolean {
  return actor.isManager || (assigneeUserId != null && assigneeUserId === actor.userId);
}

/** The refusal for a Sales step that only the request's holder or a Sales manager may take. */
export const SALES_HOLDER_OR_MANAGER_MESSAGE = 'Only the assigned Sales user or a Sales manager can do this.';

/**
 * B2 review: who may use the custom cable drawer's Return to Costing / Return to Technical Office. The workbench's
 * holder-or-manager rule (isSalesHolderOrManager); on an inquiry nobody holds, also a Sales rep whose Sales team owns
 * the inquiry's customer (the reps the workbench's loadVisible shows it to by ownership). A rep of another team, or a
 * rep on an inquiry someone else holds, is refused.
 */
export function salesMayReturnCustomCable(assigneeUserId: string | null, actor: SalesActor, ownsCustomer: boolean): boolean {
  if (isSalesHolderOrManager(assigneeUserId, actor)) return true;
  return assigneeUserId == null && ownsCustomer;
}

/**
 * rc7: Take is for Sales reps only; the manager assigns or acts directly without taking.
 * Assign / Take exist only while nobody holds the request. Everything else needs the holder or a manager;
 * "Return to Technical Office" additionally needs a custom cable (TCR) line on the inquiry.
 */
export function salesActionsFor(
  state: SalesWorkbenchState,
  assigneeUserId: string | null,
  actor: SalesActor,
  hasTechnicalOfficeLines: boolean
): SalesActionFlags {
  const open = isOpenSalesState(state);
  const unassigned = assigneeUserId == null;
  const holderOrManager = isSalesHolderOrManager(assigneeUserId, actor);
  const actsOnIt = open && (unassigned ? actor.isManager : holderOrManager);
  // rc7: the Sales manager never takes — they assign to a rep or work the request directly (won / lost / returns).
  return {
    canAssign: open && unassigned && actor.isManager,
    canTake: open && unassigned && !actor.isManager,
    canRelease: open && !unassigned && holderOrManager,
    canMarkWon: open && (actor.isManager || (!unassigned && holderOrManager)),
    canMarkLost: open && (actor.isManager || (!unassigned && holderOrManager)),
    canReturnToCosting: actsOnIt,
    canReturnToTechnicalOffice: actsOnIt && hasTechnicalOfficeLines,
  };
}

/**
 * An ordinary customer's request goes to the Technical Office and gets its offer on the quotation page (SalesQuotationPage), as a
 * quotation Sales made: here Sales takes or assigns it and opens it. Until it is sent on, Sales may still close it as lost.
 */
export function salesActionsOnPath(actions: SalesActionFlags, sentToTechnicalOffice: boolean): SalesActionFlags {
  return { ...actions, canMarkWon: false, canReturnToCosting: false, canReturnToTechnicalOffice: false, canMarkLost: actions.canMarkLost && !sentToTechnicalOffice };
}

export const SALES_WORKS_ON_QUOTATION_PAGE = 'Do this on the quotation: open it and follow its next step.';

export type SalesAction = 'assign' | 'take' | 'release' | 'mark_won' | 'mark_lost' | 'return_to_costing' | 'return_to_technical_office';

export const SALES_ACTION_REASON_REQUIRED: readonly SalesAction[] = ['mark_lost', 'return_to_costing', 'return_to_technical_office'];

const FLAG_FOR_ACTION: Record<SalesAction, keyof SalesActionFlags> = {
  assign: 'canAssign',
  take: 'canTake',
  release: 'canRelease',
  mark_won: 'canMarkWon',
  mark_lost: 'canMarkLost',
  return_to_costing: 'canReturnToCosting',
  return_to_technical_office: 'canReturnToTechnicalOffice',
};

export type SalesActionCheck = { ok: true } | { ok: false; code: 'CONFLICT' | 'FORBIDDEN' | 'VALIDATION_FAILED'; message: string };

export const SALES_ASSIGN_CONFLICT_MESSAGE = 'Request is already assigned. Release it first.';

/** Single decision point used by the service: lock conflicts are CONFLICT (409), the rest are rights or input errors. */
export function checkSalesAction(
  action: SalesAction,
  state: SalesWorkbenchState,
  assigneeUserId: string | null,
  actor: SalesActor,
  hasTechnicalOfficeLines: boolean,
  input: { reason?: string; assigneeUserId?: string } = {}
): SalesActionCheck {
  if (!isOpenSalesState(state)) return { ok: false, code: 'CONFLICT', message: 'This request is already closed in Sales.' };
  if ((action === 'assign' || action === 'take') && assigneeUserId != null) {
    return { ok: false, code: 'CONFLICT', message: SALES_ASSIGN_CONFLICT_MESSAGE };
  }
  if (action === 'assign' && !(input.assigneeUserId || '').trim()) {
    return { ok: false, code: 'VALIDATION_FAILED', message: 'Choose a Sales user to assign.' };
  }
  if (action === 'return_to_technical_office' && !hasTechnicalOfficeLines) {
    return { ok: false, code: 'VALIDATION_FAILED', message: 'This inquiry has no custom cable lines to return to the Technical Office.' };
  }
  if (!salesActionsFor(state, assigneeUserId, actor, hasTechnicalOfficeLines)[FLAG_FOR_ACTION[action]]) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: action === 'assign' ? 'Only a Sales manager can assign a request.' : SALES_HOLDER_OR_MANAGER_MESSAGE,
    };
  }
  if (SALES_ACTION_REASON_REQUIRED.includes(action) && !(input.reason || '').trim()) {
    return { ok: false, code: 'VALIDATION_FAILED', message: 'A reason is required.' };
  }
  return { ok: true };
}
