/**
 * Item 14: the one path a sales user follows on a request, from the arriving quotation to the sales order.
 * The Sales Requests drawer shows exactly one primary action, picked here from the request's state:
 *   take it → approve and issue the offer (or issue the revised offer when custom cables are ready)
 *   → once the customer has accepted, create the sales order (confirm and send its document)
 *   → then open that order on the Sales Orders page.
 * Everything else stays available in the "More actions" menu.
 */
export type SalesPrimaryStep =
  | 'take'
  | 'notify_customer'
  | 'approve_issue'
  | 'confirm_and_send_so'
  | 'open_sales_order'
  | 'none';

export interface SalesPathInput {
  /** The current user may take the request (it is unassigned or assigned to someone else they can take from). */
  canTake: boolean;
  /** The request is being worked by the current user (Mark won / lost are available). */
  working: boolean;
  /** The current offer has been issued to the customer. */
  issued: boolean;
  /** The customer accepted the issued offer. */
  accepted: boolean;
  /** Costed custom cables are ready for Sales on this inquiry. */
  readyCustomCables: number;
  /** An offer already exists for this inquiry. */
  hasQuotation: boolean;
  /** The sales order made from this inquiry, if any. */
  salesOrder: { id: string; documentApprovedAt: string | null } | null;
}

export function salesPrimaryStep(input: SalesPathInput): SalesPrimaryStep {
  if (input.salesOrder?.documentApprovedAt) return 'open_sales_order';
  if (input.accepted) return 'confirm_and_send_so';
  if (input.salesOrder) return 'open_sales_order';
  if (input.canTake) return 'take';
  if (input.readyCustomCables > 0 && input.hasQuotation) return 'notify_customer';
  if (!input.issued && input.working) return 'approve_issue';
  return 'none';
}

/** Item 14: where a sales order opens on the Sales Orders page. */
export function salesOrderPagePath(orderId: string): string {
  return `/internal/sales-orders?view=orders&id=${encodeURIComponent(orderId)}`;
}

/**
 * Item 14 (report): the four Sales tabs after the one path. Nothing is removed; this records which tabs
 * the path no longer needs, for the owner to decide.
 */
export const SALES_TAB_ROLES = {
  requests: 'The one place a sales user starts: open a request, approve, create the sales order.',
  rfq_intake: 'Still needed: sales creates a new inquiry here (the Standard path).',
  custom_cables: 'Removal candidate: ready custom cables are revised and issued from the request itself.',
  quotations: 'Still needed for full inquiry editing, versions and documents; reached from the request menu.',
} as const;
