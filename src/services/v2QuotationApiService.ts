const API_BASE = '/api/v2/inquiries';

async function request<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export interface V2QuotationReadinessDto {
  ready: boolean;
  stage: string;
  blockingReasons: string[];
  warnings: string[];
  decision5Status: string;
}

export interface V2QuotationDto {
  id: string;
  quotationNumber: string;
  versionNo: number;
  status: string;
  createdAt?: string | null;
  issuedAt?: string | null;
  validUntil?: string | null;
  validityDays?: number | null;
  incoterms?: string | null;
  shipTo?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  quotationOwner?: string | null;
  commercialOfferSnapshot?: unknown;
  /** The offer's currency (the server's default is USD). */
  currency?: string | null;
  commercialPricingStatus: string;
  technicalOfferStatus: string;
  commercialOfferStatus: string;
  commercialApprovalStatus?: string | null;
  fulfillmentType?: 'DIRECT_ORDER' | 'SALES_AGREEMENT' | null;
  /** Grand total once priced. Sent as a decimal string by the server; read it with Number(). */
  sellingPrice?: number | string | null;
  /** Staff reads: the quotation's inquiry version (its metadata holds the freight Costing entered). */
  inquiry?: { commercialMetadata?: unknown } | null;
  quotationApprovedAt?: string | null;
  quotationReturnReason?: string | null;
  customerDecision?: string | null;
  customerDecisionReason?: string | null;
  customerDecisionAt?: string | null;
  /** The margin and discount Sales entered for every cable, percent; null = not entered. */
  salesMarginPercent?: number | string | null;
  salesDiscountPercent?: number | string | null;
  /** VIP (Eland) quotations only, when the price was worked out with missing data: the sentences to show. */
  priceWarnings?: string[];
  lines: Array<{
    id: string;
    lineNumber: number;
    itemDescription: string;
    plannedLengthM?: number | null;
    v2DrumPlanId?: string | null;
    costingCalculationId?: string | null;
    /** The line's total once priced (the server sends a decimal string; read it with Number()). */
    sellingPrice?: number | null;
    /**
     * Staff reads only: the freight at cost already inside this line's price (the costing included the container-study
     * freight, added on top at cost). Null or absent when the price carries none. Never sent to customers.
     */
    freightAtCost?: number | string | null;
    /** Staff reads only: what the discount took off this line's price (null when none). */
    discountAmount?: number | string | null;
    /** The margin and discount Sales entered for this cable, percent; null = the quotation's own. */
    salesMarginPercent?: number | string | null;
    salesDiscountPercent?: number | string | null;
    /** D12 pricing-alarm codes of this line (src/domain/pricingAlarms.ts); plain-worded on screen with pricingAlarmLabel. */
    alarmCodes?: string[] | null;
  }>;
}

/** D12: this quotation's pricing alarms, in plain words, and whether a stored approval still covers them. */
export interface V2PricingAlarmDto {
  /** False for an Eland (VIP) inquiry: D12 does not apply. */
  applies: boolean;
  hardBlockedLines: Array<{ lineNumber: number; codes: string[] }>;
  approvalRequiredLines: Array<{ lineNumber: number; codes: string[] }>;
  approved: boolean;
}

export async function fetchV2QuotationReadiness(
  token: string,
  inquiryId: string,
  stage = 'ISSUE'
): Promise<V2QuotationReadinessDto> {
  return request(token, `/${inquiryId}/quotation/readiness?stage=${encodeURIComponent(stage)}`);
}

/** Whether the signed-in user may approve the pricing (Sales quotations: never the owner or whoever priced it). */
export interface V2PricingApprovalDto {
  /** False for an Eland (VIP) inquiry, which keeps its own approval. */
  applies: boolean;
  canApprove: boolean;
  refusedReason: string | null;
  /** NEEDS_PRICE: nobody knows who priced the draft; it is priced again before approval. */
  refusedCode?: import('../domain/salesPricingApproval').SalesPricingRefusal | null;
  /** False: the price is within the limits and Sales issues it without a Sales manager (Sales quotations). */
  managerNeeded?: boolean;
}

/** B3: whether the signed-in user may create, price and issue the offer and create its Sales Order (Sales quotations). */
export type V2OfferOwnerDto = import('../domain/salesOfferOwnerRule').SalesOfferOwnerView;

export async function fetchV2Quotation(
  token: string,
  inquiryId: string
): Promise<{
  quotation: V2QuotationDto | null;
  pricingApproval?: V2PricingApprovalDto | null;
  pricingAlarm?: V2PricingAlarmDto | null;
  offerOwner?: V2OfferOwnerDto | null;
}> {
  return request(token, `/${inquiryId}/quotation`);
}

export async function createV2QuotationDraft(
  token: string,
  inquiryId: string,
  body?: { validityDays?: number }
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export async function priceV2Quotation(
  token: string,
  inquiryId: string,
  body?: { requestedDiscountPercentage?: number; terms?: import('../domain/salesPriceTerms').SalesPriceTerms }
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation/price`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export async function approveV2Quotation(
  token: string,
  inquiryId: string,
  body?: { alarmApprovalReason?: string }
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation/approve`, { method: 'POST', body: JSON.stringify(body || {}) });
}

export async function issueV2Quotation(
  token: string,
  inquiryId: string
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation/issue`, { method: 'POST', body: '{}' });
}

export async function reviseV2Quotation(
  token: string,
  inquiryId: string
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation/revise`, { method: 'POST', body: '{}' });
}

export async function recordCustomerQuotationDecision(
  token: string,
  inquiryId: string,
  body: { decision: 'ACCEPT' | 'REJECT' | 'CLARIFICATION'; reason?: string }
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation/customer-decision`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function returnV2Quotation(
  token: string,
  inquiryId: string,
  reason: string
): Promise<{ quotation: V2QuotationDto }> {
  return request(token, `/${inquiryId}/quotation/return`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export function v2QuotationPdfUrl(
  inquiryId: string,
  formatOrOptions?: 'html' | { format?: 'html'; draft?: boolean; print?: boolean }
): string {
  const options =
    typeof formatOrOptions === 'string' ? { format: formatOrOptions } : formatOrOptions || {};
  const params = new URLSearchParams();
  if (options.format) params.set('format', options.format);
  if (options.draft) params.set('draft', '1');
  if (options.print) params.set('print', '1');
  const q = params.toString();
  return `${API_BASE}/${inquiryId}/quotation/pdf${q ? `?${q}` : ''}`;
}

/** The drum schedule is its own PDF, separate from the commercial offer. */
export async function fetchDrumScheduleDocument(token: string, inquiryId: string): Promise<Blob> {
  const res = await fetch(`${API_BASE}/${encodeURIComponent(inquiryId)}/drum-schedule/pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  }
  return res.blob();
}

export async function fetchV2QuotationDocument(
  token: string,
  inquiryId: string,
  options?: { format?: 'html'; draft?: boolean; print?: boolean }
): Promise<Blob> {
  const res = await fetch(v2QuotationPdfUrl(inquiryId, options), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  }
  return res.blob();
}

/**
 * rc6 one-click "Approve Pricing & Issue Offer": creates the draft when missing, prices it when the approval
 * needs commercial pricing snapshots (e.g. a V2 revision with new custom lines), approves and issues it.
 * Returns the issued quotation; throws with the server's blocking reasons otherwise.
 */
export async function approveAndIssueQuotation(token: string, inquiryId: string): Promise<V2QuotationDto> {
  let quotation = (await fetchV2Quotation(token, inquiryId)).quotation;
  if (!quotation) {
    await createV2QuotationDraft(token, inquiryId);
    quotation = (await fetchV2Quotation(token, inquiryId)).quotation;
  }
  if (!quotation) throw new Error('No quotation could be created for this inquiry.');
  if (quotation.issuedAt) return quotation;
  // Custom lines without an uploaded technical offer get their released cable's TDS (server-side, never overwrites).
  await fetch(`/api/custom-cable-requests/inquiry/${encodeURIComponent(inquiryId)}/attach-tds`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  }).catch(() => undefined);
  if (!quotation.quotationApprovedAt) {
    try {
      await approveV2Quotation(token, inquiryId);
    } catch (err) {
      if (!/pricing snapshot|PRICING/i.test(err instanceof Error ? err.message : '')) throw err;
      await priceV2Quotation(token, inquiryId);
      await approveV2Quotation(token, inquiryId);
    }
  }
  return (await issueV2Quotation(token, inquiryId)).quotation;
}

/**
 * rc6 "Notify Customer" for costed custom cables: when the current offer is already issued or lacks the new cable
 * lines it is revised first (V1 → V2); the open version is then priced, approved and issued.
 */
export async function reviseThenIssueQuotation(
  token: string,
  inquiryId: string,
  revise: (token: string, inquiryId: string) => Promise<unknown>
): Promise<V2QuotationDto> {
  const current = (await fetchV2Quotation(token, inquiryId)).quotation;
  if (current) {
    // Lines with a material number are quotable; an offer with fewer lines misses the new custom cables.
    let quotable = 0;
    try {
      const res = await fetch(`/api/inquiries/${encodeURIComponent(inquiryId)}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = (await res.json()) as { inquiry?: { lines?: Array<{ materialNumber?: string | null }> } };
      quotable = (body.inquiry?.lines || []).filter((l) => Boolean(l.materialNumber)).length;
    } catch {
      quotable = 0;
    }
    if (current.issuedAt || (quotable > 0 && current.lines.length < quotable)) await revise(token, inquiryId);
  }
  return approveAndIssueQuotation(token, inquiryId);
}
