/**
 * Customer-facing lifecycle of a custom cable request (pure, no I/O).
 *
 * The internal state machine (`customCableWorkflow.ts`) has nine states with internal wording. The customer
 * only ever sees four departments in order: Technical Office (TCR) -> Costing -> Sales / Quotation -> Sales
 * Order, and which one currently owns the request. Nothing here may carry internal wording (return reasons,
 * engineer names, costing detail).
 */

import { isCustomCableState, type CustomCableState } from './customCableWorkflow';

export type CustomerCableStepKey = 'technical_office' | 'costing' | 'sales' | 'sales_order';
export type CustomerCableStepStatus = 'done' | 'current' | 'upcoming' | 'rejected';
export type CustomerCableHolder = 'TECHNICAL_OFFICE' | 'COSTING' | 'SALES' | 'SALES_ORDER' | 'CLOSED';

export interface CustomerCableStep {
  key: CustomerCableStepKey;
  label: string;
  status: CustomerCableStepStatus;
}

export interface CustomerCableLifecycleFlags {
  /** A quotation exists for the inquiry (any status). */
  quotationExists: boolean;
  /** The quotation has been issued / submitted to the customer. */
  quotationIssued: boolean;
  quotationAccepted: boolean;
  salesOrderExists: boolean;
}

export interface CustomerCableLifecycle {
  steps: CustomerCableStep[];
  holderDepartment: CustomerCableHolder;
  /** Short customer-worded status line. */
  customerLabel: string;
}

export const NO_LIFECYCLE_FLAGS: CustomerCableLifecycleFlags = {
  quotationExists: false,
  quotationIssued: false,
  quotationAccepted: false,
  salesOrderExists: false,
};

const STEP_KEYS: readonly CustomerCableStepKey[] = ['technical_office', 'costing', 'sales', 'sales_order'];
const STEP_LABELS: Record<CustomerCableStepKey, string> = {
  technical_office: 'Technical Office (TCR)',
  costing: 'Costing',
  sales: 'Sales / Quotation',
  sales_order: 'Sales Order',
};

function build(
  currentIndex: number,
  customerLabel: string,
  holderDepartment: CustomerCableHolder,
  opts: { costingApproval?: boolean; rejected?: boolean } = {}
): CustomerCableLifecycle {
  const steps = STEP_KEYS.map((key, index): CustomerCableStep => {
    let status: CustomerCableStepStatus = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming';
    if (opts.rejected && index === currentIndex) status = 'rejected';
    const label = key === 'costing' && opts.costingApproval ? 'Costing (approval)' : STEP_LABELS[key];
    return { key, label, status };
  });
  return { steps, holderDepartment, customerLabel };
}

/** Maps the internal state (plus quotation / order facts) to the four-step customer stepper. */
export function customerCableLifecycle(
  state: CustomCableState | string | null | undefined,
  flags: CustomerCableLifecycleFlags = NO_LIFECYCLE_FLAGS
): CustomerCableLifecycle {
  if (!isCustomCableState(state)) return build(0, 'Submitted', 'TECHNICAL_OFFICE');
  switch (state) {
    case 'SUBMITTED_TO_TO':
    case 'TO_IN_REVIEW':
    case 'CABLE_CREATED':
    case 'RETURNED_TO_TO':
      // A return to the engineer / from Costing keeps the request with the Technical Office.
      return build(0, 'With Technical Office', 'TECHNICAL_OFFICE');
    case 'COSTING_IN_PROGRESS':
      return build(1, 'With Costing', 'COSTING');
    case 'COSTING_APPROVAL':
      return build(1, 'Costing approval', 'COSTING', { costingApproval: true });
    case 'REJECTED':
      return build(0, 'Could not be accepted', 'CLOSED', { rejected: true });
    case 'CANCELLED':
      return build(0, 'Cancelled', 'CLOSED', { rejected: true });
    case 'SALES_READY':
    case 'CUSTOMER_NOTIFIED':
      if (flags.salesOrderExists) return build(3, 'Sales order created', 'SALES_ORDER');
      if (flags.quotationAccepted) return build(2, 'Quotation accepted, order in preparation', 'SALES');
      if (flags.quotationIssued) return build(2, 'Quotation issued', 'SALES');
      return build(2, flags.quotationExists ? 'Quotation in preparation' : 'With Sales', 'SALES');
  }
}

export type CustomerMessageDepartment = 'TECHNICAL_OFFICE' | 'COSTING' | 'SALES';

export interface DepartmentLeaderTarget {
  /** Leader role codes of the department that currently holds the request. */
  roleCodes: readonly string[];
  /** Org department whose team MANAGER positions are also leaders. */
  orgDepartmentCode: CustomerMessageDepartment;
}

/** Who a customer message goes to: the leader of the department that currently holds the request. */
export function departmentLeaderTarget(holder: CustomerCableHolder): DepartmentLeaderTarget {
  switch (holder) {
    case 'COSTING':
      return { roleCodes: ['COSTING_MANAGER'], orgDepartmentCode: 'COSTING' };
    case 'SALES':
    case 'SALES_ORDER':
      return { roleCodes: ['SALES_MANAGER'], orgDepartmentCode: 'SALES' };
    case 'TECHNICAL_OFFICE':
    case 'CLOSED':
    default:
      // A rejected request was last held by the Technical Office, which answers follow-ups.
      return { roleCodes: ['TECHNICAL_OFFICE_MANAGER'], orgDepartmentCode: 'TECHNICAL_OFFICE' };
  }
}

/** Department wording on a staff reply shown to the customer (never a person's name). */
export function customerReplyDepartmentLabel(authorRoleCode: string | null | undefined): string {
  const code = String(authorRoleCode || '').trim().toUpperCase();
  if (code.startsWith('TECHNICAL_OFFICE')) return 'Technical Office';
  if (code.startsWith('COSTING')) return 'Costing';
  if (code.startsWith('SALES')) return 'Sales';
  return 'Energya team';
}

export type CustomerCableKpiBucket = 'TECHNICAL_OFFICE' | 'COSTING' | 'SALES' | 'COMPLETED';

/** KPI bucket of a request; rejected requests only count in the total. */
export function customerCableKpiBucket(holder: CustomerCableHolder): CustomerCableKpiBucket | null {
  switch (holder) {
    case 'TECHNICAL_OFFICE':
      return 'TECHNICAL_OFFICE';
    case 'COSTING':
      return 'COSTING';
    case 'SALES':
      return 'SALES';
    case 'SALES_ORDER':
      return 'COMPLETED';
    default:
      return null;
  }
}
