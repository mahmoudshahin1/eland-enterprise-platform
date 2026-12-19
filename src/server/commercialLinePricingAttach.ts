/**
 * Attach server selling-price display fields onto an inquiry payload.
 * Does not persist and does not calculate markup.
 */

import { getPrisma } from './db';
import {
  commercialValueSummary,
  resolveCommercialLinePricing,
  type CommercialPricingState,
} from '../domain/commercialLinePricingDisplay';
import { offerFreightCoverage, type OfferFreightCoverage } from '../domain/offerFreightCoverage';

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

type InquiryLineRow = {
  id: string;
  requestedQuantity?: unknown;
  requestedLengthMeters?: unknown;
  materialNumber?: string | null;
  [key: string]: unknown;
};

type QuotationWithLines = {
  lines?: Array<{
    inquiryLineId?: string | null;
    quantity?: unknown;
    plannedLengthM?: unknown;
    lengthMeters?: unknown;
    materialNumber?: string | null;
    pricingSnapshot?: { unitSellingPrice?: unknown; finalSellingPrice?: unknown } | null;
  }>;
} | null;

type OfferWithLines = {
  productsTotal?: unknown;
  shipmentTotal?: unknown;
  /** Internal warnings and the FREIGHT_IN_PRODUCT_PRICES notes. */
  warningsJson?: unknown;
  shipmentLines?: Array<{ shipmentGroupId: string; typeLines?: Array<{ containerQuantity?: unknown }> | null }> | null;
  productLines?: Array<{
    inquiryLineId?: string | null;
    unitPrice?: unknown;
    lineTotal?: unknown;
    quantity?: unknown;
    lengthMeters?: unknown;
    materialNumber?: string | null;
  }>;
} | null;

type Attached<T> = T & {
  commercialProductsTotal: number | null;
  commercialValueState: CommercialPricingState;
  /** The current offer's shipment total (null without an offer); 0 is a real 0. */
  commercialOfferShipmentTotal: number | null;
  /** The offer's groups whose freight is inside the cable prices (null when none): no freight estimate for them. */
  commercialFreightCoverage: OfferFreightCoverage | null;
};

function blankPricing<T extends { id: string; lines?: InquiryLineRow[] | null }>(inquiry: T): Attached<T> {
  const lines = inquiry.lines || [];
  return {
    ...inquiry,
    lines: lines.map((line) => ({
      ...line,
      commercialPricingState: 'UNPRICED' as CommercialPricingState,
      commercialUnitPrice: null,
      commercialLineTotal: null,
    })),
    commercialProductsTotal: null,
    commercialValueState: 'UNPRICED',
    commercialOfferShipmentTotal: null,
    commercialFreightCoverage: null,
  };
}

/** Pure: apply one inquiry's current quotation and offer snapshot to its lines. */
export function applyCommercialPricing<T extends { id: string; lines?: InquiryLineRow[] | null }>(
  inquiry: T,
  quotation: QuotationWithLines,
  offer: OfferWithLines
): Attached<T> {
  const lines = inquiry.lines || [];
  const quoteByLine = new Map((quotation?.lines || []).map((line) => [line.inquiryLineId, line]));
  const offerByLine = new Map((offer?.productLines || []).map((line) => [line.inquiryLineId, line]));

  const pricedLines = lines.map((line) => {
    const quote = quoteByLine.get(line.id);
    const product = offerByLine.get(line.id);
    const snapshot = quote?.pricingSnapshot;
    const unit = product?.unitPrice ?? snapshot?.unitSellingPrice;
    const total = product?.lineTotal ?? snapshot?.finalSellingPrice;
    const view = resolveCommercialLinePricing({
      inquiryQuantity: num(line.requestedQuantity) ?? 0,
      inquiryLengthMeters: num(line.requestedLengthMeters) ?? 0,
      inquiryMaterialNumber: line.materialNumber,
      quotationQuantity: quote ? num(quote.quantity) : product ? num(product.quantity) : null,
      quotationLengthMeters: quote
        ? num(quote.plannedLengthM ?? quote.lengthMeters)
        : product
          ? num(product.lengthMeters)
          : null,
      quotationMaterialNumber: quote?.materialNumber ?? product?.materialNumber,
      unitPrice: unit == null ? null : num(unit),
      lineTotal: total == null ? null : num(total),
      hasSnapshot: Boolean(snapshot || product),
    });
    return { ...line, ...view };
  });

  const summary = commercialValueSummary({
    productsTotal: offer ? num(offer.productsTotal) : null,
    lineStates: pricedLines.map((line) => line.commercialPricingState),
  });

  return {
    ...inquiry,
    lines: pricedLines,
    commercialProductsTotal: summary.amount,
    commercialValueState: summary.recalculationRequired ? 'RECALCULATION_REQUIRED' : summary.amount == null ? 'UNPRICED' : 'PRICED',
    commercialOfferShipmentTotal: offer ? num(offer.shipmentTotal) : null,
    commercialFreightCoverage: offerFreightCoverage(offer),
  };
}

/** The offer rows the pricing display reads: product lines, and shipment lines for the freight coverage. */
const offerPricingInclude = { productLines: true, shipmentLines: { include: { typeLines: true } } } as const;

export async function attachInquiryCommercialPricing<T extends { id: string; lines?: InquiryLineRow[] | null }>(
  inquiry: T
): Promise<Attached<T>> {
  const lines = inquiry.lines || [];
  const prisma = getPrisma();
  if (!prisma || lines.length === 0) return blankPricing(inquiry);

  const [quotation, offer] = await Promise.all([
    prisma.commercialQuotation.findFirst({
      where: { inquiryId: inquiry.id, isCurrent: true },
      include: { lines: { include: { pricingSnapshot: true } } },
    }),
    prisma.financialOfferSnapshot.findFirst({
      where: { inquiryId: inquiry.id, isCurrent: true },
      include: offerPricingInclude,
    }),
  ]);
  return applyCommercialPricing(inquiry, quotation as QuotationWithLines, offer as OfferWithLines);
}

/**
 * Item 9.1: the register pages show each inquiry's offer value on its card, so a list page gets the
 * same selling figures as the detail, read in two queries for the whole page instead of two per row.
 */
export async function attachInquiryCommercialPricingMany<T extends { id: string; lines?: InquiryLineRow[] | null }>(
  inquiries: T[]
): Promise<Array<Attached<T>>> {
  const prisma = getPrisma();
  const ids = inquiries.filter((inquiry) => (inquiry.lines || []).length > 0).map((inquiry) => inquiry.id);
  if (!prisma || ids.length === 0) return inquiries.map(blankPricing);

  const [quotations, offers] = await Promise.all([
    prisma.commercialQuotation.findMany({
      where: { inquiryId: { in: ids }, isCurrent: true },
      include: { lines: { include: { pricingSnapshot: true } } },
    }),
    prisma.financialOfferSnapshot.findMany({
      where: { inquiryId: { in: ids }, isCurrent: true },
      include: offerPricingInclude,
    }),
  ]);
  const quotationByInquiry = new Map<string, QuotationWithLines>();
  for (const quotation of quotations) {
    if (!quotationByInquiry.has(quotation.inquiryId)) quotationByInquiry.set(quotation.inquiryId, quotation as QuotationWithLines);
  }
  const offerByInquiry = new Map<string, OfferWithLines>();
  for (const offer of offers) {
    if (offer.inquiryId && !offerByInquiry.has(offer.inquiryId)) offerByInquiry.set(offer.inquiryId, offer as OfferWithLines);
  }
  return inquiries.map((inquiry) =>
    (inquiry.lines || []).length === 0
      ? blankPricing(inquiry)
      : applyCommercialPricing(inquiry, quotationByInquiry.get(inquiry.id) ?? null, offerByInquiry.get(inquiry.id) ?? null)
  );
}
