/**
 * Where a Sales quotation is now, in the words of the Sales dashboard (item 18). One rule for the
 * dashboard's charts, cards and the list a card opens.
 */
export type SalesWhereNow = 'DRAFT' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING' | 'RETURNED' | 'PRICED' | 'REJECTED';

export const SALES_WHERE_NOW: readonly SalesWhereNow[] = ['DRAFT', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'RETURNED', 'PRICED', 'REJECTED'];

/** The groups not yet priced and not rejected (see isOpenForSales). */
export const SALES_OPEN_WHERE_NOW: readonly SalesWhereNow[] = ['DRAFT', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'RETURNED'];

export const SALES_WHERE_NOW_LABEL: Record<SalesWhereNow, string> = {
  DRAFT: 'Draft, not sent',
  TECHNICAL_OFFICE: 'At the Technical Office',
  PROCUREMENT: 'At Procurement',
  COSTING: 'At Costing',
  RETURNED: 'Returned to Sales',
  PRICED: 'Priced, ready for the customer',
  REJECTED: 'Rejected',
};

/**
 * The Sales list's "where now" filter (?whereNow=): one group, several groups joined by commas
 * (the overview's "With Sales" bar is DRAFT,RETURNED), or OPEN for every group not yet priced (the
 * dashboard's "Open quotations"). The server turns it into the same rule as salesWhereNow below.
 */
export function parseSalesWhereNow(value: unknown): SalesWhereNow[] | null {
  if (typeof value !== 'string' || !value) return null;
  const parts = value === 'OPEN' ? [...SALES_OPEN_WHERE_NOW] : value.split(',').filter((v): v is SalesWhereNow => (SALES_WHERE_NOW as readonly string[]).includes(v));
  return parts.length ? [...new Set(parts)] : null;
}

/** The parameter for a list of groups (the inverse of parseSalesWhereNow). */
export function salesWhereNowParam(groups: readonly SalesWhereNow[]): string {
  const set = new Set(groups);
  if (set.size === SALES_OPEN_WHERE_NOW.length && SALES_OPEN_WHERE_NOW.every((g) => set.has(g))) return 'OPEN';
  return SALES_WHERE_NOW.filter((g) => set.has(g)).join(',');
}

/** Plain words for the filter, as the list shows it. */
export function salesWhereNowText(groups: readonly SalesWhereNow[]): string {
  if (salesWhereNowParam(groups) === 'OPEN') return 'Open, not yet priced';
  return groups.map((g) => SALES_WHERE_NOW_LABEL[g]).join(' or ');
}

/**
 * Inquiry statuses that take a priced quotation off "Priced, ready for the customer": the offer was
 * made (QUOTED), or the inquiry was closed or cancelled.
 */
export const SALES_PRICED_DONE_STATUSES = ['QUOTED', 'CLOSED', 'CANCELLED'] as const;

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

