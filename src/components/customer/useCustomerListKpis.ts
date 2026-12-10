import { useCallback, useEffect, useState } from 'react';
import {
  INQUIRY_KPI_BUCKETS,
  QUOTATION_KPI_BUCKETS,
  type InquiryKpiBucket,
  type KpiCounts,
  type QuotationKpiBucket,
} from '../../domain/customerListKpi';
import { fetchInquiryKpis, fetchQuotationKpis } from '../../services/commercialInquiryApiService';

export interface CustomerListKpiFilters {
  q?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Applies to inquiries only; quotations have no cable type filter. */
  cableType?: string;
}

function empty<B extends string>(keys: readonly B[]): KpiCounts<B> {
  return { total: 0, buckets: Object.fromEntries(keys.map((key) => [key, 0])) as Record<B, number> };
}

/**
 * KPI counts for both tabs. They follow each tab's own dataset and the non-status filters
 * (search, dates, cable type), never the selected status card, so switching cards stays predictable.
 */
export function useCustomerListKpis(jwtToken: string | null | undefined, filters: CustomerListKpiFilters) {
  const [inquiries, setInquiries] = useState<KpiCounts<InquiryKpiBucket>>(() => empty(INQUIRY_KPI_BUCKETS));
  const [quotations, setQuotations] = useState<KpiCounts<QuotationKpiBucket>>(() => empty(QUOTATION_KPI_BUCKETS));
  const { q, dateFrom, dateTo, cableType } = filters;

  const refresh = useCallback(async () => {
    if (!jwtToken) {
      setInquiries(empty(INQUIRY_KPI_BUCKETS));
      setQuotations(empty(QUOTATION_KPI_BUCKETS));
      return;
    }
    const [inquiryResult, quotationResult] = await Promise.allSettled([
      fetchInquiryKpis(jwtToken, { q, dateFrom, dateTo, cableType }),
      fetchQuotationKpis(jwtToken, { q, dateFrom, dateTo }),
    ]);
    setInquiries(inquiryResult.status === 'fulfilled' ? inquiryResult.value : empty(INQUIRY_KPI_BUCKETS));
    setQuotations(quotationResult.status === 'fulfilled' ? quotationResult.value : empty(QUOTATION_KPI_BUCKETS));
  }, [jwtToken, q, dateFrom, dateTo, cableType]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { inquiries, quotations, refresh };
}
