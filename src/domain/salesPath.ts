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
  | 'open_quotation'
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
  /** An ordinary customer's request on the Technical Office path: every step after Take is on the quotation page. */
  onPath?: boolean;
}

export function salesPrimaryStep(input: SalesPathInput): SalesPrimaryStep {
  if (input.onPath) return input.canTake ? 'take' : 'open_quotation';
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
 * Items 14 and 29: what each part of the Sales page is for, after the page was folded into
 * Quotations, Customer requests and one New Quotation button (the Dashboard is its own page).
 */
export const SALES_TAB_ROLES = {
  quotations: 'One list of the quotations with where each one is now; open one to edit it, its versions and documents.',
  requests: 'Customer requests ready for Sales and custom cables back from Costing, in one view.',
  new_quotation: 'The one New Quotation button: its own screen, where the customer is chosen from Customer Master.',
} as const;
