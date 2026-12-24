/**
 * Custom cable request workflow (Customer → Technical Office → Costing → Sales → Customer).
 *
 * Pure state machine with role guards. Adapted (logic only) from the legacy TCR flow, with these
 * deliberate differences from CostSheet:
 * - take records a holder; only the holder (or a manager/admin) may continue the request;
 * - reject and approve are never possible without being the holder / an approver;
 * - approval of the created cable is restricted to the Technical Office manager or a system administrator;
 * - the legacy senior `costing_approval` stage is skipped for VIP requests (and requests created before the
 *   org phase, processCode null): Costing completes straight to Sales. STANDARD requests completed by a
 *   Costing user stop in COSTING_APPROVAL until a Costing manager approves; a Costing manager (or
 *   administrator) completing a STANDARD request goes straight to Sales (no self-approval deadlock).
 */

export type CustomCableState =
  | 'SUBMITTED_TO_TO'
  | 'TO_IN_REVIEW'
  | 'CABLE_CREATED'
  | 'COSTING_IN_PROGRESS'
  | 'COSTING_APPROVAL'
  | 'SALES_READY'
  | 'CUSTOMER_NOTIFIED'
  | 'CUSTOMER_APPROVED'
  | 'RETURNED_TO_TO'
  | 'REJECTED'
  /** Withdrawn by the customer while still with the Technical Office. */
  | 'CANCELLED';

export type CustomCableAction =
  | 'take'
  | 'assign'
  | 'release'
  | 'mark_cable_created'
  | 'approve'
  | 'return_to_engineer'
  | 'reject'
  | 'complete_costing'
  | 'approve_costing'
  | 'return_costing'
  | 'return_to_to'
  | 'notify_customer'
  | 'customer_approve'
  | 'customer_cancel'
  | 'cancel'
  | 'sales_return_to_costing'
  | 'sales_return_to_to';

export type DelegationPolicyMode = 'OPTION_B1' | 'OPTION_B2' | 'OPTION_A';

export interface ServerDelegationAuthContext {
  delegationId: string;
  workOwnerUserId: string;
  delegateUserId: string;
  createdByUserId: string;
  policyMode: DelegationPolicyMode;
}

export type CustomCableNotificationEvent =
  | 'CUSTOMER_TO_TO'
  | 'TO_TO_COSTING'
  | 'COSTING_TO_SALES'
  | 'SALES_TO_CUSTOMER'
  | 'CUSTOMER_APPROVED_TO_SALES'
  | 'TO_REJECTED'
  | 'COSTING_RETURNED_TO_TO'
  | 'COSTING_TO_COSTING_APPROVAL'
  | 'COSTING_APPROVAL_RETURNED'
  | 'TO_ASSIGNED_TO_ENGINEER'
  | 'TO_SUBMITTED_FOR_APPROVAL'
  | 'TO_RETURNED_TO_ENGINEER';

/** What the signed-in user may do; derived from permissions by the caller. */
export interface CustomCableActor {
  userId: string;
  canWorkTechnicalOffice: boolean;
  /**
   * Tech Lead / supervisor / manager / administrator: may take, assign, release and reject. Plain engineers
   * never can; they only work the requests assigned to them.
   */
  canDistributeWork: boolean;
  /** Technical Office manager or system administrator only. */
  canApproveCustomCable: boolean;
  canWorkCosting: boolean;
  canWorkSales: boolean;
  /** Costing manager or system administrator only (STANDARD costing approval). */
  canApproveCosting: boolean;
  /** Customer user: may approve a quotation that has been released to them. */
  canApproveQuotation?: boolean;
  /** Technical Office engineers of the actor's supervised teams (supervisors may assign them work). */
  supervisedEngineerIds?: readonly string[];
}

export interface CustomCableSnapshot {
  state: CustomCableState;
  holderUserId: string | null;
  /** VIP_FAST_TRACK | STANDARD_WORKFLOW snapshotted at submission; null for older requests. */
  processCode?: string | null;
}

/** Only STANDARD requests need the Costing-manager approval (null = created before the org phase). */
export function requiresCostingApproval(processCode: string | null | undefined): boolean {
  return processCode === 'STANDARD_WORKFLOW';
}

export type CustomCableTransitionDenial =
  | 'INVALID_STATE'
  | 'FORBIDDEN'
  | 'NOT_HOLDER'
  | 'NOT_IN_TEAM'
  | 'ASSIGNEE_REQUIRED'
  | 'REASON_REQUIRED';

export type CustomCableTransitionResult =
  | {
      ok: true;
      next: CustomCableSnapshot;
      /** Notification to emit once the transition has been committed. */
      event: CustomCableNotificationEvent | null;
    }
  | { ok: false; code: CustomCableTransitionDenial; message: string };

/** Initial snapshot + event when the customer submits the custom line. */
export function submitCustomCableRequest(): {
  next: CustomCableSnapshot;
  event: CustomCableNotificationEvent;
} {
  return { next: { state: 'SUBMITTED_TO_TO', holderUserId: null }, event: 'CUSTOMER_TO_TO' };
}

const deny = (code: CustomCableTransitionDenial, message: string): CustomCableTransitionResult => ({
  ok: false,
  code,
  message,
});

const ok = (
  state: CustomCableState,
  holderUserId: string | null,
  event: CustomCableNotificationEvent | null
): CustomCableTransitionResult => ({ ok: true, next: { state, holderUserId }, event });

function isHolderOrApprover(actor: CustomCableActor, current: CustomCableSnapshot): boolean {
  return actor.canApproveCustomCable || (actor.canWorkTechnicalOffice && current.holderUserId === actor.userId);
}

function isAuthorizedDelegateForB1(
  actor: CustomCableActor,
  current: CustomCableSnapshot,
  delegation?: ServerDelegationAuthContext | null
): boolean {
  if (!delegation || delegation.policyMode !== 'OPTION_B1') return false;
  if (!actor.canWorkTechnicalOffice) return false;
  if (delegation.delegateUserId !== actor.userId) return false;
  return Boolean(current.holderUserId && delegation.workOwnerUserId === current.holderUserId);
}

export function transitionCustomCable(
  current: CustomCableSnapshot,
  action: CustomCableAction,
  actor: CustomCableActor,
  input: { reason?: string; assigneeUserId?: string } = {},
  delegationContext?: ServerDelegationAuthContext | null
): CustomCableTransitionResult {
  const reason = (input.reason || '').trim();

  switch (action) {
    case 'take': {
      // Gate 4 (Option A): engineers never self-claim from the pool; managers/supervisors assign work.
      return deny('FORBIDDEN', 'Self-claiming requests is disabled; a Technical Office manager or supervisor must assign the request.');
    }
    case 'assign': {
      if (!actor.canDistributeWork) return deny('FORBIDDEN', 'Only a Tech Lead or supervisor can assign a custom cable request.');
      const assignee = (input.assigneeUserId || '').trim();
      if (!assignee) return deny('ASSIGNEE_REQUIRED', 'Choose an engineer to assign.');
      if (current.state !== 'SUBMITTED_TO_TO' && current.state !== 'RETURNED_TO_TO' && current.state !== 'TO_IN_REVIEW') {
        return deny('INVALID_STATE', `A request in state ${current.state} cannot be assigned.`);
      }
      const inTeam = (actor.supervisedEngineerIds || []).includes(assignee);
      if (!actor.canApproveCustomCable && !inTeam) return deny('NOT_IN_TEAM', 'You can only assign engineers of your own team.');
      return ok('TO_IN_REVIEW', assignee, assignee === actor.userId ? null : 'TO_ASSIGNED_TO_ENGINEER');
    }
    case 'release': {
      if (current.state !== 'TO_IN_REVIEW') return deny('INVALID_STATE', 'Only a request in review can be released.');
      if (!actor.canDistributeWork) return deny('FORBIDDEN', 'Only a Tech Lead or supervisor can release a custom cable request.');
      return ok('SUBMITTED_TO_TO', null, null);
    }
    case 'mark_cable_created': {
      // rc7: the manager works directly on an unassigned request (no Take needed; never delegated).
      if ((current.state === 'SUBMITTED_TO_TO' || current.state === 'RETURNED_TO_TO') && current.holderUserId == null && actor.canApproveCustomCable) {
        return ok('CABLE_CREATED', actor.userId, null);
      }
      if (current.state !== 'TO_IN_REVIEW') return deny('INVALID_STATE', 'The cable can only be created while the request is in review.');
      if (!isHolderOrApprover(actor, current) && !isAuthorizedDelegateForB1(actor, current, delegationContext)) {
        return deny('NOT_HOLDER', 'Only the holder, an authorized active delegate, or a Technical Office manager can submit the cable for approval.');
      }
      // Work Owner (current.holderUserId) remains accountable even when submitted via B1 delegation.
      return ok('CABLE_CREATED', current.holderUserId ?? actor.userId, 'TO_SUBMITTED_FOR_APPROVAL');
    }
    case 'approve': {
      if (!actor.canApproveCustomCable) {
        return deny('FORBIDDEN', 'Only the Technical Office manager or a system administrator can approve a custom cable.');
      }
      if (current.state !== 'CABLE_CREATED') return deny('INVALID_STATE', 'Only a created cable awaiting approval can be approved.');
      return ok('COSTING_IN_PROGRESS', null, 'TO_TO_COSTING');
    }
    case 'return_to_engineer': {
      if (!actor.canApproveCustomCable) {
        return deny('FORBIDDEN', 'Only the Technical Office manager or a system administrator can return a cable to the engineer.');
      }
      if (current.state !== 'CABLE_CREATED') return deny('INVALID_STATE', 'Only a cable awaiting approval can be returned to the engineer.');
      if (!current.holderUserId) return deny('ASSIGNEE_REQUIRED', 'This cable has no engineer to return it to; assign it instead.');
      if (!reason) return deny('REASON_REQUIRED', 'A reason is required to return the cable to the engineer.');
      return ok('TO_IN_REVIEW', current.holderUserId, 'TO_RETURNED_TO_ENGINEER');
    }
    case 'reject': {
      // Rejection closes the customer line for good: Technical Office manager (Tech Lead) or administrator only.
      if (current.state !== 'SUBMITTED_TO_TO' && current.state !== 'TO_IN_REVIEW' && current.state !== 'CABLE_CREATED') {
        return deny('INVALID_STATE', `A request in state ${current.state} cannot be rejected.`);
      }
      if (!actor.canApproveCustomCable) {
        return deny('FORBIDDEN', 'Only the Technical Office manager or a system administrator can reject a custom cable request.');
      }
      if (!reason) return deny('REASON_REQUIRED', 'A rejection reason is required.');
      return ok('REJECTED', null, 'TO_REJECTED');
    }
    case 'complete_costing': {
      if (!actor.canWorkCosting) return deny('FORBIDDEN', 'Only Costing users can complete costing.');
      if (current.state !== 'COSTING_IN_PROGRESS') return deny('INVALID_STATE', 'Costing can only be completed while the request is in costing.');
      // A Costing manager (or administrator) completing a STANDARD request is the approver: no self-approval hop.
      if (requiresCostingApproval(current.processCode) && !actor.canApproveCosting) {
        return ok('COSTING_APPROVAL', null, 'COSTING_TO_COSTING_APPROVAL');
      }
      return ok('SALES_READY', null, 'COSTING_TO_SALES');
    }
    case 'approve_costing': {
      if (!actor.canApproveCosting) return deny('FORBIDDEN', 'Only the Costing manager or a system administrator can approve costing.');
      if (current.state !== 'COSTING_APPROVAL') return deny('INVALID_STATE', 'Only a costing awaiting approval can be approved.');
      return ok('SALES_READY', null, 'COSTING_TO_SALES');
    }
    case 'return_costing': {
      if (!actor.canApproveCosting) return deny('FORBIDDEN', 'Only the Costing manager or a system administrator can return costing.');
      if (current.state !== 'COSTING_APPROVAL') return deny('INVALID_STATE', 'Only a costing awaiting approval can be returned.');
      if (!reason) return deny('REASON_REQUIRED', 'A reason is required to return costing to the Costing team.');
      return ok('COSTING_IN_PROGRESS', null, 'COSTING_APPROVAL_RETURNED');
    }
    case 'return_to_to': {
      if (!actor.canWorkCosting) return deny('FORBIDDEN', 'Only Costing users can return a request to the Technical Office.');
      if (current.state !== 'COSTING_IN_PROGRESS') return deny('INVALID_STATE', 'Only a request in costing can be returned.');
      if (!reason) return deny('REASON_REQUIRED', 'A reason is required to return the request to the Technical Office.');
      return ok('RETURNED_TO_TO', null, 'COSTING_RETURNED_TO_TO');
    }
    case 'notify_customer': {
      if (!actor.canApproveCustomCable && !actor.canWorkSales) return deny('FORBIDDEN', 'Only the Technical Office Manager can notify the customer.');
      if (current.state !== 'SALES_READY') return deny('INVALID_STATE', 'Only a costed cable can be released to the customer.');
      return ok('CUSTOMER_NOTIFIED', null, 'SALES_TO_CUSTOMER');
    }
    case 'customer_approve': {
      if (!actor.canApproveQuotation) return deny('FORBIDDEN', 'Only the customer can approve their own quotation.');
      if (current.state !== 'CUSTOMER_NOTIFIED') return deny('INVALID_STATE', 'The cable must be in Customer Notified state to approve.');
      return ok('CUSTOMER_APPROVED', null, 'CUSTOMER_APPROVED_TO_SALES');
    }
    case 'customer_cancel': {
      // The customer may withdraw a cable only while it is still with the Technical Office (before costing).
      if (!actor.canApproveQuotation) return deny('FORBIDDEN', 'Only the customer can cancel their own cable request.');
      if (!isWithTechnicalOffice(current.state)) {
        return deny('INVALID_STATE', 'This cable can no longer be cancelled; it has already left the Technical Office.');
      }
      return ok('CANCELLED', null, null);
    }
    case 'cancel': {
      if (!actor.canApproveCustomCable) {
        return deny('FORBIDDEN', 'Only a Technical Office manager or system administrator can cancel a custom cable request.');
      }
      if (!isWithTechnicalOffice(current.state)) {
        return deny('INVALID_STATE', `A request in state ${current.state} cannot be cancelled.`);
      }
      if (!reason) return deny('REASON_REQUIRED', 'A cancellation reason is required.');
      return ok('CANCELLED', null, null);
    }
    case 'sales_return_to_costing':
    case 'sales_return_to_to': {
      if (!actor.canWorkSales) return deny('FORBIDDEN', 'Only Sales users can return a costed request.');
      if (current.state !== 'SALES_READY' && current.state !== 'CUSTOMER_NOTIFIED') {
        return deny('INVALID_STATE', 'Only a request handed to Sales can be returned by Sales.');
      }
      if (!reason) return deny('REASON_REQUIRED', 'A reason is required to return the request.');
      return ok(action === 'sales_return_to_costing' ? 'COSTING_IN_PROGRESS' : 'RETURNED_TO_TO', null, null);
    }
    default: {
      const never: never = action;
      return deny('INVALID_STATE', `Unknown action ${String(never)}.`);
    }
  }
}

/** Customer-facing label for an inquiry line that belongs to a custom cable request. */
export function customCableCustomerStatusLabel(state: CustomCableState): string {
  switch (state) {
    case 'SUBMITTED_TO_TO':
    case 'TO_IN_REVIEW':
    case 'CABLE_CREATED':
    case 'RETURNED_TO_TO':
      return 'Pending Technical Office';
    case 'COSTING_IN_PROGRESS':
    case 'COSTING_APPROVAL':
    case 'SALES_READY':
      return 'In pricing';
    case 'CUSTOMER_NOTIFIED':
      return 'Ready — awaiting your approval';
    case 'CUSTOMER_APPROVED':
      return 'Approved — Sales Order pending';
    case 'REJECTED':
      return 'Rejected';
    case 'CANCELLED':
      return 'Cancelled';
  }
}

/** States in which the request is still with the Technical Office (the customer may still cancel). */
export function isWithTechnicalOffice(state: CustomCableState | string | null | undefined): boolean {
  return state === 'SUBMITTED_TO_TO' || state === 'TO_IN_REVIEW' || state === 'CABLE_CREATED' || state === 'RETURNED_TO_TO';
}

/** True once the custom cable exists as an approved Cable Master (drum optimization may run). */
export function customCableIsApprovedForUse(state: CustomCableState): boolean {
  return state === 'COSTING_IN_PROGRESS' || state === 'COSTING_APPROVAL' || state === 'SALES_READY' || state === 'CUSTOMER_NOTIFIED';
}

/**
 * A custom line still with the Technical Office: it has a request but no cable yet. Calculation and the current
 * quotation version leave it out; once approved and costed it joins the next version ("revise quotation").
 */
export function isLineAwaitingTechnicalOffice(line: {
  status?: string | null;
  materialNumber?: string | null;
  technicalOfficeRequestId?: string | null;
}): boolean {
  return line.status === 'TECHNICAL_OFFICE_REQUIRED' && !line.materialNumber && Boolean(line.technicalOfficeRequestId);
}

export const CUSTOM_CABLE_STATES: readonly CustomCableState[] = [
  'SUBMITTED_TO_TO',
  'TO_IN_REVIEW',
  'CABLE_CREATED',
  'COSTING_IN_PROGRESS',
  'COSTING_APPROVAL',
  'SALES_READY',
  'CUSTOMER_NOTIFIED',
  'CUSTOMER_APPROVED',
  'RETURNED_TO_TO',
  'REJECTED',
  'CANCELLED',
];

export function isCustomCableState(value: unknown): value is CustomCableState {
  return typeof value === 'string' && (CUSTOM_CABLE_STATES as readonly string[]).includes(value);
}

export interface CustomCableActorSource {
  id?: string;
  userType?: string;
  role?: string;
  roles?: string[];
  permissions?: Record<string, boolean>;
}

const TECHNICAL_OFFICE_ROLES = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER'];
const APPROVER_ROLES = ['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR'];
const COSTING_ROLES = ['COSTING_USER', 'COSTING_MANAGER'];
const SALES_ROLES = ['SALES_REPRESENTATIVE', 'SALES_MANAGER'];
const COSTING_APPROVER_ROLES = ['COSTING_MANAGER', 'SYSTEM_ADMINISTRATOR'];

/**
 * Derives workflow capabilities from the signed-in user. Customers can do nothing in this machine.
 * Approval is only ever granted by role (Technical Office manager / system administrator) — a
 * legacy module flag never grants it. Work capabilities also honour the legacy module flags used by
 * demo accounts that carry no role codes.
 */
export function customCableActorFrom(source: CustomCableActorSource): CustomCableActor {
  const userId = source.id || '';
  if (source.userType === 'customer') {
    return { userId, canWorkTechnicalOffice: false, canDistributeWork: false, canApproveCustomCable: false, canWorkCosting: false, canWorkSales: false, canApproveCosting: false, canApproveQuotation: true };
  }
  const roles = new Set(
    [...(source.roles || []), source.role || ''].map((r) => String(r).trim().toUpperCase()).filter(Boolean)
  );
  const hasRole = (codes: string[]) => codes.some((code) => roles.has(code));
  const isAdmin = roles.has('SYSTEM_ADMINISTRATOR');
  const flags = source.permissions || {};
  const canWorkTechnicalOffice = hasRole(TECHNICAL_OFFICE_ROLES) || isAdmin || flags.technicalOffice === true;
  return {
    userId,
    canWorkTechnicalOffice,
    // Engineers are handed work, never distributors; supervisors are promoted by the server from their team position.
    canDistributeWork: hasRole(APPROVER_ROLES) || (canWorkTechnicalOffice && !roles.has('TECHNICAL_OFFICE_ENGINEER')),
    canApproveCustomCable: hasRole(APPROVER_ROLES),
    canWorkCosting: hasRole(COSTING_ROLES) || flags.costingPricing === true,
    canWorkSales: hasRole(SALES_ROLES) || flags.salesQuotations === true,
    canApproveCosting: hasRole(COSTING_APPROVER_ROLES),
  };
}

/** Keeps the existing TCR vocabulary in sync so the legacy Technical Office queue still shows these requests. */
export function tcrStatusForCustomCableState(state: CustomCableState): { canonical: string; display: string } {
  switch (state) {
    case 'SUBMITTED_TO_TO':
      return { canonical: 'SUBMITTED', display: 'Submitted' };
    case 'TO_IN_REVIEW':
    case 'CABLE_CREATED':
    case 'RETURNED_TO_TO':
      return { canonical: 'UNDER_REVIEW', display: 'Under Technical Review' };
    case 'COSTING_IN_PROGRESS':
      return { canonical: 'APPROVED', display: 'Approved' };
    case 'COSTING_APPROVAL':
      return { canonical: 'APPROVED', display: 'Awaiting Costing Approval' };
    case 'SALES_READY':
    case 'CUSTOMER_NOTIFIED':
      return { canonical: 'IMPLEMENTED', display: 'Released' };
    case 'CUSTOMER_APPROVED':
      return { canonical: 'IMPLEMENTED', display: 'Approved by customer' };
    case 'REJECTED':
      return { canonical: 'REJECTED', display: 'Rejected' };
    case 'CANCELLED':
      return { canonical: 'CANCELLED', display: 'Cancelled by customer' };
  }
}
