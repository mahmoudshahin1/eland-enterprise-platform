/**
 * The Sales quotations list's extra filters (B1): created between two days, the transaction type, has attachments,
 * and the page size. Pure: the list endpoint checks a request's parameters here, and the screen offers the same
 * choices.
 */

/** The quotation's transaction type (commercialMetadata.transactionType). A quotation without one reads as the first. */
export const TRANSACTION_TYPE_OPTIONS = ['Customer Request', 'Sales Quotation', 'Tender Inquiry'] as const;
export type TransactionType = (typeof TRANSACTION_TYPE_OPTIONS)[number];
/** The type a quotation without a stored one has (the header form shows it the same way). */
export const DEFAULT_TRANSACTION_TYPE: TransactionType = 'Customer Request';

export function isTransactionType(value: unknown): value is TransactionType {
  return typeof value === 'string' && (TRANSACTION_TYPE_OPTIONS as readonly string[]).includes(value);
}

/** Rows per page the list offers. */
export const SALES_LIST_PAGE_SIZES = [25, 50, 100] as const;
export type SalesListPageSize = (typeof SALES_LIST_PAGE_SIZES)[number];

export function isSalesListPageSize(value: unknown): value is SalesListPageSize {
  return (SALES_LIST_PAGE_SIZES as readonly number[]).includes(Number(value)) && String(Number(value)) === String(value).trim();
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(value: string): boolean {
  if (!YMD.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const given = (v: unknown) => v !== undefined && v !== null && v !== '';

/** The list's parameters that this block added or that the screen sets, as the request carries them. */
export interface SalesListParams {
  dateFrom?: unknown;
  dateTo?: unknown;
  transactionType?: unknown;
  hasAttachments?: unknown;
  owner?: unknown;
  customer?: unknown;
}

/**
 * Why a list request's parameters are refused, or null when they are fine. `canFilterByOwner`: the reader may
 * filter by another Sales user (a Sales manager or an administrator; a representative uses Mine / All).
 */
export function salesListParamsRefusal(params: SalesListParams, canFilterByOwner: boolean): { message: string; code: 'VALIDATION_FAILED' | 'FORBIDDEN' } | null {
  const invalid = (message: string) => ({ message, code: 'VALIDATION_FAILED' as const });
  for (const key of ['dateFrom', 'dateTo'] as const) {
    const v = params[key];
    if (given(v) && (typeof v !== 'string' || !isRealDay(v))) return invalid(`${key === 'dateFrom' ? 'Created from' : 'Created to'} must be a day (YYYY-MM-DD).`);
  }
  if (typeof params.dateFrom === 'string' && typeof params.dateTo === 'string' && params.dateFrom && params.dateTo && params.dateFrom > params.dateTo) {
    return invalid('Created from must be on or before Created to.');
  }
  if (given(params.transactionType) && !isTransactionType(params.transactionType)) return invalid('Choose a listed transaction type.');
  if (given(params.hasAttachments) && !['true', '1', true].includes(params.hasAttachments as string | boolean)) return invalid('Has attachments is true or left out.');
  if (given(params.owner)) {
    if (typeof params.owner !== 'string' || !params.owner.trim()) return invalid('Choose a Sales user.');
    if (!canFilterByOwner) return { message: 'Only a Sales manager filters by Sales owner.', code: 'FORBIDDEN' };
  }
  if (given(params.customer) && typeof params.customer !== 'string') return invalid('Choose a customer.');
  return null;
}
