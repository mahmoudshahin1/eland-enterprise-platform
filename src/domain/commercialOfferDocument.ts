/**
 * Issued commercial-offer snapshot. Financial totals are copied from
 * FinancialOfferSnapshot. This module does not reprice or re-cost.
 */

import { quotationFreightTotal } from './costing/quotationFreight';
import { applyTermsToOfferDocument } from './offerSalesTerms';
import {
  ENERGYA_COMMERCIAL_OFFER_TEMPLATE,
  NOT_SET,
  firstNameFromContact,
  presentNumeric,
  presentText,
  offerAddressLines,
  type OfferCompanyBlock,
  type OfferFooterTemplate,
  type OfferSalesContactBlock,
  type CommercialOfferTemplate,
} from './commercialOfferTemplate';
import { resolveLineTolerance } from './drumScheduleSummary';
import { canCalculateInquiry } from './inquiryProcessCommands';
import { CUSTOMER_FREIGHT_IN_CABLE_PRICES } from './financialOfferCustomerProjection';
import { DRAFT_OFFER_NOT_ISSUED_LABEL, DRAFT_OFFER_NUMBER_LABEL, issuedOfferNumber } from './quotationDraftNumber';


export const PRICE_ADJUSTMENT_FORMULA ='F.P. = U.P. + ((LME2 - LME1) * C.W. / 1000)';

export {
  ENERGYA_COMMERCIAL_OFFER_TEMPLATE,
  NOT_SET,
  commercialOfferDocumentActions,
  currencySymbol,
  firstNameFromContact,
  presentNumeric,
  presentText,
  offerAddressLines,
} from './commercialOfferTemplate';

export const COMMERCIAL_TERM_CODES = [
  'PRICE_ADJUSTMENT',
  'PACKING',
  'TOLERANCE',
  'DELIVERY',
  'DELIVERY_PERIOD',
  'PAYMENT',
  'MANUFACTURER',
  'COUNTRY_OF_ORIGIN',
  'OFFER_VALIDITY',
  'VAT',
  'ACCEPTANCE',
  'WARRANTY',
] as const;

export type CommercialTermCode = (typeof COMMERCIAL_TERM_CODES)[number];

export interface ConductorWeightEvidenceLine {
  metalType?: string | null;
  consumptionPerKm?: number | null;
  consumptionUom?: string | null;
}

export interface PriceAdjustmentSnapshot {
  formula: string;
  copperBase: number | null;
  aluminiumBase: number | null;
  currency: string | null;
  unitBasis: string | null;
  conductorWeightBasis: 'kg/km';
  issuedAt: string;
}

export interface CommercialTermSnapshot {
  code: CommercialTermCode;
  title: string;
  text: string;
}

export interface IssuedCommercialOfferLine {
  lineNumber: number;
  itemDescription: string;
  moqKm: number | null;
  quantityUom: string;
  cuWeightKgPerKm: number | null;
  alWeightKgPerKm: number | null;
  unitSellingPrice: number | null;
  lineTotal: number | null;
  materialNumber?: string | null;
}

export interface OfferGreetingSnapshot {
  salutation: string;
  body: string;
  signOff: string;
  signerName: string;
  signerTitle: string;
  companyName: string;
}

export interface IssuedCommercialOfferDocument {
  documentType?: 'COMMERCIAL_OFFER';
  templateId?: string;
  templateVersion?: number;
  quotationNumber: string;
  versionNo: number;
  currency: string;
  validUntil: string | null;
  validityDays: number | null;
  validityLabel: string;
  incoterms: string | null;
  destination: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  generatedAt: string;
  financialOfferSnapshotId: string | null;
  productsTotal: number | null;
  shipmentTotal: number | null;
  /**
   * Every shipment group's freight is inside the cable prices (costed at cost): the freight row reads
   * CUSTOMER_FREIGHT_IN_CABLE_PRICES instead of a 0.00 amount. Set only when true (older snapshots omit it).
   */
  freightIncludedInPrices?: boolean;
  grandTotal: number | null;
  productsTotalLabel?: string;
  grandTotalLabel: string;
  shippingLabel: string;
  /** Delivery choice: there is no transport line to print. */
  hideShipping?: boolean;
  /** Lines between transport and the grand total (insurance, VAT added on top). */
  extraRows?: Array<{ label: string; value: number }>;
  priceAdjustment: PriceAdjustmentSnapshot;
  terms: CommercialTermSnapshot[];
  notes?: string[];
  company?: OfferCompanyBlock;
  from?: OfferSalesContactBlock;
  greeting?: OfferGreetingSnapshot;
  footer?: OfferFooterTemplate;
  customer: {
    customerName: string;
    country?: string | null;
    contactPerson: string | null;
    customerReference: string | null;
    quotationOwner: string | null;
  };
  lines: IssuedCommercialOfferLine[];
  /** True only for an unsaved preview. Issued snapshots omit this or set it false. */
  draft?: boolean;
}

const TERM_TITLES: Record<CommercialTermCode, string> = {
  PRICE_ADJUSTMENT: 'Price Adjustment',
  PACKING: 'Packing',
  TOLERANCE: 'Tolerance',
  DELIVERY: 'Delivery',
  DELIVERY_PERIOD: 'Delivery Period',
  PAYMENT: 'Payment',
  MANUFACTURER: 'Manufacturer',
  COUNTRY_OF_ORIGIN: 'Country of Origin',
  OFFER_VALIDITY: 'Offer Validity',
  VAT: 'VAT',
  ACCEPTANCE: 'Acceptance',
  WARRANTY: 'Warranty',
};

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * The freight an offer document shows when no screen figure is given: the financial offer's shipment total whenever
 * an offer exists, even 0 (freight costed into the cable prices is not added again), else the inquiry header's freight
 * or shipping cost, else 0. The freight Costing entered for the whole quotation (quotationFreight) stands where the
 * offer has no shipment amount of its own, unless the freight is inside the cable prices.
 */
export function offerDocumentShipmentTotal(
  offerShipmentTotal: unknown,
  meta: { freightCost?: unknown; shippingCost?: unknown; quotationFreight?: unknown } | null | undefined,
  currency?: string | null,
  freightIncludedInPrices = false
): number {
  const offer = num(offerShipmentTotal);
  const entered = freightIncludedInPrices ? null : quotationFreightTotal(meta, currency);
  if (entered != null && !offer) return entered;
  if (offer != null) return offer;
  return num(meta?.freightCost) ?? num(meta?.shippingCost) ?? 0;
}

function text(value: unknown): string {
  return String(value ?? '').trim();
}

export function isKilogramUom(uom: unknown): boolean {
  const u = text(uom).toLowerCase().replace(/\./g, '');
  return u === 'kg' || u === 'kgs' || u === 'kilogram' || u === 'kilograms';
}

/** Copy copper and aluminium kg/km from costing evidence. Missing metal stays null. */
export function extractConductorWeightsKgPerKm(lines: ConductorWeightEvidenceLine[]): {
  cuWeightKgPerKm: number | null;
  alWeightKgPerKm: number | null;
} {
  let copper = 0;
  let aluminium = 0;
  let sawCopper = false;
  let sawAluminium = false;
  for (const line of lines) {
    const metal = text(line.metalType).toUpperCase();
    const perKm = num(line.consumptionPerKm);
    if (perKm == null || perKm < 0 || !isKilogramUom(line.consumptionUom)) continue;
    if (metal === 'COPPER' || metal === 'CU') {
      copper += perKm;
      sawCopper = true;
    } else if (metal === 'ALUMINIUM' || metal === 'ALUMINUM' || metal === 'AL') {
      aluminium += perKm;
      sawAluminium = true;
    }
  }
  return {
    cuWeightKgPerKm: sawCopper ? Math.round((copper + Number.EPSILON) * 1000) / 1000 : null,
    alWeightKgPerKm: sawAluminium ? Math.round((aluminium + Number.EPSILON) * 1000) / 1000 : null,
  };
}

/** Fallback extraction of conductor weight per km directly from cable description */
export function extractConductorWeightFromDescription(
  desc: string,
  conductorMaterial?: string
): { cuWeightKgPerKm: number; alWeightKgPerKm: number } {
  const isAlu =
    conductorMaterial?.toLowerCase().includes('alu') ||
    desc.toLowerCase().includes('al /') ||
    desc.toLowerCase().includes('al/');
  const coreMatch = desc.match(/(\d+)\s*[xX*]\s*(\d+)/);
  const cores = coreMatch ? parseInt(coreMatch[1], 10) : 1;
  const sizeMatch = desc.match(/(\d+(?:\.\d+)?)\s*mm/i);
  const size = coreMatch ? parseInt(coreMatch[2], 10) : (sizeMatch ? parseFloat(sizeMatch[1]) : 300);

  const totalCrossSection = cores * size;
  if (isAlu) {
    return {
      cuWeightKgPerKm: 0,
      alWeightKgPerKm: Math.round(totalCrossSection * 2.75 * 100) / 100,
    };
  } else {
    // Copper density ~8.89 g/cm3 with stranding factor ~0.988 for compact RMC -> ~8.78289 kg/(km*mm2)
    return {
      cuWeightKgPerKm: Math.round(totalCrossSection * 8.7828916 * 100) / 100,
      alWeightKgPerKm: 0,
    };
  }
}

const INCOTERM_CODES = new Set(['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP']);

export function cleanDeliveryDestination(destination?: string | null): string {
  let dest = text(destination);
  dest = dest.replace(/^(?:UK\s*\/\s*|DAP\s*\/\s*)+/gi, '').trim();
  dest = dest.replace(/^UK\s*\/\s*/i, '').trim();
  // The incoterm is printed in front of the place ("CIF …"), so an incoterm segment inside the place is a repeat.
  // The portal's destinations read "NETHERLANDS - CIF - ROTTERDAM".
  dest = dest.split(' - ').filter((part) => !INCOTERM_CODES.has(part.trim().toUpperCase())).join(' - ');
  dest = dest
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part && !INCOTERM_CODES.has(part.toUpperCase()))
    .join(' / ');
  return dest;
}

export function resolveOfferIncotermAndDestination(input: {
  quotationIncoterms?: string | null;
  inquiryIncoterms?: string | null;
  metaIncoterms?: string | null;
  quotationShipTo?: string | null;
  metaDestination?: string | null;
  inquiryDeliveryTerms?: string | null;
}): { incoterms: string | null; destination: string | null } {
  const incoterms =
    text(input.quotationIncoterms) ||
    text(input.inquiryIncoterms) ||
    text(input.metaIncoterms) ||
    null;
  const rawDest =
    text(input.quotationShipTo) ||
    text(input.metaDestination) ||
    text(input.inquiryDeliveryTerms);
  const cleaned = rawDest ? cleanDeliveryDestination(rawDest) : '';
  return {
    incoterms,
    destination: cleaned || null,
  };
}

export function grandTotalLabel(incoterm?: string | null, destination?: string | null): string {
  const inc = text(incoterm);
  const dest = cleanDeliveryDestination(destination);
  if (inc && dest) return `Grand Total ${inc} ${dest}`;
  if (inc) return `Grand Total ${inc}`;
  if (dest) return `Grand Total ${dest}`;
  return 'Grand Total';
}

export function shippingLabel(incoterm?: string | null, destination?: string | null): string {
  const inc = text(incoterm);
  const dest = cleanDeliveryDestination(destination);
  if (inc && dest) return `Shipping (${inc} ${dest})`;
  if (inc) return `Shipping (${inc})`;
  if (dest) return `Shipping (${dest})`;
  return 'Shipping';
}

export function offerValidityLabel(issuedAt: Date, validUntil: Date | null): string {
  if (!validUntil) return NOT_SET;
  const hours = Math.round((validUntil.getTime() - issuedAt.getTime()) / 3_600_000);
  if (!Number.isFinite(hours) || hours <= 0) return NOT_SET;
  if (hours <= 72) return `${hours} Hours`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function buildPriceAdjustmentSnapshot(input: {
  copperBase?: unknown;
  aluminiumBase?: unknown;
  currency?: string | null;
  unitBasis?: string | null;
  issuedAt: string;
}): PriceAdjustmentSnapshot {
  return {
    formula: PRICE_ADJUSTMENT_FORMULA,
    copperBase: num(input.copperBase),
    aluminiumBase: num(input.aluminiumBase),
    currency: text(input.currency) || null,
    unitBasis: text(input.unitBasis) || null,
    conductorWeightBasis: 'kg/km',
    issuedAt: input.issuedAt,
  };
}

function moneyClause(base: number, currency: string | null, unitBasis: string | null, metal: string): string {
  // "USD/MT" beside "USD" would print the currency twice.
  const basis = currency && unitBasis?.toUpperCase().startsWith(`${currency.toUpperCase()}/`) ? `/${unitBasis.slice(currency.length + 1)}` : unitBasis;
  const unit = basis ? ` ${basis}` : '';
  const cur = currency ? `${currency} ` : '';
  return `${metal} price of ${cur}${base}${unit}`.replace(/\s+/g, ' ').trim();
}

export function buildOfferGreeting(input: {
  contactPerson?: string | null;
  signerName?: string | null;
  signerTitle?: string | null;
  template?: CommercialOfferTemplate;
}): OfferGreetingSnapshot {
  const template = input.template || ENERGYA_COMMERCIAL_OFFER_TEMPLATE;
  const first = firstNameFromContact(input.contactPerson);
  const signerName = text(input.signerName) || template.defaultSalesContact.name;
  const signerTitle = text(input.signerTitle) || template.defaultSalesContact.title;
  return {
    salutation: first ? `Dear ${first},` : 'Dear Valued Customer,',
    body: template.greeting.body,
    signOff: template.greeting.signOff,
    signerName,
    signerTitle,
    companyName: template.company.legalName,
  };
}

export function buildOfferSalesContact(input: {
  name?: string | null;
  title?: string | null;
  email?: string | null;
  telephone?: string | null;
  mobile?: string | null;
  template?: CommercialOfferTemplate;
}): OfferSalesContactBlock {
  const template = input.template || ENERGYA_COMMERCIAL_OFFER_TEMPLATE;
  const fallback = template.defaultSalesContact;
  return {
    companyName: template.company.legalName,
    name: text(input.name) || fallback.name,
    title: text(input.title) || fallback.title,
    email: text(input.email) || fallback.email,
    telephone: text(input.telephone) || fallback.telephone,
    mobile: text(input.mobile) || fallback.mobile,
  };
}

export function buildCommercialTerms(input: {
  priceAdjustment: PriceAdjustmentSnapshot;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  incoterm?: string | null;
  destination?: string | null;
  tolerancePercent?: number | null;
  /** The whole Tolerance clause (offerToleranceClauseText); wins over tolerancePercent when set. */
  toleranceText?: string | null;
  validityLabel: string;
  packingText?: string | null;
  template?: CommercialOfferTemplate;
}): CommercialTermSnapshot[] {
  const template = input.template || ENERGYA_COMMERCIAL_OFFER_TEMPLATE;
  const inc = text(input.incoterm);
  const dest = cleanDeliveryDestination(input.destination);
  const deliveryPlace = [inc, dest].filter(Boolean).join(' ');
  // Only the metal prices the offer has are named; a missing one is left out, never printed as "Not Set".
  const adjustment = input.priceAdjustment;
  const metals = ([['Copper', adjustment.copperBase], ['Aluminium', adjustment.aluminiumBase]] as const)
    .filter(([, base]) => base != null)
    .map(([metal, base]) => moneyClause(base as number, adjustment.currency, adjustment.unitBasis, metal));
  const basedOn = metals.length > 0 ? `Based on ${metals.join(' and ')}. ` : '';
  const tolerance = input.toleranceText
    ? input.toleranceText
    : input.tolerancePercent != null && Number.isFinite(input.tolerancePercent)
      ? `+/- ${input.tolerancePercent}% per drum.`
      : '+/- 5% per drum.';

  const clauses: Array<[CommercialTermCode, string]> = [
    [
      'PRICE_ADJUSTMENT',
      `${basedOn}Final prices shall be adjusted at the time of placing the order according to the following equation.`,
    ],
    ['PACKING', text(input.packingText) || template.packingDefault],
    ['TOLERANCE', tolerance],
    [
      'DELIVERY',
      text(input.deliveryTerms) ||
        (deliveryPlace ? `Cables will be delivered ${deliveryPlace}.` : 'Delivery follows the incoterm and destination on this quotation.'),
    ],
    ['DELIVERY_PERIOD', template.deliveryPeriodDefault],
    ['PAYMENT', text(input.paymentTerms) || template.paymentDefault],
    ['MANUFACTURER', template.manufacturerDefault],
    ['COUNTRY_OF_ORIGIN', template.countryOfOriginDefault],
    [
      'OFFER_VALIDITY',
      input.validityLabel && input.validityLabel !== NOT_SET
        ? `Our offer is valid for ${input.validityLabel.toLowerCase()} from its date.`
        : 'Offer validity: to be confirmed.',
    ],
    ['VAT', template.vatDefault],
    ['ACCEPTANCE', template.acceptanceDefault],
    ['WARRANTY', template.warrantyDefault],
  ];

  return clauses.map(([code, body]) => ({ code, title: TERM_TITLES[code], text: body }));
}

export function buildIssuedCommercialOfferDocument(input: {
  quotationNumber: string;
  versionNo: number;
  currency: string;
  validUntil?: Date | null;
  validityDays?: number | null;
  issuedAt: Date;
  incoterms?: string | null;
  destination?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  packingText?: string | null;
  tolerancePercent?: number | null;
  toleranceText?: string | null;
  copperBase?: unknown;
  aluminiumBase?: unknown;
  metalCurrency?: string | null;
  metalUnitBasis?: string | null;
  financialOfferSnapshotId?: string | null;
  productsTotal?: unknown;
  shipmentTotal?: unknown;
  /** Every group's freight is inside the cable prices (the freight row then names it instead of 0.00). */
  freightIncludedInPrices?: boolean;
  /** "1 x 20ft container": named on the freight row when the freight is charged beside the cables. */
  containerLabel?: string | null;
  /** The terms leave sea freight to the buyer: the document has no freight row. */
  hideShipping?: boolean;
  grandTotal?: unknown;
  customerName: string;
  customerCountry?: string | null;
  contactPerson?: string | null;
  customerReference?: string | null;
  quotationOwner?: string | null;
  ownerTitle?: string | null;
  ownerEmail?: string | null;
  ownerTelephone?: string | null;
  ownerMobile?: string | null;
  template?: CommercialOfferTemplate;
  lines: IssuedCommercialOfferLine[];
  draft?: boolean;
}): IssuedCommercialOfferDocument {
  const template = input.template || ENERGYA_COMMERCIAL_OFFER_TEMPLATE;
  const issuedAt = input.issuedAt.toISOString();
  const priceAdjustment = buildPriceAdjustmentSnapshot({
    copperBase: input.copperBase,
    aluminiumBase: input.aluminiumBase,
    currency: input.metalCurrency || input.currency,
    unitBasis: input.metalUnitBasis,
    issuedAt,
  });
  const validityLabel = offerValidityLabel(input.issuedAt, input.validUntil ?? null);
  const incoterms = text(input.incoterms) || null;
  const destination = text(input.destination) || null;
  const from = buildOfferSalesContact({
    name: input.quotationOwner,
    title: input.ownerTitle,
    email: input.ownerEmail,
    telephone: input.ownerTelephone,
    mobile: input.ownerMobile,
    template,
  });
  return {
    documentType: 'COMMERCIAL_OFFER',
    templateId: template.id,
    templateVersion: template.version,
    quotationNumber: input.quotationNumber,
    versionNo: input.versionNo,
    currency: input.currency,
    validUntil: input.validUntil ? input.validUntil.toISOString() : null,
    validityDays: input.validityDays ?? null,
    validityLabel,
    incoterms,
    destination,
    paymentTerms: text(input.paymentTerms) || null,
    deliveryTerms: text(input.deliveryTerms) || null,
    generatedAt: issuedAt,
    financialOfferSnapshotId: input.financialOfferSnapshotId ?? null,
    productsTotal: num(input.productsTotal),
    shipmentTotal: num(input.shipmentTotal),
    ...(offerFreightInCablePrices({ shipmentTotal: num(input.shipmentTotal), freightIncludedInPrices: input.freightIncludedInPrices })
      ? { freightIncludedInPrices: true }
      : {}),
    grandTotal: num(input.grandTotal),
    productsTotalLabel: 'Grand Total (Products)',
    grandTotalLabel: grandTotalLabel(incoterms, destination),
    shippingLabel: [shippingLabel(incoterms, destination), input.containerLabel].filter(Boolean).join(', '),
    ...(input.hideShipping ? { hideShipping: true } : {}),
    priceAdjustment,
    terms: buildCommercialTerms({
      priceAdjustment,
      paymentTerms: input.paymentTerms,
      deliveryTerms: input.deliveryTerms,
      incoterm: incoterms,
      destination,
      tolerancePercent: input.tolerancePercent ?? null,
      toleranceText: input.toleranceText ?? null,
      validityLabel,
      packingText: input.packingText,
      template,
    }),
    notes: [...template.notes],
    company: { ...template.company },
    from,
    greeting: buildOfferGreeting({
      contactPerson: input.contactPerson,
      signerName: from.name,
      signerTitle: from.title,
      template,
    }),
    footer: {
      pillars: template.footer.pillars.map((p) => ({ ...p })),
      sloganLines: [template.footer.sloganLines[0], template.footer.sloganLines[1]] as [string, string],
      documentLabel: template.footer.documentLabel,
    },
    customer: {
      customerName: text(input.customerName) || presentText(''),
      country: text(input.customerCountry) || null,
      contactPerson: text(input.contactPerson) || null,
      customerReference: text(input.customerReference) || null,
      quotationOwner: text(input.quotationOwner) || null,
    },
    lines: input.lines,
    draft: input.draft === true,
  };
}

export type HydratedCommercialOfferDocument = IssuedCommercialOfferDocument & {
  documentType: 'COMMERCIAL_OFFER';
  templateId: string;
  templateVersion: number;
  productsTotalLabel: string;
  notes: string[];
  company: OfferCompanyBlock;
  from: OfferSalesContactBlock;
  greeting: OfferGreetingSnapshot;
  footer: OfferFooterTemplate;
};

export function hydrateCommercialOfferDocument(value: IssuedCommercialOfferDocument): HydratedCommercialOfferDocument {
  const template = ENERGYA_COMMERCIAL_OFFER_TEMPLATE;
  const from = value.from || buildOfferSalesContact({ name: value.customer?.quotationOwner, template });
  return {
    ...value,
    documentType: 'COMMERCIAL_OFFER',
    templateId: value.templateId || template.id,
    templateVersion: value.templateVersion || template.version,
    productsTotalLabel: value.productsTotalLabel || 'Grand Total (Products)',
    notes: value.notes?.length ? value.notes : [...template.notes],
    company: value.company || { ...template.company },
    from,
    greeting: value.greeting || buildOfferGreeting({
      contactPerson: value.customer?.contactPerson,
      signerName: from.name,
      signerTitle: from.title,
      template,
    }),
    footer: value.footer || {
      pillars: template.footer.pillars.map((p) => ({ ...p })),
      sloganLines: [template.footer.sloganLines[0], template.footer.sloganLines[1]],
      documentLabel: template.footer.documentLabel,
    },
  };
}

export function commercialOfferHeading(draft: boolean | undefined): string {
  return draft ? 'DRAFT COMMERCIAL OFFER' : 'COMMERCIAL OFFER';
}

export function draftOfferDisclaimer(): string {
  return 'This draft is not an official issued quotation. It cannot be accepted as the customer offer.';
}

/** The marking printed on every draft offer, ahead of the disclaimer. */
export function draftOfferMarking(): string {
  return `${DRAFT_OFFER_NOT_ISSUED_LABEL}.`;
}

/**
 * "Quotation No." of an offer document: the number and revision, or "Draft" when the document carries no
 * number (a VIP offer before Sales issues it).
 */
export function offerQuotationNumberText(offer: { quotationNumber?: string | null; versionNo?: number | null }): string {
  const value = String(offer.quotationNumber || '').trim();
  if (!value || value === NOT_SET) return DRAFT_OFFER_NUMBER_LABEL;
  return `${value} REV.${offer.versionNo ?? 1}`;
}

export interface CommercialOfferDisplayInput {
  inquiry: {
    id: string;
    inquiryNumber?: string | null;
    inquiryDate?: string | null;
    customerName?: string | null;
    contactPerson?: string | null;
    customerReference?: string | null;
    currency?: string | null;
    incoterms?: string | null;
    paymentTerms?: string | null;
    deliveryTerms?: string | null;
    salesAgent?: string | null;
    quotationOwner?: string | null;
    commercialMetadata?: Record<string, unknown> | null;
    /** The current financial offer's shipment total; when set (an offer exists) it is used, even 0. */
    commercialOfferShipmentTotal?: number | string | null;
    lines?: Array<{
      id?: string;
      lineNumber: number;
      materialNumber?: string | null;
      cableDescription?: string | null;
      conductorMaterial?: string | null;
      requestedQuantity?: number | string | null;
      requestedLengthMeters?: number | string | null;
      cuttingLengthMeters?: number | string | null;
      cableTolerancePercent?: number | string | null;
      commercialLineTotal?: number | string | null;
      sellingPrice?: number | string | null;
      drumSchedule?: {
        rows?: Array<{ noOfDrums?: number; cuttingLengthM?: number }>;
      } | null;
    }> | null;
  };
  quotation?: {
    id?: string;
    quotationNumber?: string | null;
    versionNo?: number | null;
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
    lines?: Array<{
      id?: string;
      inquiryLineId?: string | null;
      lineNumber: number;
      materialNumber?: string | null;
      itemDescription?: string | null;
      plannedLengthM?: number | null;
      sellingPrice?: number | null;
    }> | null;
  } | null;
  freightTotal?: number | null;
  /** The screen's totals say every group's freight is inside the cable prices. */
  freightIncludedInPrices?: boolean;
}

export interface CommercialOfferDisplayResolution {
  source: 'ISSUED_SNAPSHOT' | 'LIVE_DRAFT';
  document: HydratedCommercialOfferDocument;
  unpricedLineNumbers: number[];
}

export interface AuthoritativeQuotationTotalsResult {
  productsTotal: number;
  linesSum: number;
  approvedSellingPrice: number | null;
  unpricedLineNumbers: number[];
  validForIssue: boolean;
  blockingMessage: string | null;
}

/**
 * Single authoritative products-total rule shared by issue validation (`issueV2Quotation`)
 * and commercial-offer document generation (`buildIssuedOfferForQuotation`).
 *
 * Operates strictly on the quotation's included `quotation.lines` (so in Mixed Inquiry V1,
 * pending custom lines excluded from `quotation.lines` do not block V1 issuance).
 */
export function resolveAuthoritativeOfferTotals(input: {
  quotationSellingPrice?: unknown;
  lines: ReadonlyArray<{
    lineNumber: number;
    lineTotal?: unknown;
  }>;
}): AuthoritativeQuotationTotalsResult {
  const approvedRaw = num(input.quotationSellingPrice);
  const approvedSellingPrice =
    approvedRaw != null && approvedRaw > 0
      ? Math.round(approvedRaw * 100) / 100
      : null;

  const lineEntries = input.lines.map((l) => {
    const val = num(l.lineTotal);
    return {
      lineNumber: l.lineNumber,
      lineTotal: val != null && val > 0 ? Math.round(val * 100) / 100 : null,
    };
  });

  const unpricedLineNumbers = lineEntries
    .filter((l) => l.lineTotal == null)
    .map((l) => l.lineNumber);
  const linesSum =
    Math.round(lineEntries.reduce((sum, l) => sum + (l.lineTotal ?? 0), 0) * 100) / 100;

  let blockingMessage: string | null = null;
  if (unpricedLineNumbers.length > 0 && approvedSellingPrice != null && linesSum <= 0) {
    blockingMessage = `Quotation has an approved total of ${approvedSellingPrice.toFixed(2)}, but line(s) ${unpricedLineNumbers.join(', ')} are missing per-line selling prices; price every included line before issuing.`;
  } else if (unpricedLineNumbers.length > 0) {
    blockingMessage = `Line(s) ${unpricedLineNumbers.join(', ')} are missing selling prices (included lines sum ${linesSum.toFixed(2)}${approvedSellingPrice != null ? ` vs approved total ${approvedSellingPrice.toFixed(2)}` : ''}); price every included cable before issuing.`;
  } else if (!(linesSum > 0)) {
    blockingMessage = 'The offer total is 0.00: price every cable (Costing) before issuing it to the customer.';
  } else if (approvedSellingPrice != null && Math.abs(linesSum - approvedSellingPrice) > 0.01) {
    blockingMessage = `Approved quotation total (${approvedSellingPrice.toFixed(2)}) does not match the sum of priced line totals (${linesSum.toFixed(2)}); reconcile pricing before issuing.`;
  }

  const productsTotal =
    blockingMessage == null && approvedSellingPrice != null
      ? approvedSellingPrice
      : linesSum;

  return {
    productsTotal,
    linesSum,
    approvedSellingPrice,
    unpricedLineNumbers,
    validForIssue: blockingMessage == null,
    blockingMessage,
  };
}

function parseOfferDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

/**
 * Single client/shared resolution rule for Commercial Offer header & document body:
 * - Issued quotation -> reads exclusively from the frozen `commercialOfferSnapshot`.
 * - Draft quotation -> reads live from inquiry + quotation with zero invented defaults
 *   and zero pro-rata redistribution of unpriced lines.
 */
export function resolveCommercialOfferDisplayDocument(
  input: CommercialOfferDisplayInput
): CommercialOfferDisplayResolution {
  const { inquiry, quotation, freightTotal, freightIncludedInPrices } = input;
  const snapshot = quotation?.commercialOfferSnapshot as IssuedCommercialOfferDocument | null | undefined;
  if (quotation?.issuedAt && snapshot && typeof snapshot === 'object' && Array.isArray(snapshot.lines)) {
    const hydrated = hydrateCommercialOfferDocument({ ...snapshot, draft: false });
    return {
      source: 'ISSUED_SNAPSHOT',
      document: hydrated,
      unpricedLineNumbers: hydrated.lines
        .filter((l) => l.lineTotal == null)
        .map((l) => l.lineNumber),
    };
  }

  const meta = (inquiry.commercialMetadata || {}) as Record<string, unknown>;
  const { incoterms, destination } = resolveOfferIncotermAndDestination({
    quotationIncoterms: quotation?.incoterms,
    inquiryIncoterms: inquiry.incoterms,
    metaIncoterms: typeof meta.incoterms === 'string' ? meta.incoterms : null,
    quotationShipTo: quotation?.shipTo,
    metaDestination: typeof meta.deliveryDestination === 'string' ? meta.deliveryDestination : null,
    inquiryDeliveryTerms: inquiry.deliveryTerms,
  });

  const documentDate =
    parseOfferDate(quotation?.createdAt) ??
    parseOfferDate(inquiry.inquiryDate) ??
    new Date();
  const validUntilDate = parseOfferDate(quotation?.validUntil);
  const currency = text(inquiry.currency) || NOT_SET;

  // A VIP's offer reads as before.
  const vipOffer = canCalculateInquiry(inquiry);
  const toleranceLines = ((inquiry.lines || []) as OfferToleranceLine[]).map((l) => (vipOffer ? l : withSavedDrumTolerance(l)));
  const perLineTolerance = offerTolerancesDiffer(toleranceLines);
  const lines: IssuedCommercialOfferLine[] = (inquiry.lines || []).map((l, idx) => {
    const scheduleTotalM = Array.isArray(l.drumSchedule?.rows)
      ? l.drumSchedule!.rows.reduce(
          (sum, r) => sum + (Number(r.noOfDrums) || 0) * (Number(r.cuttingLengthM) || 0),
          0
        )
      : 0;
    const totalM =
      scheduleTotalM > 0
        ? scheduleTotalM
        : Number(l.requestedLengthMeters) > 0
          ? Number(l.requestedLengthMeters)
          : 0;
    const moqKm = totalM > 0 ? Math.round((totalM / 1000) * 1000) / 1000 : null;
    const drumsCount = Array.isArray(l.drumSchedule?.rows)
      ? l.drumSchedule!.rows.reduce((sum, r) => sum + (Number(r.noOfDrums) || 0), 0)
      : Number(l.requestedQuantity) > 0
        ? Number(l.requestedQuantity)
        : 0;
    const cuttingM =
      Array.isArray(l.drumSchedule?.rows) && Number(l.drumSchedule!.rows[0]?.cuttingLengthM) > 0
        ? Number(l.drumSchedule!.rows[0].cuttingLengthM)
        : Number(l.cuttingLengthMeters) > 0
          ? Number(l.cuttingLengthMeters)
          : 0;

    const qLine =
      quotation?.lines?.find((ql) => (l.id && ql.inquiryLineId === l.id) || ql.lineNumber === l.lineNumber) ??
      quotation?.lines?.[idx];

    const explicitTotal =
      num(qLine?.sellingPrice) ??
      num(l.commercialLineTotal) ??
      num(l.sellingPrice);
    const lineTotal = explicitTotal != null && explicitTotal > 0 ? explicitTotal : null;
    const unitSellingPrice =
      lineTotal != null && moqKm != null && moqKm > 0
        ? Math.round((lineTotal / moqKm) * 100) / 100
        : null;

    const weights = extractConductorWeightFromDescription(l.cableDescription || '');
    const matCode = text(l.materialNumber);
    const descBase = text(l.cableDescription);
    const subParts = [
      matCode ? `Code: ${matCode}` : null,
      offerDrumsText(l.drumSchedule?.rows, { count: drumsCount, metres: cuttingM }, canCalculateInquiry(inquiry)),
    ].filter(Boolean);
    const itemDescription = withOfferLineTolerance(
      descBase && subParts.length > 0 ? `${descBase}\n${subParts.join(' · ')}` : descBase || NOT_SET,
      perLineTolerance ? offerLineToleranceLabel(toleranceLines[idx]) : null
    );

    return {
      lineNumber: l.lineNumber,
      itemDescription,
      moqKm,
      quantityUom: 'KM',
      cuWeightKgPerKm: weights.cuWeightKgPerKm > 0 ? weights.cuWeightKgPerKm : null,
      alWeightKgPerKm: weights.alWeightKgPerKm > 0 ? weights.alWeightKgPerKm : null,
      unitSellingPrice,
      lineTotal,
      materialNumber: matCode || null,
    };
  });

  const pricedTotal =
    Math.round(lines.reduce((sum, line) => sum + (line.lineTotal ?? 0), 0) * 100) / 100;
  // The freight shown on screen first; else the offer's shipment total whenever an offer exists (0 stays 0: costed
  // freight is inside the cable prices); the header's freight cost only without an offer.
  const shipmentNum =
    freightTotal != null && Number.isFinite(Number(freightTotal))
      ? Number(freightTotal)
      : offerDocumentShipmentTotal(inquiry.commercialOfferShipmentTotal, meta, currency, Boolean(freightIncludedInPrices));
  const grandTotal = Math.round((pricedTotal + (shipmentNum ?? 0)) * 100) / 100;

  const customerCountry =
    text(meta.customerCountry) ||
    text(meta.destinationCountryName) ||
    null;
  const customerRef =
    text(inquiry.customerReference) ||
    text(meta.customerReference) ||
    text(inquiry.inquiryNumber) ||
    null;
  // "From" is our side: an owner field that holds the customer's own contact (they created the request) is not it.
  const ownerName =
    [quotation?.quotationOwner, inquiry.quotationOwner, inquiry.salesAgent]
      .map((name) => text(name))
      .find((name) => name && name !== text(inquiry.contactPerson)) || null;

  const built = buildIssuedCommercialOfferDocument({
    // A live draft has no quotation number: the number appears once Sales issues the offer.
    quotationNumber: issuedOfferNumber(quotation) ?? '',
    versionNo: quotation?.versionNo ?? 1,
    currency,
    validUntil: validUntilDate,
    validityDays: quotation?.validityDays ?? null,
    issuedAt: documentDate,
    incoterms,
    destination,
    paymentTerms: text(quotation?.paymentTerms) || text(inquiry.paymentTerms) || null,
    deliveryTerms: text(quotation?.deliveryTerms) || text(inquiry.deliveryTerms) || null,
    // Same Tolerance clause as the issued offer (lines with no tolerance count as 0%).
    toleranceText: offerToleranceClauseText(toleranceLines),
    copperBase: meta.copperPriceRate,
    aluminiumBase: meta.aluminiumPriceRate,
    metalCurrency: text(meta.copperPriceCurrency) || currency,
    metalUnitBasis: text(meta.copperPriceUom) || null,
    productsTotal: pricedTotal,
    shipmentTotal: shipmentNum,
    freightIncludedInPrices,
    grandTotal,
    customerName: text(inquiry.customerName) || NOT_SET,
    customerCountry,
    contactPerson: text(inquiry.contactPerson) || null,
    customerReference: customerRef,
    quotationOwner: ownerName,
    lines,
    draft: true,
  });

  const hydrated = hydrateCommercialOfferDocument(applyTermsToOfferDocument(built, meta));
  return {
    source: 'LIVE_DRAFT',
    document: hydrated,
    unpricedLineNumbers: lines.filter((l) => l.lineTotal == null).map((l) => l.lineNumber),
  };
}

export function readIssuedCommercialOffer(value: unknown): IssuedCommercialOfferDocument | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Partial<IssuedCommercialOfferDocument>;
  if (!record.quotationNumber || !Array.isArray(record.terms) || !record.priceAdjustment) return null;
  return record as IssuedCommercialOfferDocument;
}

export function conductorWeightsFromCostingOutput(output: unknown): {
  cuWeightKgPerKm: number | null;
  alWeightKgPerKm: number | null;
} {
  if (!output || typeof output !== 'object') return extractConductorWeightsKgPerKm([]);
  const breakdown = (output as { materialBreakdown?: unknown }).materialBreakdown;
  if (!Array.isArray(breakdown)) return extractConductorWeightsKgPerKm([]);
  return extractConductorWeightsKgPerKm(
    breakdown.map((row) => {
      const record = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
      return {
        metalType: record.metalType == null ? null : String(record.metalType),
        consumptionPerKm:
          record.baseConsumptionPerKm != null ? Number(record.baseConsumptionPerKm) : Number(record.consumptionPerKm),
        consumptionUom: record.consumptionUom == null ? null : String(record.consumptionUom),
      };
    })
  );
}

export function formatOfferWeight(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return '-';
  return String(value);
}

export function formatOfferMoney(value: number | null | undefined, currency?: string | null): string {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const amount = Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${amount} ${currency}` : amount;
}

export function formatDocumentNumber(value: unknown, fractionDigits = 0): string {
  const n = presentNumeric(value);
  if (fractionDigits <= 0) {
    return n.toLocaleString(undefined, { maximumFractionDigits: 3 });
  }
  return n.toLocaleString(undefined, { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits });
}

/**
 * The freight row names the freight as inside the cable prices (instead of 0.00) when every group's freight is in
 * them and no freight amount is added on top. A freight amount above 0 is always shown as an amount.
 */
export function offerFreightInCablePrices(
  doc: { shipmentTotal?: number | null; freightIncludedInPrices?: boolean | null },
  screenSaysIncluded = false
): boolean {
  if (!(doc.freightIncludedInPrices || screenSaysIncluded)) return false;
  const amount = Number(doc.shipmentTotal ?? 0);
  return !(Number.isFinite(amount) && amount > 0);
}

/** The freight row's value: CUSTOMER_FREIGHT_IN_CABLE_PRICES when offerFreightInCablePrices, else the amount. */
export function offerShipmentValueText(doc: { shipmentTotal?: number | null; currency?: string | null; freightIncludedInPrices?: boolean | null }): string {
  return offerFreightInCablePrices(doc) ? CUSTOMER_FREIGHT_IN_CABLE_PRICES : formatDocumentMoney(doc.shipmentTotal, doc.currency);
}

export function formatDocumentMoney(value: unknown, currency?: string | null): string {
  const amount = formatDocumentNumber(value, 2);
  const code = text(currency);
  return code ? `${code} ${amount}` : amount;
}

/**
 * The single tolerance value of a set of lines (a line with no tolerance counts as 0%), or null when they
 * disagree. Offers now use offerToleranceClauseText, which prints each line's own value when lines differ;
 * this helper is kept for its tests only.
 */
export function offerTolerancePercent(lines: Array<{ cableTolerancePercent?: unknown }>): number | null {
  if (!lines.length) return null;
  const values = lines.map((line) => {
    if (line.cableTolerancePercent == null || line.cableTolerancePercent === '') return 0;
    const n = Number(line.cableTolerancePercent);
    return Number.isFinite(n) ? n : 0;
  });
  const first = values[0];
  return values.every((value) => Math.abs(value - first) < 0.0001) ? first : null;
}

/** A line as the offer's tolerance reads it: + from cableTolerancePercent, − from configurationPayload. */
export interface OfferToleranceLine {
  cableTolerancePercent?: unknown;
  configurationPayload?: unknown;
}

/** The Tolerance clause when the lines' tolerances differ: each line states its own in the table. */
export const OFFER_TOLERANCE_PER_LINE_TEXT = 'As stated for each line in the Commercial Offer table.';

/** A line's + and − tolerance for the offer; a side with no value counts as 0% (owner decision, 16 Dec 2026). */
export function offerLineTolerance(line: OfferToleranceLine): { plus: number; minus: number } {
  const payload =
    line.configurationPayload && typeof line.configurationPayload === 'object' && !Array.isArray(line.configurationPayload)
      ? (line.configurationPayload as Record<string, unknown>)
      : null;
  const raw = line.cableTolerancePercent;
  const t = resolveLineTolerance({
    cableTolerancePercent: typeof raw === 'number' || typeof raw === 'string' ? raw : raw == null ? null : Number(raw),
    configurationPayload: payload,
  });
  return { plus: t.plusPercent ?? 0, minus: t.minusPercent ?? 0 };
}

/**
 * The line with the tolerance the engineer saved with its drums, when the line itself has none (Cutting & Drums keeps it on each drum row).
 * A tolerance on the line wins. Drum rows that differ give the widest, which is what the customer may receive.
 */
export function withSavedDrumTolerance<T extends OfferToleranceLine & { drumSchedule?: unknown }>(line: T): T {
  if (line.cableTolerancePercent != null && line.cableTolerancePercent !== '') return line;
  const rows = (line.drumSchedule as { rows?: unknown } | null | undefined)?.rows;
  const list = Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
  const widest = (...keys: string[]) => {
    const found = list.map((r) => keys.map((k) => r?.[k]).find((v) => v != null && v !== '')).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
    return found.length ? Math.max(...found) : null;
  };
  const plus = widest('drumTolerancePositivePercent', 'drumTolerancePercent');
  if (plus === null) return line;
  const payload = line.configurationPayload && typeof line.configurationPayload === 'object' ? (line.configurationPayload as Record<string, unknown>) : {};
  const minus = payload.cableToleranceNegativePercent ?? widest('drumToleranceNegativePercent', 'drumTolerancePercent');
  return { ...line, cableTolerancePercent: plus, configurationPayload: { ...payload, cableToleranceNegativePercent: minus } };
}

/** "+/- 2% per drum" when both sides match, "+2% / -1% per drum" otherwise. */
export function formatOfferTolerance(t: { plus: number; minus: number }): string {
  return Math.abs(t.plus - t.minus) < 0.0001 ? `+/- ${t.plus}% per drum` : `+${t.plus}% / -${t.minus}% per drum`;
}

/** True when the lines do not all share one + and − tolerance (then each line prints its own). */
export function offerTolerancesDiffer(lines: OfferToleranceLine[]): boolean {
  if (lines.length < 2) return false;
  const first = offerLineTolerance(lines[0]);
  return lines.some((line) => {
    const t = offerLineTolerance(line);
    return Math.abs(t.plus - first.plus) >= 0.0001 || Math.abs(t.minus - first.minus) >= 0.0001;
  });
}

/**
 * The Tolerance clause (owner decisions, 16 Dec 2026): one value for every line ("+/- 0% per drum." when no
 * line has a tolerance); when the lines differ, each line states its own tolerance in the offer table and
 * the clause points there. Null for an offer with no lines (the template text then applies).
 */
export function offerToleranceClauseText(lines: OfferToleranceLine[]): string | null {
  if (!lines.length) return null;
  if (offerTolerancesDiffer(lines)) return OFFER_TOLERANCE_PER_LINE_TEXT;
  return `${formatOfferTolerance(offerLineTolerance(lines[0]))}.`;
}

interface OfferDrumRow {
  noOfDrums?: unknown;
  cuttingLengthM?: unknown;
}

/**
 * The drums of an offer line: each length with its own count ("8 Drums x 1465 m + 1 Drum x 280 m"), in the schedule's
 * order. Used by the issued document and by the page's live one. `whole`: the line's own drums when it has no schedule.
 * `vip`: a line whose drums are all one length reads exactly as before ("1 Drums x 500 m").
 */
export function offerDrumsText(rows: readonly OfferDrumRow[] | null | undefined, whole: { count: number; metres: number }, vip = false): string | null {
  const counts = new Map<number, number>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const count = Number(row?.noOfDrums) || 0;
    const metres = Number(row?.cuttingLengthM) || 0;
    if (count > 0 && metres > 0) counts.set(metres, (counts.get(metres) ?? 0) + count);
  }
  if (counts.size === 0 && whole.count > 0 && whole.metres > 0) counts.set(whole.metres, whole.count);
  if (counts.size === 0) return null;
  const asBefore = vip && counts.size === 1;
  return Array.from(counts, ([metres, count]) => `${count} ${count === 1 && !asBefore ? 'Drum' : 'Drums'} x ${metres} m`).join(' + ');
}

/** The text a line shows in the offer table when the lines' tolerances differ. */
export function offerLineToleranceLabel(line: OfferToleranceLine): string {
  return `Tolerance ${formatOfferTolerance(offerLineTolerance(line))}`;
}

/**
 * Adds a line's tolerance to its offer description: on the code sub-line ("Code: … · 6 Drums x 1000 m")
 * when the description ends with one, otherwise as a sub-line of its own (both print muted).
 */
export function withOfferLineTolerance(description: string, label: string | null): string {
  if (!label) return description;
  const parts = description.split('\n');
  if (parts.length > 1 && /^\s*Code:/i.test(parts[parts.length - 1])) {
    parts[parts.length - 1] = `${parts[parts.length - 1]} · ${label}`;
    return parts.join('\n');
  }
  return `${description}\n${label}`;
}
