import { isInquiryOrdered } from './inquiryOrderState';
import { portalLifecycleFromInquiry } from './inquiryPortalLifecycle';

/**
 * Single source of truth for the customer Inquiries / Quotations KPI cards.
 * A card count and the rows shown after clicking that card both come from `bucketOf`,
 * so the two can never disagree.
 */

export const INQUIRY_KPI_BUCKETS = ['DRAFT', 'SUBMITTED', 'APPROVED', 'ORDERED', 'CANCELED', 'SUPERSEDED'] as const;
export type InquiryKpiBucket = (typeof INQUIRY_KPI_BUCKETS)[number];

export const QUOTATION_KPI_BUCKETS = ['IN_PREPARATION', 'SUBMITTED', 'APPROVED', 'ORDERED', 'CLOSED'] as const;
export type QuotationKpiBucket = (typeof QUOTATION_KPI_BUCKETS)[number];

export interface InquiryKpiRow {
  status: string;
  isCurrent: boolean;
  commercialMetadata: unknown;
}

export interface QuotationKpiRow {
  status: string;
  isCurrent: boolean;
  validUntil: string | Date | null | undefined;
  inquiryStatus?: string | null;
  inquiryCommercialMetadata: unknown;
}

/** First matching rule wins, which keeps the buckets mutually exclusive. */
export function inquiryKpiBucketOf(row: InquiryKpiRow): InquiryKpiBucket {
  if (!row.isCurrent) return 'SUPERSEDED';
  const lifecycle = portalLifecycleFromInquiry({ status: row.status, commercialMetadata: row.commercialMetadata });
  if (lifecycle === 'CANCELED') return 'CANCELED';
  if (isInquiryOrdered(row.commercialMetadata)) return 'ORDERED';
  if (lifecycle === 'ACCEPTED') return 'APPROVED';
  if (lifecycle === 'NOT_SUBMITTED') return 'SUBMITTED';
  return 'DRAFT';
}

function validUntilPassed(validUntil: string | Date | null | undefined, now: Date): boolean {
  if (!validUntil) return false;
  const time = new Date(validUntil).getTime();
  return Number.isFinite(time) && time < now.getTime();
}

export function quotationKpiBucketOf(row: QuotationKpiRow, now: Date): QuotationKpiBucket {
  const status = String(row.status || '').toUpperCase();
  const inquiryLifecycle = portalLifecycleFromInquiry({
    status: row.inquiryStatus,
    commercialMetadata: row.inquiryCommercialMetadata,
  });
  if (
    !row.isCurrent ||
    status === 'REJECTED' ||
    status === 'SUPERSEDED' ||
    status === 'CANCELLED' ||
    inquiryLifecycle === 'CANCELED' ||
    (status === 'SUBMITTED' && validUntilPassed(row.validUntil, now))
  ) {
    return 'CLOSED';
  }
  if (status === 'ACCEPTED') {
    return isInquiryOrdered(row.inquiryCommercialMetadata) ? 'ORDERED' : 'APPROVED';
  }
  if (status === 'SUBMITTED') return 'SUBMITTED';
  return 'IN_PREPARATION';
}

export interface KpiCounts<B extends string> {
  total: number;
  buckets: Record<B, number>;
}

export function countKpiBuckets<R, B extends string>(
  rows: readonly R[],
  bucketOf: (row: R) => B,
  buckets: readonly B[]
): KpiCounts<B> {
  const counts = Object.fromEntries(buckets.map((bucket) => [bucket, 0])) as Record<B, number>;
  for (const row of rows) counts[bucketOf(row)] += 1;
  return { total: rows.length, buckets: counts };
}

export type KpiTone = 'neutral' | 'info' | 'success' | 'copper' | 'error' | 'muted';

export interface KpiCardDefinition<B extends string> {
  bucket: B | 'TOTAL';
  label: string;
  caption?: string;
  tone: KpiTone;
}

/**
 * Item 5: the register shows one row per inquiry (its current version), so no card counts
 * superseded versions; earlier versions open from the row's expander instead.
 */
export const INQUIRY_KPI_CARDS: readonly KpiCardDefinition<InquiryKpiBucket>[] = [
  { bucket: 'TOTAL', label: 'Total Inquiries', tone: 'neutral' },
  { bucket: 'DRAFT', label: 'Draft', tone: 'neutral' },
  { bucket: 'SUBMITTED', label: 'Submitted', tone: 'info' },
  { bucket: 'APPROVED', label: 'Approved', tone: 'success' },
  { bucket: 'ORDERED', label: 'Converted to Order', tone: 'copper' },
  { bucket: 'CANCELED', label: 'Canceled', tone: 'error' },
];

export const QUOTATION_KPI_CARDS: readonly KpiCardDefinition<QuotationKpiBucket>[] = [
  { bucket: 'TOTAL', label: 'Total Quotations', tone: 'neutral' },
  { bucket: 'IN_PREPARATION', label: 'In Preparation', tone: 'neutral' },
  { bucket: 'SUBMITTED', label: 'Submitted', tone: 'info' },
  { bucket: 'APPROVED', label: 'Approved', tone: 'success' },
  { bucket: 'ORDERED', label: 'Converted to Order', tone: 'copper' },
  { bucket: 'CLOSED', label: 'Closed', caption: 'Expired, superseded, rejected or canceled', tone: 'muted' },
];

export function isInquiryKpiBucket(value: unknown): value is InquiryKpiBucket {
  return typeof value === 'string' && (INQUIRY_KPI_BUCKETS as readonly string[]).includes(value);
}

export function isQuotationKpiBucket(value: unknown): value is QuotationKpiBucket {
  return typeof value === 'string' && (QUOTATION_KPI_BUCKETS as readonly string[]).includes(value);
}

export function inquiryKpiBucketLabel(bucket: InquiryKpiBucket): string {
  if (bucket === 'SUPERSEDED') return 'Superseded';
  return INQUIRY_KPI_CARDS.find((card) => card.bucket === bucket)?.label ?? bucket;
}

export function quotationKpiBucketLabel(bucket: QuotationKpiBucket): string {
  return QUOTATION_KPI_CARDS.find((card) => card.bucket === bucket)?.label ?? bucket;
}
