/**
 * Single client-side Grand Total for inquiry and quotation screens.
 *
 * Unit freight matches the previous three call sites:
 * - Doncaster: 3,100 USD for 20STD, 3,300 USD otherwise
 * - Rotterdam: 1,800 USD for 20STD, 2,000 USD otherwise
 * - Any other destination: `defaultUnitFreightUsd` when supplied (container study
 *   spec estimate), otherwise 3,100 USD for 20STD and 3,300 USD otherwise
 *
 * Freight is still calculated in the browser. There is no persisted Grand Total field.
 */

import type { OfferFreightCoverage } from './offerFreightCoverage';
import { quotationFreightTotal } from './costing/quotationFreight';
import { hasSalesTerms, quotationTermsResult, readSalesTerms } from './salesTerms';
import { CUSTOMER_FREIGHT_IN_CABLE_PRICES } from './financialOfferCustomerProjection';

export interface InquiryCommercialTotals {
  productsTotal: number | null;
  freightTotal: number | null;
  grandTotal: number | null;
  /** Every group's freight is inside the cable prices (no freight on top). */
  freightIncludedInPrices: boolean;
}

/**
 * The one rule for a request on which the customer picked no container: the total counts this container, once.
 * Opening the Container Study picks and saves nothing. (Which container this should be is the owner's choice.)
 */
export const CONTAINER_WHEN_NONE_PICKED = { type: '40HQ', count: 1 } as const;

/** A container price is set for these destinations only; elsewhere the freight is a general estimate. */
export function hasContainerPrice(destination?: string | null): boolean {
  return /ROTTERDAM|DONCASTER/i.test(destination || '');
}

export function unitSeaFreightUsd(
  containerType?: string | null,
  destination?: string | null,
  defaultUnitFreightUsd?: number | null
): number {
  const type = (containerType || CONTAINER_WHEN_NONE_PICKED.type).toUpperCase();
  const dest = (destination || '').toUpperCase();
  const is20 = type === '20STD';
  if (dest.includes('ROTTERDAM')) return is20 ? 1800 : 2000;
  if (dest.includes('DONCASTER')) return is20 ? 3100 : 3300;
  if (defaultUnitFreightUsd != null && Number.isFinite(defaultUnitFreightUsd)) {
    return defaultUnitFreightUsd;
  }
  return is20 ? 3100 : 3300;
}

/**
 * True when money totals must not be shown. A new or changed cable is not priced yet,
 * so leftover line amounts must not keep the previous freight and grand total on screen.
 */
export function inquiryCommercialFiguresPending(input: {
  commercialValueState?: string | null;
  commercialProductsTotal?: number | string | null;
  lines?: Array<{
    commercialPricingState?: string | null;
    commercialLineTotal?: number | string | null;
    sellingPrice?: number | string | null;
  }> | null;
}): boolean {
  if (input.commercialValueState === 'RECALCULATION_REQUIRED') return true;
  const lines = input.lines || [];
  const needsRefresh = lines.some(
    (line) => line.commercialPricingState === 'UNPRICED' || line.commercialPricingState === 'RECALCULATION_REQUIRED'
  );
  if (!needsRefresh) return false;
  if (lines.some((line) => line.commercialPricingState === 'PRICED')) return true;
  const headerMissing = input.commercialProductsTotal == null || input.commercialProductsTotal === '';
  return (
    headerMissing &&
    lines.some((line) => {
      const raw = line.commercialLineTotal ?? line.sellingPrice;
      return raw != null && raw !== '' && Number.isFinite(Number(raw));
    })
  );
}

/** Customer-submitted line prices, used when the inquiry has no stored products subtotal yet. */
export function resolveSubmittedProductsTotal(input: {
  commercialProductsTotal?: number | string | null;
  lines?: Array<{
    commercialLineTotal?: number | string | null;
    sellingPrice?: number | string | null;
  }> | null;
}): number | null {
  const direct = Number(input.commercialProductsTotal);
  if (
    input.commercialProductsTotal != null &&
    input.commercialProductsTotal !== '' &&
    Number.isFinite(direct)
  ) {
    return direct;
  }
  let sum = 0;
  let any = false;
  for (const line of input.lines || []) {
    const raw = line.commercialLineTotal ?? line.sellingPrice;
    const amount = Number(raw);
    if (raw != null && raw !== '' && Number.isFinite(amount)) {
      sum += amount;
      any = true;
    }
  }
  return any ? sum : null;
}

export interface InquiryFreightInput {
  containerType?: string | null;
  destination?: string | null;
  containerCount?: number | null;
  defaultUnitFreightUsd?: number | null;
  /**
   * Which freight is already inside the cable prices (offerFreightCoverage / pricedLinesFreightCoverage). When every
   * group is costed nothing is added; otherwise the freight is the real freight of the other groups that carry a
   * shipment cost plus the estimate for the containers of the groups that do not. null keeps the estimate as before
   * (unit freight x containerCount).
   */
  freightCoverage?: OfferFreightCoverage | null;
  /** The sale's Incoterm: terms that leave sea freight to the buyer add none. */
  incoterm?: string | null;
  /** The freight of the offer already issued; it stands as the customer received it. */
  issuedFreight?: number | null;
}

/** EXW, FCA, FAS and FOB leave the sea freight to the buyer. No Incoterm recorded keeps the freight. */
export function seaFreightExcluded(incoterm?: string | null): boolean {
  return /^\s*(EXW|FCA|FAS|FOB)\b/i.test(incoterm || '');
}

/** The freight inside an issued offer document's grand total; null while no offer has been issued. */
export function issuedOfferFreight(offerDocument: unknown): number | null {
  const doc = offerDocument as { grandTotal?: unknown; productsTotal?: unknown } | null | undefined;
  if (typeof doc?.grandTotal !== 'number' || typeof doc.productsTotal !== 'number') return null;
  return Math.max(0, Math.round((doc.grandTotal - doc.productsTotal) * 100) / 100);
}

export interface InquiryFreight {
  freightTotal: number;
  /** Every group's freight is inside the cable prices: show CUSTOMER_FREIGHT_IN_CABLE_PRICES, not an amount. */
  freightIncludedInPrices: boolean;
}

/** The container facts a VIP's freight is worked out from. */
export function vipFreightBasis(meta: Record<string, unknown>): { containerType: string; containerCount: number; destination: string | null } {
  return {
    containerType: String(meta.preferredContainerType || CONTAINER_WHEN_NONE_PICKED.type).toUpperCase(),
    containerCount: Math.max(1, Math.floor(Number(meta.preferredContainerCount) || 1)),
    destination: typeof meta.deliveryDestination === 'string' ? meta.deliveryDestination : null,
  };
}

/** The sea freight to add on top of the products total. */
export function resolveInquiryFreight(input: InquiryFreightInput): InquiryFreight {
  const coverage = input.freightCoverage;
  if (input.issuedFreight != null) {
    return { freightTotal: input.issuedFreight, freightIncludedInPrices: Boolean(coverage?.allGroupsCosted) && input.issuedFreight === 0 };
  }
  if (coverage?.allGroupsCosted) {
    return { freightTotal: coverage.offerShipmentTotal, freightIncludedInPrices: true };
  }
  if (seaFreightExcluded(input.incoterm)) return { freightTotal: 0, freightIncludedInPrices: false };
  const unit = unitSeaFreightUsd(input.containerType, input.destination, input.defaultUnitFreightUsd);
  if (coverage) {
    return { freightTotal: coverage.pricedFreight + unit * Math.max(0, coverage.estimatedContainers), freightIncludedInPrices: false };
  }
  const count = Math.max(1, Math.floor(Number(input.containerCount) || 1));
  return { freightTotal: unit * count, freightIncludedInPrices: false };
}

export function resolveInquiryCommercialTotals(input: InquiryFreightInput & { productsTotal?: number | string | null }): InquiryCommercialTotals {
  const products = Number(input.productsTotal);
  if (input.productsTotal == null || input.productsTotal === '' || !Number.isFinite(products)) {
    return { productsTotal: null, freightTotal: null, grandTotal: null, freightIncludedInPrices: false };
  }
  const freight = resolveInquiryFreight(input);
  return {
    productsTotal: products,
    freightTotal: freight.freightTotal,
    grandTotal: products + freight.freightTotal,
    freightIncludedInPrices: freight.freightIncludedInPrices,
  };
}

/**
 * The same totals for a quotation Sales made: only what the offer charges. The container freight above is an estimate for
 * the VIP (Eland) offer; a Sales quotation charges the freight Costing put inside the prices, never this estimate.
 */
export function withoutEstimatedFreight(totals: InquiryCommercialTotals): InquiryCommercialTotals {
  return totals.freightIncludedInPrices ? totals : { ...totals, freightTotal: totals.productsTotal == null ? null : 0, grandTotal: totals.productsTotal };
}

/** The totals of a quotation Sales made: the products, and the freight Costing entered for the whole quotation (when it did). */
export function salesQuotationTotals(estimated: InquiryCommercialTotals, metadata: unknown, currency?: string | null): InquiryCommercialTotals {
  const totals = withoutEstimatedFreight(estimated);
  // Sales' delivery / VAT choices: the grand total is theirs.
  if (hasSalesTerms(readSalesTerms(metadata)) && totals.productsTotal != null) {
    const result = quotationTermsResult([totals.productsTotal], metadata, currency);
    return { ...totals, freightTotal: result.transportLine ?? 0, grandTotal: result.grandTotal };
  }
  return withFreight(totals, quotationFreightTotal(metadata, currency));
}

/** The totals with this freight on top, unless the cable prices already hold it. */
export function withFreight(totals: InquiryCommercialTotals, freight: number | null): InquiryCommercialTotals {
  if (totals.freightIncludedInPrices || totals.productsTotal == null || freight == null) return totals;
  return { ...totals, freightTotal: freight, grandTotal: Math.round((totals.productsTotal + freight) * 100) / 100 };
}

/**
 * The freight as the screens show it: "Included in cable prices" when every group's freight is inside the cable
 * prices (as the customer offer panel), otherwise the formatted amount; null when there is no freight figure.
 */
export function inquiryFreightLabel(
  totals: { freightTotal: number | null; freightIncludedInPrices?: boolean },
  format: (amount: number) => string
): string | null {
  if (totals.freightTotal == null) return null;
  return totals.freightIncludedInPrices ? CUSTOMER_FREIGHT_IN_CABLE_PRICES : format(totals.freightTotal);
}
