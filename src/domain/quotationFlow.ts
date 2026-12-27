/**
 * Technical Office path for Sales quotations (pure, no database).
 *
 * One quotation version moves Sales → Technical Office → (Procurement) → Costing → Sales.
 * This module holds the stages, who may take each step, and how the counters are worked out:
 * working days are Sunday to Thursday in Cairo time, and the Technical Office counter leaves out
 * the time on hold, at Procurement and back with Sales. It restarts each time Sales sends the
 * quotation to the Technical Office again.
 */

export type QuotationMarketRegion = 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA';
export type QuotationPriority = 'NORMAL' | 'URGENT';

export const MARKET_REGIONS: readonly QuotationMarketRegion[] = ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA'];
export const PRIORITIES: readonly QuotationPriority[] = ['NORMAL', 'URGENT'];

export type FlowStage = 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'COSTING_QUESTION' | 'CLOSED';
export type FlowToStatus =
  | 'NOT_SENT'
  | 'IN_BOX'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'AT_PROCUREMENT'
  | 'RETURNED_TO_SALES'
  | 'RELEASED'
  | 'REJECTED';

export type FlowAction =
  | 'send_to_technical_office'
  | 'send_to_costing'
  | 'take'
  | 'assign'
  | 'delegate'
  | 'return_to_box'
  | 'hold'
  | 'resume'
  | 'send_to_procurement'
  | 'procurement_reply'
  | 'return_to_sales'
  | 'reject'
  | 'release'
  | 'costing_reply'
  | 'costing_complete'
  | 'return_to_costing'
  | 'costing_return_to_technical_office';

export const FLOW_ACTIONS: readonly FlowAction[] = [
  'send_to_technical_office',
  'send_to_costing',
  'take',
  'assign',
  'delegate',
  'return_to_box',
  'hold',
  'resume',
  'send_to_procurement',
  'procurement_reply',
  'return_to_sales',
  'reject',
  'release',
  'costing_reply',
  'costing_complete',
  'return_to_costing',
  'costing_return_to_technical_office',
];

export type FlowDepartment = 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'PLANNING';

export const REGION_LABEL: Record<QuotationMarketRegion, string> = {
  LOCAL: 'Local',
  EXPORT_EUROPE: 'Export Europe',
  EXPORT_AFRICA: 'Export Africa',
};

export const STAGE_LABEL: Record<FlowStage, string> = {
  SALES: 'With Sales',
  TECHNICAL_OFFICE: 'Technical Office',
  PROCUREMENT: 'Procurement',
  COSTING: 'Costing',
  COSTING_QUESTION: 'Costing (question from Sales)',
  CLOSED: 'Closed',
};

export const TO_STATUS_LABEL: Record<FlowToStatus, string> = {
  NOT_SENT: 'Not sent',
  IN_BOX: 'In the box',
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  AT_PROCUREMENT: 'At Procurement',
  RETURNED_TO_SALES: 'Returned to Sales',
  RELEASED: 'Released',
  REJECTED: 'Rejected',
};

export const ACTION_LABEL: Record<FlowAction, string> = {
  send_to_technical_office: 'Sent to the Technical Office',
  send_to_costing: 'Question sent to Costing',
  take: 'Taken',
  assign: 'Assigned',
  delegate: 'Delegated',
  return_to_box: 'Returned to the box',
  hold: 'Put on hold',
  resume: 'Resumed',
  send_to_procurement: 'Sent to Procurement',
  procurement_reply: 'Procurement replied',
  return_to_sales: 'Returned to Sales',
  reject: 'Rejected',
  release: 'Released',
  costing_reply: 'Costing replied',
  costing_complete: 'Costing finished',
  return_to_costing: 'Sent back to Costing by Sales',
  costing_return_to_technical_office: 'Returned to the Technical Office by Costing',
};

/** Days the Technical Office has for one round, in working days. */
export const TECHNICAL_OFFICE_DUE_WORKING_DAYS = 3;

export function isMarketRegion(value: unknown): value is QuotationMarketRegion {
  return typeof value === 'string' && (MARKET_REGIONS as readonly string[]).includes(value);
}

export function isPriority(value: unknown): value is QuotationPriority {
  return typeof value === 'string' && (PRIORITIES as readonly string[]).includes(value);
}

export function isFlowAction(value: unknown): value is FlowAction {
  return typeof value === 'string' && (FLOW_ACTIONS as readonly string[]).includes(value);
}

/** The container study is shown by default only for export quotations. */
export function containerStudyShownByDefault(region: QuotationMarketRegion | null | undefined): boolean {
  return region === 'EXPORT_EUROPE' || region === 'EXPORT_AFRICA';
}

// ---------------------------------------------------------------------------------------------
// Who the actor is

export interface FlowActorRoles {
  sales: boolean;
  technicalOffice: boolean;
  technicalOfficeManager: boolean;
  /** The TECHNICAL_OFFICE_MANAGER role itself (an administrator's override does not count). Only this role rejects. */
  technicalOfficeManagerRole: boolean;
  procurement: boolean;
  costing: boolean;
  planning: boolean;
  admin: boolean;
}

function normalizeRole(role: string): string {
  return String(role).trim().toUpperCase().replace(/[\s-]+/g, '_');
}

export function flowActorRoles(actor: { roles?: readonly string[]; role?: string | null }): FlowActorRoles {
  const roles = new Set([...(actor.roles || []), actor.role || ''].map(normalizeRole).filter(Boolean));
  const admin = roles.has('SYSTEM_ADMINISTRATOR');
  const technicalOfficeManager = admin || roles.has('TECHNICAL_OFFICE_MANAGER');
  return {
    admin,
    sales: admin || roles.has('SALES_REPRESENTATIVE') || roles.has('SALES_MANAGER'),
    technicalOfficeManager,
    technicalOfficeManagerRole: roles.has('TECHNICAL_OFFICE_MANAGER'),
    technicalOffice: technicalOfficeManager || roles.has('TECHNICAL_OFFICE_ENGINEER'),
    procurement: admin || roles.has('PROCUREMENT_USER') || roles.has('PROCUREMENT_MANAGER'),
    costing: admin || roles.has('COSTING_USER') || roles.has('COSTING_MANAGER'),
    planning: admin || roles.has('PLANNING_USER'),
  };
}

// ---------------------------------------------------------------------------------------------
// Transitions

export interface FlowState {
  stage: FlowStage;
  toStatus: FlowToStatus;
  holderUserId: string | null;
  lastHolderUserId?: string | null;
  roundNo?: number;
}

export interface FlowActionInput {
  action: FlowAction;
  actorUserId: string;
  roles: FlowActorRoles;
  comment?: string | null;
  /** assign / delegate */
  targetUserId?: string | null;
  /** procurement_reply */
  answer?: 'AVAILABLE' | 'NOT_AVAILABLE' | null;
  /** send_to_technical_office: the engineer who held the earlier round, if still active. Used for a new version only. */
  previousEngineerId?: string | null;
  /** reject: the code of the listed reason (the service checks it against the Admin-kept list). */
  rejectReasonCode?: string | null;
  /**
   * send_to_technical_office: whether the actor is the quotation's Sales owner (assigned to it, sent a version
   * of it, or created its first version). Left out when the caller does not know it.
   */
  salesOwner?: boolean;
  /**
   * assign, by a Section Head (technicalOfficeSectionHead.ts): null when the quotation and the engineer are of the own team, else why not.
   * Left out for everyone else.
   */
  sectionHeadRefusal?: string | null;
}

export const SEND_TO_TECHNICAL_OFFICE_OWNER_ONLY = "Only the quotation's Sales owner sends it to the Technical Office.";

/**
 * Owner decision (17 Dec, item 0): only the quotation's Sales owner sends it to the Technical Office. A Sales
 * manager who is not the owner does not (sending speaks for the owner, and an earlier rule already keeps a
 * manager's send from taking ownership); a system administrator keeps the platform override.
 * Returns the plain reason it is refused, or null.
 */
export function sendToTechnicalOfficeRefusedReason(roles: FlowActorRoles, salesOwner: boolean | undefined): string | null {
  if (!roles.sales) return 'Only Sales sends a quotation to the Technical Office.';
  if (roles.admin || salesOwner === undefined) return null;
  return salesOwner ? null : SEND_TO_TECHNICAL_OFFICE_OWNER_ONLY;
}

export interface FlowTransition {
  department: FlowDepartment;
  next: FlowState;
  /** Whether a new Technical Office round starts (the 3-day counter restarts). */
  startsRound: boolean;
}

export class FlowRuleError extends Error {
  constructor(
    message: string,
    public readonly code: 'FORBIDDEN' | 'INVALID_STATE' | 'REASON_REQUIRED' | 'ASSIGNEE_REQUIRED' | 'VALIDATION_FAILED'
  ) {
    super(message);
    this.name = 'FlowRuleError';
  }
}

function requireComment(input: FlowActionInput, what: string): string {
  const text = String(input.comment ?? '').trim();
  if (!text) throw new FlowRuleError(`${what} needs a comment.`, 'REASON_REQUIRED');
  return text;
}

function requireStage(state: FlowState, stages: FlowStage[], what: string) {
  if (!stages.includes(state.stage)) {
    throw new FlowRuleError(`${what} is not possible while the quotation is ${STAGE_LABEL[state.stage].toLowerCase()}.`, 'INVALID_STATE');
  }
}

function requireStatus(state: FlowState, statuses: FlowToStatus[], what: string) {
  if (!statuses.includes(state.toStatus)) {
    throw new FlowRuleError(`${what} is not possible while the quotation is ${TO_STATUS_LABEL[state.toStatus].toLowerCase()}.`, 'INVALID_STATE');
  }
}

function requireHolder(state: FlowState, input: FlowActionInput, what: string) {
  if (state.holderUserId === input.actorUserId) return;
  if (input.roles.technicalOfficeManager) return;
  if (!state.holderUserId) throw new FlowRuleError(`Take the quotation first. ${what} is for the engineer working on it.`, 'FORBIDDEN');
  throw new FlowRuleError(`${what} is for the engineer working on this quotation.`, 'FORBIDDEN');
}

const TO_ACTIVE: FlowToStatus[] = ['IN_BOX', 'IN_PROGRESS', 'ON_HOLD'];

/**
 * Works out the next state for one step, or throws a FlowRuleError with a plain reason.
 * Release's check that the quotation has cables is done by the caller.
 */
export function planFlowTransition(state: FlowState, input: FlowActionInput): FlowTransition {
  const { roles } = input;
  const round = state.roundNo ?? 0;
  const keep = { lastHolderUserId: state.lastHolderUserId ?? null, roundNo: round };
  switch (input.action) {
    case 'send_to_technical_office': {
      const refused = sendToTechnicalOfficeRefusedReason(roles, input.salesOwner);
      if (refused) throw new FlowRuleError(refused, 'FORBIDDEN');
      requireStage(state, ['SALES'], 'Sending to the Technical Office');
      requireStatus(state, ['NOT_SENT', 'RETURNED_TO_SALES'], 'Sending to the Technical Office');
      // D1: a quotation Sales sends back after Return to Sales lands in the Shared Box, unassigned; the earlier
      // engineer stays in history only. A new version keeps the earlier routing.
      const engineer = state.toStatus === 'RETURNED_TO_SALES' ? null : input.previousEngineerId ?? null;
      return {
        department: 'SALES',
        startsRound: true,
        next: {
          stage: 'TECHNICAL_OFFICE',
          toStatus: engineer ? 'IN_PROGRESS' : 'IN_BOX',
          holderUserId: engineer,
          lastHolderUserId: engineer ?? state.lastHolderUserId ?? null,
          roundNo: round + 1,
        },
      };
    }
    case 'send_to_costing': {
      if (!roles.sales) throw new FlowRuleError('Only Sales sends a question to Costing.', 'FORBIDDEN');
      requireStage(state, ['SALES'], 'Sending a question to Costing');
      requireComment(input, 'A question to Costing');
      return { department: 'SALES', startsRound: false, next: { ...state, ...keep, stage: 'COSTING_QUESTION' } };
    }
    case 'return_to_costing': {
      // After Costing done: a missing BOM or price was added since, so Costing works the cost out again (the caller
      // checks who owns the offer and that it is not issued, and removes its draft).
      if (!roles.sales) throw new FlowRuleError('Only Sales sends a quotation back to Costing.', 'FORBIDDEN');
      requireStage(state, ['SALES'], 'Sending back to Costing');
      requireStatus(state, ['RELEASED'], 'Sending back to Costing');
      requireComment(input, 'Sending back to Costing');
      return { department: 'SALES', startsRound: false, next: { ...state, ...keep, stage: 'COSTING' } };
    }
    case 'costing_reply': {
      if (!roles.costing) throw new FlowRuleError('Only Costing answers a question from Sales.', 'FORBIDDEN');
      requireStage(state, ['COSTING_QUESTION'], 'Answering Sales');
      requireComment(input, 'The answer to Sales');
      return { department: 'COSTING', startsRound: false, next: { ...state, ...keep, stage: 'SALES' } };
    }
    case 'take': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office takes quotations from the box.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Take');
      requireStatus(state, ['IN_BOX'], 'Take');
      if (state.holderUserId) throw new FlowRuleError('Someone already took this quotation. Refresh the box.', 'INVALID_STATE');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        next: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: input.actorUserId, lastHolderUserId: input.actorUserId, roundNo: round },
      };
    }
    case 'assign': {
      // A Section Head assigns the own team's quotations to the own team's engineers; the manager assigns every one.
      if (!roles.technicalOfficeManager) {
        const headOfTeam = roles.technicalOffice && input.sectionHeadRefusal !== undefined;
        if (!headOfTeam) throw new FlowRuleError('Only the Technical Office manager assigns quotations.', 'FORBIDDEN');
        if (input.sectionHeadRefusal) throw new FlowRuleError(input.sectionHeadRefusal, 'FORBIDDEN');
      }
      requireStage(state, ['TECHNICAL_OFFICE'], 'Assign');
      requireStatus(state, TO_ACTIVE, 'Assign');
      if (!input.targetUserId) throw new FlowRuleError('Choose the engineer to assign.', 'ASSIGNEE_REQUIRED');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        next: {
          stage: 'TECHNICAL_OFFICE',
          toStatus: state.toStatus === 'IN_BOX' ? 'IN_PROGRESS' : state.toStatus,
          holderUserId: input.targetUserId,
          lastHolderUserId: input.targetUserId,
          roundNo: round,
        },
      };
    }
    case 'delegate': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office delegates quotations.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Delegate');
      requireStatus(state, ['IN_PROGRESS', 'ON_HOLD'], 'Delegate');
      requireHolder(state, input, 'Delegate');
      if (!input.targetUserId) throw new FlowRuleError('Choose the engineer to delegate to.', 'ASSIGNEE_REQUIRED');
      if (input.targetUserId === state.holderUserId) throw new FlowRuleError('This engineer already holds the quotation.', 'VALIDATION_FAILED');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        next: { ...state, holderUserId: input.targetUserId, lastHolderUserId: input.targetUserId, roundNo: round },
      };
    }
    case 'return_to_box': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office returns quotations to the box.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Return to the box');
      requireStatus(state, ['IN_PROGRESS', 'ON_HOLD'], 'Return to the box');
      requireHolder(state, input, 'Return to the box');
      requireComment(input, 'Returning to the box');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        // Owner decision (17 Dec): the engineer gave it back, so a later round or version is not routed to them.
        next: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, lastHolderUserId: null, roundNo: round },
      };
    }
    case 'hold': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office puts a quotation on hold.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Hold');
      requireStatus(state, ['IN_PROGRESS'], 'Hold');
      requireHolder(state, input, 'Hold');
      requireComment(input, 'Hold');
      return { department: 'TECHNICAL_OFFICE', startsRound: false, next: { ...state, ...keep, toStatus: 'ON_HOLD' } };
    }
    case 'resume': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office resumes a quotation.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Resume');
      requireStatus(state, ['ON_HOLD'], 'Resume');
      requireHolder(state, input, 'Resume');
      return { department: 'TECHNICAL_OFFICE', startsRound: false, next: { ...state, ...keep, toStatus: 'IN_PROGRESS' } };
    }
    case 'send_to_procurement': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office sends a quotation to Procurement.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Sending to Procurement');
      requireStatus(state, ['IN_PROGRESS', 'ON_HOLD'], 'Sending to Procurement');
      requireHolder(state, input, 'Sending to Procurement');
      requireComment(input, 'Sending to Procurement');
      return { department: 'TECHNICAL_OFFICE', startsRound: false, next: { ...state, ...keep, stage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT' } };
    }
    case 'procurement_reply': {
      if (!roles.procurement) throw new FlowRuleError('Only Procurement answers this request.', 'FORBIDDEN');
      requireStage(state, ['PROCUREMENT'], 'Answering');
      if (input.answer !== 'AVAILABLE' && input.answer !== 'NOT_AVAILABLE') {
        throw new FlowRuleError('Choose Available or Not available.', 'VALIDATION_FAILED');
      }
      requireComment(input, 'The answer to the Technical Office');
      return {
        department: 'PROCUREMENT',
        startsRound: false,
        next: { ...state, ...keep, stage: 'TECHNICAL_OFFICE', toStatus: state.holderUserId ? 'IN_PROGRESS' : 'IN_BOX' },
      };
    }
    case 'return_to_sales': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office returns a quotation to Sales.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Return to Sales');
      requireStatus(state, TO_ACTIVE, 'Return to Sales');
      requireHolder(state, input, 'Return to Sales');
      requireComment(input, 'Returning to Sales');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        next: { stage: 'SALES', toStatus: 'RETURNED_TO_SALES', holderUserId: null, lastHolderUserId: state.holderUserId ?? state.lastHolderUserId ?? null, roundNo: round },
      };
    }
    case 'reject': {
      // D1: only the Technical Office manager role rejects, not the holder engineer and not an administrator.
      if (!roles.technicalOfficeManagerRole) throw new FlowRuleError('Only a Technical Office manager rejects a quotation.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Reject');
      requireStatus(state, TO_ACTIVE, 'Reject');
      if (!String(input.rejectReasonCode ?? '').trim()) throw new FlowRuleError('Choose the reason for rejecting.', 'REASON_REQUIRED');
      requireComment(input, 'Rejecting');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        next: { stage: 'CLOSED', toStatus: 'REJECTED', holderUserId: null, lastHolderUserId: state.holderUserId ?? state.lastHolderUserId ?? null, roundNo: round },
      };
    }
    case 'release': {
      if (!roles.technicalOffice) throw new FlowRuleError('Only the Technical Office releases a quotation.', 'FORBIDDEN');
      requireStage(state, ['TECHNICAL_OFFICE'], 'Release');
      requireStatus(state, ['IN_PROGRESS'], 'Release');
      requireHolder(state, input, 'Release');
      return {
        department: 'TECHNICAL_OFFICE',
        startsRound: false,
        next: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null, lastHolderUserId: state.holderUserId ?? state.lastHolderUserId ?? null, roundNo: round },
      };
    }
    case 'costing_return_to_technical_office': {
      if (!roles.costing) throw new FlowRuleError('Only Costing returns a quotation to the Technical Office.', 'FORBIDDEN');
      requireStage(state, ['COSTING'], 'Return to the Technical Office');
      requireComment(input, 'Returning to the Technical Office');
      // D4 / O19: the Technical Office owns it again, in the Shared Box and unassigned; who held it stays in history.
      return {
        department: 'COSTING',
        startsRound: false,
        next: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, lastHolderUserId: state.lastHolderUserId ?? null, roundNo: round },
      };
    }
    case 'costing_complete': {
      if (!roles.costing) throw new FlowRuleError('Only Costing finishes the costing of a quotation.', 'FORBIDDEN');
      requireStage(state, ['COSTING'], 'Finishing the costing');
      return { department: 'COSTING', startsRound: false, next: { ...state, ...keep, stage: 'SALES' } };
    }
  }
}

/** Steps the actor may take now (for the buttons on screen). Release's cable check is separate. */
export function availableFlowActions(
  state: FlowState,
  actorUserId: string,
  roles: FlowActorRoles,
  context: { salesOwner?: boolean; sectionHeadRefusal?: string | null } = {}
): FlowAction[] {
  const probe: Partial<Record<FlowAction, Partial<FlowActionInput>>> = {
    assign: { targetUserId: '__probe__', sectionHeadRefusal: context.sectionHeadRefusal },
    delegate: { targetUserId: '__probe__' },
    reject: { rejectReasonCode: '__probe__' },
    procurement_reply: { answer: 'AVAILABLE' },
    send_to_technical_office: { salesOwner: context.salesOwner },
  };
  return FLOW_ACTIONS.filter((action) => {
    try {
      planFlowTransition(state, { action, actorUserId, roles, comment: 'probe', ...probe[action] });
      return true;
    } catch {
      return false;
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Write lock on the quotation version while it is away from Sales

export interface FlowLockMeta {
  inquiryId: string;
  stage: FlowStage;
  toStatus: FlowToStatus;
  holderUserId: string | null;
  /** True once the version has been sent to the Technical Office at least once. */
  sentOnce: boolean;
}

export const FLOW_LOCK_META_KEY = 'quotationFlowLock';
/** Set when Costing returns a quotation to the Technical Office: Costing's kept work is out of date until Costing done. */
export const FLOW_COSTING_STALE_META_KEY = 'quotationFlowCostingStale';

/**
 * A version on the path that the Technical Office released and Costing finished (Costing done): the path is back
 * with Sales (or Sales has a question with Costing). At stage COSTING the release is not costed yet.
 */
export function flowCostingDone(lock: FlowLockMeta | null): boolean {
  return Boolean(lock && lock.toStatus === 'RELEASED' && lock.stage !== 'COSTING');
}

/**
 * Pricing waits for the Technical Office: a version on the path can be priced (a quotation made from it) only
 * after the Technical Office released it. A V2 configuration quotation (requireCostingDone) also waits for Costing:
 * its offer is priced from the costing Costing done locks, so it is made, priced, approved and issued only after
 * Costing done. Versions never on the path are not affected.
 */
export function flowPricingBlockedReason(lock: FlowLockMeta | null, options: { requireCostingDone?: boolean } = {}): string | null {
  if (!lock) return null;
  if (lock.toStatus !== 'RELEASED') return 'This version is on the Technical Office path and has not been released yet, so it cannot be priced.';
  if (options.requireCostingDone && !flowCostingDone(lock)) return 'Costing has not finished this version yet (Costing done), so it cannot be priced.';
  return null;
}

export function readFlowLockMeta(commercialMetadata: unknown, inquiryId: string | null | undefined): FlowLockMeta | null {
  if (!inquiryId || !commercialMetadata || typeof commercialMetadata !== 'object' || Array.isArray(commercialMetadata)) return null;
  const raw = (commercialMetadata as Record<string, unknown>)[FLOW_LOCK_META_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const lock = raw as Partial<FlowLockMeta>;
  // A copy to a new version carries the metadata; the lock belongs to the version it was written for.
  if (lock.inquiryId !== inquiryId) return null;
  if (!lock.stage || !lock.toStatus) return null;
  return {
    inquiryId: lock.inquiryId,
    stage: lock.stage,
    toStatus: lock.toStatus,
    holderUserId: lock.holderUserId ?? null,
    sentOnce: lock.sentOnce === true,
  };
}

/**
 * Owner decision (17 Dec): on the Technical Office path only Sales makes a new version, and only the
 * quotation's Sales owner or a Sales manager. Returns the plain reason it is refused, or null.
 * `owner` is true when the actor sent, was assigned or created the quotation (any version).
 */
export function copyOnPathRefusedReason(
  actor: { roles?: readonly string[]; role?: string | null } | null | undefined,
  owner: boolean | null
): string | null {
  if (!actor) return 'Only Sales makes a new version of this quotation.';
  const roles = new Set([...(actor.roles || []), actor.role || ''].map(normalizeRole).filter(Boolean));
  if (roles.has('SYSTEM_ADMINISTRATOR') || roles.has('SALES_MANAGER')) return null;
  if (!roles.has('SALES_REPRESENTATIVE')) return 'Only Sales makes a new version of this quotation.';
  // null: ownership is not known here (the screen); the server decides.
  if (owner === false) return "Only the quotation's Sales owner or a Sales manager makes a new version.";
  return null;
}

/** True for a version Sales has already sent to the Technical Office: Sales changes it only in a new version. */
export function isSentOnTechnicalOfficePath(row: { id?: string | null; commercialMetadata?: unknown }): boolean {
  return readFlowLockMeta(row.commercialMetadata, row.id)?.sentOnce === true;
}

export const PLANNING_VIEW_ONLY = 'Planning has view-only access to quotations. It can read and comment, not change them.';

/** A user whose only workflow role is Planning (an administrator keeps the platform override). */
export function isViewOnlyPlanning(roles: FlowActorRoles): boolean {
  return roles.planning && !roles.admin && !roles.sales && !roles.technicalOffice && !roles.procurement && !roles.costing;
}

/**
 * Plain reason a change to the quotation version is refused, or null.
 * - With the Technical Office: only the engineer holding it (or the manager) may change it.
 * - At Procurement, or with a question at Costing: nobody changes it until it comes back.
 * - At Costing after release: Costing does its own work; Sales and the Technical Office wait.
 * - Back with Sales after being sent once: any change is made in a new version.
 */
export function flowWriteLockedReason(
  lock: FlowLockMeta | null,
  actor: { id?: string | null; roles?: readonly string[]; role?: string | null } | null | undefined
): string | null {
  if (!actor) return null;
  const roles = flowActorRoles(actor);
  if (roles.admin) return null;
  // D4: Planning never changes a quotation, at any stage and whether or not the version is on the path.
  if (isViewOnlyPlanning(roles)) return PLANNING_VIEW_ONLY;
  if (!lock) return null;
  switch (lock.stage) {
    case 'TECHNICAL_OFFICE':
      if (roles.technicalOffice && lock.holderUserId && lock.holderUserId === actor.id) return null;
      if (roles.technicalOfficeManager && lock.holderUserId) return null;
      if (roles.technicalOffice) return 'Take the quotation first. It is read-only until you take it.';
      return 'This quotation is with the Technical Office. It is read-only until it comes back to Sales.';
    case 'PROCUREMENT':
      return 'This quotation is waiting for Procurement. It is read-only until Procurement answers.';
    case 'COSTING_QUESTION':
      return 'This quotation is waiting for an answer from Costing. It is read-only until Costing answers.';
    case 'COSTING':
      if (roles.costing) return null;
      return 'This quotation was released to Costing. It is read-only while Costing works on it.';
    case 'CLOSED':
      return 'This quotation was rejected by the Technical Office. Copy it to a new version to change anything.';
    case 'SALES':
      if (lock.sentOnce) return 'This version was already sent to the Technical Office. Copy it to a new version to change anything.';
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Ownership (D4): exactly one department owns the quotation at a time

export interface FlowOwner {
  department: FlowDepartment | null;
  /** Plain name for banners and lists; "Nobody" once the quotation is closed. */
  label: string;
  /** The engineer holding it while the Technical Office owns it. */
  userId?: string | null;
}

/** Owner by stage. Derived, never stored: only a formal transition changes the stage, so only it changes the owner. */
export function flowOwnerOf(state: { stage: FlowStage; holderUserId?: string | null }): FlowOwner {
  switch (state.stage) {
    case 'SALES':
      return { department: 'SALES', label: 'Sales' };
    case 'TECHNICAL_OFFICE':
      return { department: 'TECHNICAL_OFFICE', label: 'Technical Office', userId: state.holderUserId ?? null };
    case 'PROCUREMENT':
      return { department: 'PROCUREMENT', label: 'Procurement' };
    case 'COSTING':
    case 'COSTING_QUESTION':
      return { department: 'COSTING', label: 'Costing' };
    case 'CLOSED':
      return { department: null, label: 'Nobody' };
  }
}

/** The banner a non-owner reads, or null for the owner (or when nobody owns it, which has its own message). */
export function readOnlyBanner(owner: FlowOwner, viewerDepartments: readonly FlowDepartment[]): string | null {
  if (!owner.department) return null;
  return viewerDepartments.includes(owner.department) ? null : `Read only — owned by ${owner.label}`;
}

/** Market classification for Shared Box and Tracking rows. It comes only from the region Sales set; null is never inferred. */
export function regionClassification(region: QuotationMarketRegion | null | undefined): { classification: 'Local' | 'Export' | 'Region not set'; subLabel: 'Europe' | 'Africa' | null } {
  if (region === 'LOCAL') return { classification: 'Local', subLabel: null };
  if (region === 'EXPORT_EUROPE') return { classification: 'Export', subLabel: 'Europe' };
  if (region === 'EXPORT_AFRICA') return { classification: 'Export', subLabel: 'Africa' };
  return { classification: 'Region not set', subLabel: null };
}

// ---------------------------------------------------------------------------------------------
// Counters (working days, Sunday to Thursday, Cairo time)

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CAIRO = 'Africa/Cairo';

const offsetFormatter = new Intl.DateTimeFormat('en-US', { timeZone: CAIRO, timeZoneName: 'shortOffset' });

/**
 * The offset only changes on whole hours (daylight saving), so it is looked up once per UTC hour.
 * Intl formatting costs microseconds per call, and the counters ask once per day of a quotation's
 * life for every row of a list; without this a list of year-old quotations spent most of its time here.
 */
const offsetByHour = new Map<number, number>();
const OFFSET_CACHE_LIMIT = 200_000;

function readCairoOffsetMs(at: Date): number {
  const part = offsetFormatter.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value || 'GMT+2';
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part);
  if (!m) return 2 * HOUR_MS;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * HOUR_MS + Number(m[3] || 0) * 60 * 1000);
}

/** Cairo offset from UTC in ms at that moment (+2h in winter, +3h in summer). */
export function cairoOffsetMs(at: Date): number {
  const hour = Math.floor(at.getTime() / HOUR_MS);
  const cached = offsetByHour.get(hour);
  if (cached !== undefined) return cached;
  const offset = readCairoOffsetMs(at);
  if (offsetByHour.size >= OFFSET_CACHE_LIMIT) offsetByHour.clear();
  offsetByHour.set(hour, offset);
  return offset;
}

/** Cairo weekday (0 = Sunday) from the moment and its Cairo offset: plain arithmetic, no Intl call. */
function cairoWeekday(ms: number, offset: number): number {
  return new Date(ms + offset).getUTCDay();
}

/** Friday and Saturday are the weekend. */
export function isCairoWorkingDay(at: Date): boolean {
  const day = cairoWeekday(at.getTime(), cairoOffsetMs(at));
  return day !== 5 && day !== 6;
}

/** Working milliseconds between two moments: the parts that fall on Sunday to Thursday, Cairo time. */
export function workingMsBetween(from: Date, to: Date): number {
  let cursor = from.getTime();
  const end = to.getTime();
  let total = 0;
  let guard = 0;
  while (cursor < end && guard < 100000) {
    guard += 1;
    const at = new Date(cursor);
    const offset = cairoOffsetMs(at);
    const local = cursor + offset;
    const nextLocalMidnight = Math.floor(local / DAY_MS) * DAY_MS + DAY_MS;
    let boundary = nextLocalMidnight - offset;
    if (boundary <= cursor) boundary = cursor + HOUR_MS;
    const stop = Math.min(boundary, end);
    const weekday = cairoWeekday(cursor, offset);
    if (weekday !== 5 && weekday !== 6) total += stop - cursor;
    cursor = stop;
  }
  return total;
}

export function workingDaysBetween(from: Date, to: Date): number {
  return workingMsBetween(from, to) / DAY_MS;
}

export interface FlowEventLike {
  /** The flow event's id; when present it names the stay a step started (lateState.stayKey). */
  id?: string;
  action: string;
  toStage: string;
  toStatus: string;
  createdAt: Date | string;
  versionNo?: number;
}

export type CounterTone = 'ON_TIME' | 'LATE' | 'DONE' | 'DONE_LATE' | 'PAUSED' | 'NOT_STARTED';

export interface FlowCounters {
  /** Working days since the first version was created (keeps running until the quotation closes). */
  totalWorkingDays: number;
  /** Working days in the current Technical Office round, leaving out hold, Procurement and Sales time. */
  technicalOfficeWorkingDays: number;
  technicalOfficeDueDays: number;
  technicalOfficeTone: CounterTone;
  /** Working days per department over the whole quotation (all versions and rounds). */
  departmentWorkingDays: Record<'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING', number>;
  /** Working days on hold in the current Technical Office round. */
  holdWorkingDays: number;
}

function departmentOfState(stage: string, toStatus: string): 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'HOLD' | null {
  if (stage === 'TECHNICAL_OFFICE') return toStatus === 'ON_HOLD' ? 'HOLD' : 'TECHNICAL_OFFICE';
  if (stage === 'PROCUREMENT') return 'PROCUREMENT';
  if (stage === 'COSTING' || stage === 'COSTING_QUESTION') return 'COSTING';
  if (stage === 'SALES') return 'SALES';
  return null;
}

/**
 * Works out the counters from the path's events, oldest first. `createdAt` is when the first
 * version was created. A quotation that is closed (rejected) stops every counter at its last event.
 */
export function computeFlowCounters(input: { createdAt: Date | string; events: FlowEventLike[]; now: Date }): FlowCounters {
  const { technicalOfficeWorkingMs: _unrounded, ...counters } = computeFlowCountersDetailed(input);
  return counters;
}

/**
 * computeFlowCounters plus the current round's Technical Office working time in milliseconds, not rounded, for
 * rules that compare against a limit (a rounded 1.996 days must not count as 2).
 */
export function computeFlowCountersDetailed(input: { createdAt: Date | string; events: FlowEventLike[]; now: Date }): FlowCounters & { technicalOfficeWorkingMs: number } {
  const events = [...input.events]
    .map((e) => ({ ...e, at: new Date(e.createdAt) }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const created = new Date(input.createdAt);
  const last = events[events.length - 1];
  const closed = last ? last.toStage === 'CLOSED' : false;
  const end = closed && last ? last.at : input.now;

  const dept = { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 };
  // Before the first event the quotation is with Sales.
  let segStart = created;
  let segStage = 'SALES';
  let segStatus = 'NOT_SENT';
  let roundTo = 0;
  let roundHold = 0;
  let roundOpen = false;
  let roundDone = false;
  const addSegment = (from: Date, to: Date, stage: string, status: string) => {
    if (to.getTime() <= from.getTime()) return;
    const ms = workingMsBetween(from, to);
    const d = departmentOfState(stage, status);
    if (d === 'HOLD') {
      if (roundOpen) roundHold += ms;
    } else if (d) {
      dept[d] += ms;
      if (d === 'TECHNICAL_OFFICE' && roundOpen) roundTo += ms;
    }
  };
  for (const e of events) {
    addSegment(segStart, e.at, segStage, segStatus);
    if (e.action === 'send_to_technical_office') {
      roundTo = 0;
      roundHold = 0;
      roundOpen = true;
      roundDone = false;
    }
    if (e.action === 'release' || e.action === 'reject') {
      roundDone = true;
    }
    if (e.action === 'costing_return_to_technical_office') {
      // The Technical Office owns the quotation again: a new round of its own work starts.
      roundTo = 0;
      roundHold = 0;
      roundOpen = true;
      roundDone = false;
    }
    if (e.action === 'return_to_sales' || e.action === 'new_version') {
      roundOpen = false;
    }
    if (roundDone) roundOpen = false;
    segStart = e.at;
    segStage = e.toStage;
    segStatus = e.toStatus;
  }
  addSegment(segStart, end, segStage, segStatus);

  const toDays = roundTo / DAY_MS;
  const due = TECHNICAL_OFFICE_DUE_WORKING_DAYS;
  let tone: CounterTone;
  const everSent = events.some((e) => e.action === 'send_to_technical_office');
  if (!everSent) tone = 'NOT_STARTED';
  else if (roundDone) tone = toDays > due ? 'DONE_LATE' : 'DONE';
  else if (toDays > due) tone = 'LATE';
  else if (segStage !== 'TECHNICAL_OFFICE' || segStatus === 'ON_HOLD') tone = 'PAUSED';
  else tone = 'ON_TIME';

  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    totalWorkingDays: round2(workingMsBetween(created, end) / DAY_MS),
    technicalOfficeWorkingDays: round2(toDays),
    technicalOfficeDueDays: due,
    technicalOfficeTone: tone,
    departmentWorkingDays: {
      SALES: round2(dept.SALES / DAY_MS),
      TECHNICAL_OFFICE: round2(dept.TECHNICAL_OFFICE / DAY_MS),
      PROCUREMENT: round2(dept.PROCUREMENT / DAY_MS),
      COSTING: round2(dept.COSTING / DAY_MS),
    },
    holdWorkingDays: round2(roundHold / DAY_MS),
    technicalOfficeWorkingMs: roundTo,
  };
}

export type CounterDepartment = 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING';

export const COUNTER_DEPARTMENT_LABEL: Record<CounterDepartment, string> = {
  SALES: 'Sales',
  TECHNICAL_OFFICE: 'Technical Office',
  PROCUREMENT: 'Procurement',
  COSTING: 'Costing',
};

export interface DepartmentNowCounter {
  /** The department that has the quotation now; null once it is closed. */
  department: CounterDepartment | null;
  /** Working days since it reached that department this time (hold time left out). */
  workingDays: number;
}

export interface DepartmentNowCounterDetailed extends DepartmentNowCounter {
  /** Clock hours (every hour, weekends included) in that department this time, hold time left out. */
  clockHours: number;
  /** The same working time as workingDays, unrounded in milliseconds: limits compare this (2.996 days is not 3). */
  workingMs: number;
  /** When this stay in the department began (the step that brought the quotation here, or its creation). */
  stayStartedAt: Date | null;
  /** The id (or, without an id, the time) of the step that began this stay; "created" before any step. */
  stayStartKey: string | null;
}

/**
 * The counter of the department the quotation is in now. It starts when the quotation reaches the
 * department and restarts each time it comes back. Time on hold is not counted, like the other counters.
 */
export function currentDepartmentCounter(input: { createdAt: Date | string; events: FlowEventLike[]; now: Date }): DepartmentNowCounter {
  const { clockHours: _hours, workingMs: _ms, stayStartedAt: _startedAt, stayStartKey: _startKey, ...counter } = currentDepartmentCounterDetailed(input);
  return counter;
}

/** currentDepartmentCounter plus the clock hours in the stage (R13-3: hours beside working days; the SLA is unchanged). */
export function currentDepartmentCounterDetailed(input: { createdAt: Date | string; events: FlowEventLike[]; now: Date }): DepartmentNowCounterDetailed {
  const events = [...input.events]
    .map((e) => ({ at: new Date(e.createdAt), toStage: e.toStage, toStatus: e.toStatus, key: e.id ?? new Date(e.createdAt).toISOString() }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const segments: Array<{ from: Date; to: Date; stage: string; status: string; startKey: string }> = [];
  let start = new Date(input.createdAt);
  let stage = 'SALES';
  let status = 'NOT_SENT';
  let startKey = 'created';
  for (const e of events) {
    segments.push({ from: start, to: e.at, stage, status, startKey });
    start = e.at;
    stage = e.toStage;
    status = e.toStatus;
    startKey = e.key;
  }
  segments.push({ from: start, to: input.now, stage, status, startKey });
  const departmentOf = (s: { stage: string; status: string }): CounterDepartment | null => {
    const d = departmentOfState(s.stage, s.status);
    return d === 'HOLD' ? 'TECHNICAL_OFFICE' : d;
  };
  const department = departmentOf(segments[segments.length - 1]);
  if (!department) return { department: null, workingDays: 0, clockHours: 0, workingMs: 0, stayStartedAt: null, stayStartKey: null };
  let ms = 0;
  let clockMs = 0;
  let first = segments.length - 1;
  for (let i = segments.length - 1; i >= 0 && departmentOf(segments[i]) === department; i -= 1) {
    first = i;
    const s = segments[i];
    if (departmentOfState(s.stage, s.status) === 'HOLD' || s.to.getTime() <= s.from.getTime()) continue;
    ms += workingMsBetween(s.from, s.to);
    clockMs += s.to.getTime() - s.from.getTime();
  }
  return {
    department,
    workingDays: Math.round((ms / DAY_MS) * 100) / 100,
    clockHours: Math.round((clockMs / HOUR_MS) * 10) / 10,
    workingMs: ms,
    stayStartedAt: segments[first].from,
    stayStartKey: segments[first].startKey,
  };
}

/** A round counts as "near" the limit once it is within one working day of it. */
export const NEAR_LIMIT_WORKING_DAYS = 1;

/**
 * R13 step 6L: the limit of each department, in working days (Sunday to Thursday, Cairo time), for one stay of the
 * quotation there. All 3 for now; the Technical Office value is the same constant as before.
 */
export const DEPARTMENT_DUE_WORKING_DAYS: Record<CounterDepartment, number> = {
  TECHNICAL_OFFICE: TECHNICAL_OFFICE_DUE_WORKING_DAYS,
  PROCUREMENT: 3,
  COSTING: 3,
  SALES: 3,
};

export interface LateState {
  /** The department that has the quotation now; null once it is closed. */
  department: CounterDepartment | null;
  /** When this stay began; null when there is no running stay (closed). */
  stayStartedAt: Date | null;
  /** One value per stay: the department and the step that began it. A return to the department is a new stay. */
  stayKey: string | null;
  /** Working time of this stay, unrounded (hold time left out, time in the box counted). */
  workingMs: number;
  dueWorkingDays: number;
  /** Past the limit now. */
  late: boolean;
  /** Not late yet, not on hold, and within NEAR_LIMIT_WORKING_DAYS of the limit. */
  closeToLimit: boolean;
}

/**
 * Whether a quotation is late now, the one answer every screen, count and notice reads. It looks at the stay in the
 * department that has the quotation now (restarts each time it comes back; hold left out; time in the Technical
 * Office box counted) and compares the unrounded working milliseconds with that department's limit: exactly the limit
 * is not late, a moment more is.
 *
 * Never late: a draft that was never sent (stage SALES, status NOT_SENT), an issued quotation (`issued`, the caller
 * knows the inquiry), a closed or rejected one (stage CLOSED). Planning is not in the flow and has no limit.
 *
 * It is a live question. The Technical Office round figures (computeFlowCounters: "x of 3", DONE_LATE, on-time %) keep
 * counting the whole round and are what the reports use; a round that spans a Procurement visit can read Late here
 * for a stay that is short while the round is long, or not Late here when the round is long but the stay is new. The
 * screens show this answer, the reports keep the round.
 */
export function lateState(input: { createdAt: Date | string; events: FlowEventLike[]; now: Date; issued: boolean }): LateState {
  const stay = currentDepartmentCounterDetailed(input);
  const dept = stay.department;
  const due = dept ? DEPARTMENT_DUE_WORKING_DAYS[dept] : 0;
  const last = [...input.events].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()).pop();
  const stage = last ? last.toStage : 'SALES';
  const status = last ? last.toStatus : 'NOT_SENT';
  const neverSentDraft = stage === 'SALES' && status === 'NOT_SENT';
  const counts = dept !== null && !input.issued && !neverSentDraft;
  const late = counts && stay.workingMs > due * DAY_MS;
  const onHold = stage === 'TECHNICAL_OFFICE' && status === 'ON_HOLD';
  const closeToLimit = counts && !late && !onHold && stay.workingMs >= (due - NEAR_LIMIT_WORKING_DAYS) * DAY_MS;
  return {
    department: dept,
    stayStartedAt: stay.stayStartedAt,
    stayKey: dept && stay.stayStartKey ? `${dept}:${stay.stayStartKey}` : null,
    workingMs: counts ? stay.workingMs : 0,
    dueWorkingDays: due,
    late,
    closeToLimit,
  };
}

/** Box order: urgent first, then the oldest arrival first. */
export function compareBoxRows(
  a: { priority: QuotationPriority; stageEnteredAt: Date | string },
  b: { priority: QuotationPriority; stageEnteredAt: Date | string }
): number {
  if (a.priority !== b.priority) return a.priority === 'URGENT' ? -1 : 1;
  return new Date(a.stageEnteredAt).getTime() - new Date(b.stageEnteredAt).getTime();
}

/** What happened to an issued offer: the customer's answer, the Sales Order made from it, or a new draft that replaces it. */
export type OfferOutcome = 'ACCEPTED' | 'REJECTED' | 'ORDERED' | 'REVISING' | 'CLARIFICATION';
const OFFER_OUTCOME_LABEL: Readonly<Record<OfferOutcome, string>> = {
  ACCEPTED: 'Offer accepted by the customer',
  REJECTED: 'Offer rejected by the customer',
  ORDERED: 'Sales Order created',
  REVISING: 'With Sales · offer being revised',
  CLARIFICATION: 'Offer issued · the customer asked for clarification',
};

/**
 * Once the quotation is with Sales, the inquiry's commercial status says what happened next: the offer was
 * issued to the customer (QUOTED), or the inquiry was closed or cancelled. Null while none of these.
 */
export function commercialWhereNowLabel(inquiryStatus: string | null | undefined, outcome?: OfferOutcome | null): string | null {
  switch (inquiryStatus) {
    case 'QUOTED':
      return outcome ? OFFER_OUTCOME_LABEL[outcome] : 'Offer issued · waiting for the customer';
    case 'CLOSED':
      return 'Closed';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return null;
  }
}

/** Plain "where is it now" line for lists. With the inquiry's status, a quotation back with Sales shows its offer. */
export function whereNowLabel(state: { stage: FlowStage; toStatus: FlowToStatus }, holderName?: string | null, inquiryStatus?: string | null, outcome?: OfferOutcome | null): string {
  if (state.stage === 'SALES') {
    const commercial = commercialWhereNowLabel(inquiryStatus, outcome);
    if (commercial) return commercial;
  }
  if (state.stage === 'TECHNICAL_OFFICE') {
    if (state.toStatus === 'IN_BOX') return 'Technical Office box';
    if (state.toStatus === 'ON_HOLD') return holderName ? `On hold with ${holderName}` : 'On hold at the Technical Office';
    return holderName ? `Technical Office: ${holderName}` : 'Technical Office';
  }
  if (state.stage === 'SALES') {
    if (state.toStatus === 'RETURNED_TO_SALES') return 'Returned to Sales';
    if (state.toStatus === 'RELEASED') return 'Back with Sales after costing';
    return 'With Sales';
  }
  return STAGE_LABEL[state.stage];
}

/** Where a version is now, read from its own flow lock. A version never sent (no lock of its own) is with Sales. */
export function versionWhereNowLabel(commercialMetadata: unknown, inquiryId: string | null | undefined): string {
  return whereNowLabel(readFlowLockMeta(commercialMetadata, inquiryId) ?? { stage: 'SALES', toStatus: 'NOT_SENT' });
}
