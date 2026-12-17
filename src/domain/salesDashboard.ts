/**
 * Where a Sales quotation is now, in the words of the Sales dashboard (item 18). One rule for the
 * dashboard's charts, cards and the list a card opens.
 */
export type SalesWhereNow = 'DRAFT' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'RETURNED' | 'PRICED' | 'REJECTED';

export const SALES_WHERE_NOW: readonly SalesWhereNow[] = ['DRAFT', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'RETURNED', 'PRICED', 'REJECTED'];

export const SALES_WHERE_NOW_LABEL: Record<SalesWhereNow, string> = {
  DRAFT: 'Draft, not sent',
  TECHNICAL_OFFICE: 'At the Technical Office',
  PROCUREMENT: 'At Procurement',
  COSTING: 'At Costing',
  RETURNED: 'Returned to Sales',
  PRICED: 'Priced, ready for the customer',
  REJECTED: 'Rejected',
};

/** The Sales list's Status filter that lists each group (the Sales list filters by stage). */
export const SALES_WHERE_NOW_LIST_STATUS: Record<SalesWhereNow, string> = {
  DRAFT: 'SALES',
  TECHNICAL_OFFICE: 'TECHNICAL_OFFICE',
  PROCUREMENT: 'PROCUREMENT',
  COSTING: 'COSTING',
  RETURNED: 'SALES',
  PRICED: 'SALES',
  REJECTED: 'CLOSED',
};

/** A path row (stage, status), or none for a version never sent. */
export function salesWhereNow(flow: { stage: string; toStatus: string } | null): SalesWhereNow | null {
  if (!flow || flow.toStatus === 'NOT_SENT') return 'DRAFT';
  switch (flow.stage) {
    case 'TECHNICAL_OFFICE':
      return 'TECHNICAL_OFFICE';
    case 'PROCUREMENT':
      return 'PROCUREMENT';
    case 'COSTING':
    case 'COSTING_QUESTION':
      return 'COSTING';
    case 'SALES':
      return flow.toStatus === 'RETURNED_TO_SALES' ? 'RETURNED' : flow.toStatus === 'RELEASED' ? 'PRICED' : 'DRAFT';
    case 'CLOSED':
      return flow.toStatus === 'REJECTED' ? 'REJECTED' : null;
    default:
      return null;
  }
}

/** Open = not yet priced and not rejected: the quotations Sales is still waiting on or working on. */
export function isOpenForSales(where: SalesWhereNow): boolean {
  return where !== 'PRICED' && where !== 'REJECTED';
}
