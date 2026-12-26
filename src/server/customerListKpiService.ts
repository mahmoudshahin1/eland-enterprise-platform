import type { Prisma } from '@prisma/client';
import {
  INQUIRY_KPI_BUCKETS,
  QUOTATION_KPI_BUCKETS,
  countKpiBuckets,
  inquiryKpiBucketOf,
  quotationKpiBucketOf,
  type InquiryKpiBucket,
  type KpiCounts,
  type QuotationKpiBucket,
  type QuotationKpiRow,
} from '../domain/customerListKpi';
import { inquiryMatchesCableTypeFilter, type CableTypeInquiryInput } from '../domain/inquiryCableTypeFilter';

/** Row shape the KPI loader returns: bucket fields plus the text the cable-type filter reads. */
export interface InquiryKpiSourceRow extends CableTypeInquiryInput {
  id: string;
  status: string;
  isCurrent: boolean;
  commercialMetadata: unknown;
}

/** Scope, search and date filters shared by the counts and the list. Status is never part of it. */
export interface InquiryKpiFilter {
  customerId?: string;
  customerIds?: string[];
  customerMasterIds?: string[];
  q?: string;
  dateFrom?: string;
  dateTo?: string;
  isCurrent?: boolean;
  sortBy?: 'inquiryDate' | 'updatedAt' | 'customerName' | 'status';
  sortDir?: 'asc' | 'desc';
  cableType?: string;
  /** What the reader may see at all (salesRecordScope.ts); null or absent: everything. */
  salesScope?: Prisma.CommercialInquiryWhereInput | null;
}

export interface InquiryKpiDeps {
  loadKpiRows(filter: InquiryKpiFilter): Promise<InquiryKpiSourceRow[]>;
}

export interface InquiryPageDeps<T extends { id: string }> extends InquiryKpiDeps {
  loadByIds(ids: string[]): Promise<T[]>;
}

async function loadScopedInquiryRows(filter: InquiryKpiFilter, deps: InquiryKpiDeps): Promise<InquiryKpiSourceRow[]> {
  const rows = await deps.loadKpiRows(filter);
  const cableType = filter.cableType;
  return cableType ? rows.filter((row) => inquiryMatchesCableTypeFilter(row, cableType)) : rows;
}

export async function getInquiryKpis(
  filter: InquiryKpiFilter,
  deps: InquiryKpiDeps
): Promise<KpiCounts<InquiryKpiBucket>> {
  const rows = await loadScopedInquiryRows(filter, deps);
  return countKpiBuckets(rows, inquiryKpiBucketOf, INQUIRY_KPI_BUCKETS);
}

export async function listInquiryPage<T extends { id: string }>(
  filter: InquiryKpiFilter & { bucket?: InquiryKpiBucket; page?: number; pageSize?: number },
  deps: InquiryPageDeps<T>
): Promise<{ total: number; page: number; pageSize: number; inquiries: T[] }> {
  const page = Math.max(1, filter.page || 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize || 25));
  const rows = await loadScopedInquiryRows(filter, deps);
  const matching = filter.bucket ? rows.filter((row) => inquiryKpiBucketOf(row) === filter.bucket) : rows;
  const pageIds = matching.slice((page - 1) * pageSize, page * pageSize).map((row) => row.id);
  return { total: matching.length, page, pageSize, inquiries: await deps.loadByIds(pageIds) };
}

/** A quotation row as the list loads it: the quotation plus its parent inquiry. */
export interface QuotationSourceRow {
  status: string;
  isCurrent: boolean;
  validUntil?: Date | string | null;
  inquiry?: { status?: string | null; commercialMetadata?: unknown } | null;
}

export function quotationKpiRowOf(row: QuotationSourceRow): QuotationKpiRow {
  return {
    status: row.status,
    isCurrent: row.isCurrent,
    validUntil: row.validUntil,
    inquiryStatus: row.inquiry?.status ?? null,
    inquiryCommercialMetadata: row.inquiry?.commercialMetadata,
  };
}

export function getQuotationKpis(rows: readonly QuotationSourceRow[], now: Date): KpiCounts<QuotationKpiBucket> {
  return countKpiBuckets(rows, (row) => quotationKpiBucketOf(quotationKpiRowOf(row), now), QUOTATION_KPI_BUCKETS);
}

export function filterQuotationsByBucket<T extends QuotationSourceRow>(
  rows: readonly T[],
  bucket: QuotationKpiBucket,
  now: Date
): T[] {
  return rows.filter((row) => quotationKpiBucketOf(quotationKpiRowOf(row), now) === bucket);
}
