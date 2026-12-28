import { withoutLaggingState } from '../domain/lagging/laggingStorage';
import { QUOTATION_FREIGHT_META_KEY, freightAmountOnly } from '../domain/costing/quotationFreight';
import { presentCustomerCostingFromLine } from '../domain/calculationCompleteness';
import { readCancelRequest } from '../domain/inquiryCancelRequest';
import type { RequestActor } from './auth';
import { activityEventFor, commercialRecordFor, costingForCustomer, costingTotalsOnly } from './bomAccess';
import { customerOfferNumberLabel, isOfferIssued } from '../domain/quotationDraftNumber';
import { visibleLineAttachments, withVisibleLineAttachments } from './lineAttachmentVisibility';
import * as vipView from './vipCustomerProjection';

type InquiryRecord = {
  lines?: Array<Record<string, unknown>>;
  quotations?: Array<Record<string, unknown>>;
  commercialMetadata?: unknown;
  [key: string]: unknown;
};

/**
 * R13-18: what a customer is sent is an ALLOW list, for every record in this file. A column that is not named here does not leave the
 * server for a customer, so a new column is hidden until someone decides otherwise. Costs, margins, pricing rules, costing ids, lineage,
 * materials and internal notes are never named here.
 */
type Row = Record<string, unknown>;

/** Only an account known to be internal reads the internal view; a customer, or an actor whose type is not known, gets the customer view. */
export function isInternalActor(actor: RequestActor | null | undefined): boolean {
  return actor?.userType === 'internal';
}

/**
 * A VIP customer (owner's decision): they price for themselves and see their own costing figures, so every answer to them stays as it was
 * before R13-18 (vipCustomerProjection.ts). Ownership is checked for them as for everyone. Not known to be VIP means ordinary.
 */
export function isVipCustomer(actor: RequestActor | null | undefined): boolean {
  return actor?.userType === 'customer' && actor.vipCustomer === true;
}

const INTERNAL_JSON_KEY = /cost|margin|mark_?-?up|raw_?-?material|^bom(?!Governance)|pricing_?-?rule|lineage|^internal/i;
/** Header rates the customer typed or reads on the inquiry form: they are named after the raw material but are not our prices. */
const CUSTOMER_RATE_KEYS = new Set(['rawMaterialCurrency', 'rawMaterialExchangeRate']);

/** A free-form JSON value for a customer, without any key that names an internal figure, at every depth. */
export function withoutInternalJsonKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutInternalJsonKeys(item)) as T;
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const out: Row = {};
  for (const [key, item] of Object.entries(value)) {
    if (!INTERNAL_JSON_KEY.test(key) || CUSTOMER_RATE_KEYS.has(key)) out[key] = withoutInternalJsonKeys(item);
  }
  return out as T;
}

/** The named fields of a row, and nothing else. A field the row does not have is not invented. */
function pick(row: Row, fields: readonly string[]): Row {
  const out: Row = {};
  for (const field of fields) if (field in row) out[field] = row[field];
  return out;
}

const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const mapRows = (value: unknown, project: (row: Row) => Row): unknown => (Array.isArray(value) ? value.filter(isRow).map(project) : value);
/** Replaces one nested record, or a list of them, by its customer view. */
function projectNested(target: Row, source: Row, field: string, project: (row: Row) => Row): void {
  if (!(field in source)) return;
  const value = source[field];
  target[field] = Array.isArray(value) ? mapRows(value, project) : isRow(value) ? project(value) : null;
}

const OWNER_FIELDS = ['customerId', 'customerMasterId', 'customerName'] as const;
const STAMP_FIELDS = ['createdAt', 'updatedAt'] as const;
const DRUM_FIELDS = ['cuttingLengthMeters', 'numberOfCuts', 'drumType', 'drumSize', 'drumQuantity', 'drumLengthMeters', 'drumWeightKg'] as const;

const CUSTOMER_INQUIRY_FIELDS = [
  'id', 'inquiryNumber', ...OWNER_FIELDS, 'contactPerson', 'customerReference', 'inquiryDate', 'requestedDeliveryDate', 'currency', 'incoterms',
  'paymentTerms', 'deliveryTerms', 'projectName', 'status', 'notes', 'createdBy', 'modifiedBy', 'salesAgent', 'quotationOwner', 'versionNo', 'isCurrent',
  'supersedesInquiryId', 'inquiryGroupKey', 'quotedAt', 'salesOutcome', ...STAMP_FIELDS,
  // Added by the read model, all on the customer's side: where the request is, what is offered, whom to call.
  'stage', 'customerStage', 'customerContact', 'commercialProductsTotal', 'commercialValueState', 'commercialOfferShipmentTotal', 'commercialFreightCoverage',
] as const;

const CUSTOMER_INQUIRY_FILE_FIELDS = ['id', 'fileName', 'mimeType', 'byteSize', 'uploadedBy', 'createdAt', 'visibility', 'uploadedByDepartment'] as const;

const CUSTOMER_LINE_FIELDS = [
  'id', 'inquiryId', 'lineNumber', 'materialNumber', 'customerCode', 'itemCode', 'cableDescription', 'description2', 'conductor', 'voltage', 'conductorSize',
  'requestedQuantity', 'quantityUom', 'requestedLengthMeters', 'cuttingLengthMeters', 'drumType', 'cableTolerancePercent', 'cableAuthorityStatus',
  'technicalOfficeRequestId', 'status', 'notes', 'v2CurrentSnapshotId', 'v2CurrentCuttingPlanId', 'v2CurrentDrumPlanId',
  'commercialPricingState', 'commercialUnitPrice', 'commercialLineTotal',
  // R13-7A: the packing type and the coil type of a cable; the reel and the plan (weights, pallets, alarms) stay internal.
  'packingType', 'coilType', ...STAMP_FIELDS,
] as const;

const CUSTOMER_QUOTATION_FIELDS = [
  'id', 'quotationNumber', 'inquiryId', ...OWNER_FIELDS, 'contactPerson', 'versionNo', 'isCurrent', 'supersedesQuotationId', 'supersededByQuotationId', 'status',
  'currency', 'incoterms', 'paymentTerms', 'deliveryTerms', 'validUntil', 'validityDays', 'billTo', 'shipTo', 'requestedDeliveryDate', 'commercialApprovalStatus',
  'fulfillmentType', 'workflowChannel', 'issuedAt', 'inquiryVersionNo', 'technicalOfferStatus', 'commercialOfferStatus', 'customerDecision',
  'customerDecisionReason', 'customerDecisionAt', 'sellingPrice', ...STAMP_FIELDS,
] as const;

const CUSTOMER_QUOTATION_LINE_FIELDS = [
  'id', 'quotationId', 'lineNumber', 'inquiryLineId', 'materialNumber', 'itemDescription', 'quantity', 'quantityUom', 'lengthMeters', 'customerCableCode',
  'engineeringRevision', ...DRUM_FIELDS, 'sellingPrice', 'plannedLengthM', 'drumCount', 'createdAt',
] as const;

/** Of a line's price the customer reads the result only: never the rule, the percentage, the base price or the freight at cost. */
const CUSTOMER_PRICE_FIELDS = ['unitSellingPrice', 'finalSellingPrice', 'currency'] as const;

const CUSTOMER_ORDER_FIELDS = [
  'id', 'salesOrderNumber', 'inquiryId', 'agreementReleaseId', 'orderOrigin', 'orderFulfillmentMode', ...OWNER_FIELDS, 'customerReference', 'currency', 'paymentTerms',
  'deliveryTerms', 'incoterms', 'billTo', 'shipTo', 'requestedDeliveryDate', 'status', 'revisionNo', 'documentApprovedAt', ...STAMP_FIELDS,
  // Added by the read model for the customer's own orders page.
  'commercialOffer', 'projectName', 'inquiryNumber', 'salesAgent', 'productsTotal', 'freightTotal', 'grandTotal',
] as const;

const CUSTOMER_ORDER_LINE_FIELDS = [
  'id', 'salesOrderId', 'lineNumber', 'quotationLineId', 'materialNumber', 'itemCode', 'itemDescription', 'customerCableCode', 'quantity', 'quantityUom', 'unitPrice',
  'discountPercent', 'netPrice', 'lineAmount', 'engineeringRevision', 'lengthMeters', ...DRUM_FIELDS, 'createdAt',
] as const;

const CUSTOMER_COMMITMENT_FIELDS = [
  'id', 'commitmentNumber', 'quotationId', 'quotationNumber', 'quotationVersionNo', 'inquiryId', 'workflowChannel', ...OWNER_FIELDS, 'fulfillmentType', 'currency',
  'totalCommittedQuantity', 'totalCommittedAmount', 'quantityUom', 'orderedQuantity', 'remainingQuantity', 'effectiveDate', 'expirationDate', 'status', 'approvedAt',
  ...STAMP_FIELDS,
] as const;

const CUSTOMER_AGREEMENT_FIELDS = [
  'id', 'agreementNumber', 'commitmentId', 'quotationId', ...OWNER_FIELDS, 'currency', 'validFrom', 'validTo', 'status', 'integrationStatus', 'totalCommittedQuantity',
  'totalReleasedQuantity', 'remainingQuantity', 'quantityUom', ...STAMP_FIELDS,
] as const;

const CUSTOMER_AGREEMENT_LINE_FIELDS = [
  'id', 'agreementId', 'lineNumber', 'quotationLineId', 'materialNumber', 'itemDescription', 'customerCableCode', 'committedQuantity', 'releasedQuantity', 'remainingQuantity',
  'quantityUom', 'unitPrice', 'engineeringRevision', 'lengthMeters', 'cuttingLengthMeters', 'numberOfCuts', 'drumType', 'createdAt',
] as const;

const CUSTOMER_RELEASE_FIELDS = [
  'id', 'releaseNumber', 'agreementId', 'status', 'releaseDate', 'requestedDeliveryDate', 'shipTo', 'totalReleasedQuantity', 'quantityUom', ...STAMP_FIELDS,
] as const;

const CUSTOMER_RELEASE_LINE_FIELDS = [
  'id', 'releaseId', 'agreementLineId', 'lineNumber', 'quotationLineId', 'materialNumber', 'itemDescription', 'quantity', 'quantityUom', 'unitPrice', 'createdAt',
] as const;

const CUSTOMER_ACTIVITY_FIELDS = ['id', 'at', 'actorName', 'entity', 'entityId', 'action', 'message'] as const;

const CUSTOMER_CUSTOM_CABLE_FIELDS = [
  'id', 'customerId', 'inquiryId', 'inquiryLineId', 'advarisCode', 'customerCode', 'itemCode', 'description', 'outerDiameter', 'weightKgKm', 'status', 'visibility',
  'approvedAt', ...STAMP_FIELDS,
] as const;

const CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS = new Set([
  'transactionType',
  'organization',
  'exchangeRate',
  'rawMaterialCurrency',
  'rawMaterialExchangeRate',
  'copperPriceRate',
  'copperPriceUom',
  'copperPriceSource',
  'copperMarketQuoteDate',
  'aluminiumPriceRate',
  'aluminiumPriceUom',
  'aluminiumPriceSource',
  'aluminiumMarketQuoteDate',
  'metalPriceDate',
  'deliveryDestination',
  'destinationPortCode',
  'incoterms',
  'inquiryProcessCode',
  'inquiryProcessSource',
  'inquiryProcessAssignedAt',
  'workflowChannel',
  'requestedFulfillmentType',
  'submittedToSales',
  'commercialApprovalStatus',
  'productionStatus',
  'releasedToProductionAt',
  'releasedSalesOrderId',
  'salesOrderNumber',
  'submittedToSalesAt',
  'containerPickedBy',
  'containerNotice',
  'preferredContainerType',
  'salesApprovalStatus',
  'salesApprovedAt',
  'salesApprovedBy',
  'containerStudy',
  'cuttingPlan',
  'portalLifecycle',
  'displayInquiryNumber',
  'acceptedAt',
  'revisionDeadlineAt',
  'revisionReason',
  'copiedFromInquiryNumber',
  'copiedFromVersion',
  'contactPhone',
  'destinationCountryCode',
  'sourceQuotationId',
  'sourceQuotationVersion',
  'cancelReason',
  'canceledAt',
  'cancelNote',
  'headerLocked',
  'supersededByVersion',
  'supersededByInquiryId',
  'supersededAt',
  'versionChangeSummary',
  'supersededChangeSummary',
]);

function customerCommercialMetadata(metadata: unknown, issued: boolean): unknown {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata ?? null;
  const source = metadata as Record<string, unknown>;
  const visible: Record<string, unknown> = {};
  for (const key of CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS) {
    if (key in source) visible[key] = withoutInternalJsonKeys(source[key]);
  }
  // The customer's own cancel request and Sales' answer, without who at Sales decided it.
  const request = readCancelRequest(source);
  if (request) {
    visible.cancelRequest = {
      requestedAt: request.requestedAt,
      reason: request.reason,
      status: request.status,
      decidedAt: request.decidedAt,
      replyReason: request.replyReason,
    };
  }
  // Once the offer is issued, the freight it charges, as one amount: never the rates or who entered them.
  const freight = issued ? freightAmountOnly(source[QUOTATION_FREIGHT_META_KEY]) : null;
  if (freight) visible[QUOTATION_FREIGHT_META_KEY] = freight;
  return visible;
}

function customerQuotationLine(line: Row): Row {
  const out = pick(line, CUSTOMER_QUOTATION_LINE_FIELDS);
  projectNested(out, line, 'pricingSnapshot', (price) => pick(price, CUSTOMER_PRICE_FIELDS));
  return out;
}

/** An ordinary customer reads the price of an offer only once it is issued; until then it is still being worked on inside. */
function withoutUnissuedPrice(line: Row): Row {
  const { sellingPrice: _price, pricingSnapshot: _snapshot, ...rest } = line;
  return rest;
}

function customerQuotation(quotation: Row): Row {
  const out = pick(quotation, CUSTOMER_QUOTATION_FIELDS);
  projectNested(out, quotation, 'lines', customerQuotationLine);
  if ('issuedAt' in quotation && !isOfferIssued(quotation)) {
    delete out.sellingPrice;
    if (Array.isArray(out.lines)) out.lines = out.lines.filter(isRow).map(withoutUnissuedPrice);
  }
  projectNested(out, quotation, 'inquiry', customerInquiry);
  return out;
}

function customerSalesOrder(order: Row): Row {
  const out = pick(order, CUSTOMER_ORDER_FIELDS);
  // Until Sales approves the document the customer sees the preliminary order: system fields only.
  if (order.documentApprovedAt && 'formDetails' in order) out.formDetails = order.formDetails;
  projectNested(out, order, 'lines', (line) => pick(line, CUSTOMER_ORDER_LINE_FIELDS));
  projectNested(out, order, 'inquiry', (inquiry) => pick(inquiry, ['id', 'inquiryNumber', 'versionNo']));
  projectNested(out, order, 'quotation', customerQuotation);
  projectNested(out, order, 'commitment', customerCommitment);
  projectNested(out, order, 'agreementRelease', customerRelease);
  return out;
}

function customerCommitment(commitment: Row): Row {
  const out = pick(commitment, CUSTOMER_COMMITMENT_FIELDS);
  projectNested(out, commitment, 'quotation', customerQuotation);
  projectNested(out, commitment, 'salesOrders', customerSalesOrder);
  projectNested(out, commitment, 'salesAgreements', customerAgreement);
  return out;
}

function customerAgreement(agreement: Row): Row {
  const out = pick(agreement, CUSTOMER_AGREEMENT_FIELDS);
  projectNested(out, agreement, 'lines', (line) => pick(line, CUSTOMER_AGREEMENT_LINE_FIELDS));
  projectNested(out, agreement, 'releases', customerRelease);
  projectNested(out, agreement, 'commitment', customerCommitment);
  projectNested(out, agreement, 'quotation', customerQuotation);
  return out;
}

function customerRelease(release: Row): Row {
  const out = pick(release, CUSTOMER_RELEASE_FIELDS);
  projectNested(out, release, 'lines', (line) => pick(line, CUSTOMER_RELEASE_LINE_FIELDS));
  projectNested(out, release, 'salesOrder', customerSalesOrder);
  projectNested(out, release, 'agreement', customerAgreement);
  return out;
}

/** The record as it is for an internal reader (Sales: without Costing's scrap choices, which name materials) and for a VIP customer (who always received it whole here), the customer view for everyone else. */
function forActor<T>(record: T, actor: RequestActor, project: (row: Row) => Row): T {
  if (isInternalActor(actor)) return commercialRecordFor(actor, record);
  if (!isRow(record)) return record;
  // Whole as before for the VIP customer, except the margin and discount Sales enters: those are never a customer's.
  if (isVipCustomer(actor)) return vipView.withoutSalesTerms(record);
  return project(record) as T;
}

/** One quotation (offer), of either path: the customer reads what is offered to them, never how it was priced. */
export function projectQuotationForActor<T>(quotation: T, actor: RequestActor): T {
  return forActor(quotation, actor, customerQuotation);
}

/** Sales Order for the actor: internal users get everything; customers lose costing lineage and ERP bookkeeping. */
export function projectSalesOrderForActor<T extends { lines?: unknown }>(order: T, actor: RequestActor): T {
  if (isVipCustomer(actor)) return vipView.withoutSalesTerms(vipView.projectSalesOrderForActor(order, actor));
  return forActor(order, actor, customerSalesOrder);
}

/** The line or the inquiry a change answers with; only the ordinary customer gets less than the server stored. */
export function projectChangedLineForActor<T>(line: T, actor: RequestActor): T {
  return forActor(line, actor, customerInquiryLine);
}

export function projectChangedInquiryForActor<T>(inquiry: T, actor: RequestActor): T {
  const seen = forActor(inquiry, actor, customerInquiry);
  return isRow(seen) ? (withVisibleLineAttachments(actor, seen as { lines?: Array<Record<string, unknown>> }) as T) : seen;
}

export function projectCommitmentForActor<T>(commitment: T, actor: RequestActor): T {
  return forActor(commitment, actor, customerCommitment);
}

export function projectSalesAgreementForActor<T>(agreement: T, actor: RequestActor): T {
  return forActor(agreement, actor, customerAgreement);
}

export function projectAgreementReleaseForActor<T>(release: T, actor: RequestActor): T {
  return forActor(release, actor, customerRelease);
}

/** An event of an inquiry's activity: a customer reads what happened, not the stored values before and after it. */
export function projectActivityEventForActor<T>(event: T, actor: RequestActor): T {
  return forActor(activityEventFor(actor, event), actor, (row) => pick(row, CUSTOMER_ACTIVITY_FIELDS));
}

/** An approved custom cable: a customer reads their cable and its design, never its bill of materials. */
export function projectApprovedCustomCableForActor<T>(cable: T, actor: RequestActor): T {
  return forActor(cable, actor, (row) => {
    const out = pick(row, CUSTOMER_CUSTOM_CABLE_FIELDS);
    if ('designParameters' in row) out.designParameters = withoutInternalJsonKeys(row.designParameters);
    return out;
  });
}

/** One line of a "calculate the whole inquiry" answer: a customer gets no calculation or run id. */
export function projectCalculateLineForActor<T>(line: T, actor: RequestActor): T {
  return forActor(line, actor, (row) => pick(row, ['lineId', 'lineNumber', 'status', 'code', 'costingStatus', 'persisted', 'blockingReasons', 'errorCode', 'result']));
}

export function projectSalesOrderListForActor<T extends { lines?: unknown }>(orders: T[], actor: RequestActor): T[] {
  return orders.map((order) => projectSalesOrderForActor(order, actor));
}

/**
 * A line's costing result as this reader may see it (bomAccess.ts): a customer the status only (a VIP customer their cost figures), a reader of the BOM everything, and every
 * other internal user (Sales) the totals without a material line. `bomReadable` is canReadBomOfQuotation for the record it belongs to.
 */
export function projectLineCostingForActor<T>(payload: T, actor: RequestActor, bomReadable: boolean): T {
  if (!payload || typeof payload !== 'object') return payload;
  if (isVipCustomer(actor)) return vipView.projectLineCostingForActor(payload, actor, bomReadable);
  if (!isInternalActor(actor)) return costingForCustomer(payload) as T;
  return bomReadable ? payload : costingTotalsOnly(payload);
}

/** The stored calculation of a line: for whoever does not read the BOM, without the engine's own copies of its input (materials and prices). */
export function projectLineCalculationForActor<T extends { outputSnapshot: unknown; inputSnapshot?: unknown; referenceSnapshot?: unknown; snapshots?: unknown }>(calculation: T, actor: RequestActor, bomReadable: boolean) {
  if (!isInternalActor(actor) && !isVipCustomer(actor)) {
    const { status, costingDate } = calculation as Row;
    return { status, costingDate, outputSnapshot: projectLineCostingForActor(calculation.outputSnapshot, actor, false) };
  }
  const { inputSnapshot: _input, referenceSnapshot: _reference, snapshots: _snapshots, ...kept } = calculation;
  return { ...(bomReadable ? calculation : kept), outputSnapshot: projectLineCostingForActor(calculation.outputSnapshot, actor, bomReadable) };
}

export function canViewInternalInquiryCosts(actor: RequestActor): boolean {
  return isInternalActor(actor);
}

export function projectInquiryForActor<T extends InquiryRecord>(
  inquiry: T,
  actor: RequestActor
): T {
  if (canViewInternalInquiryCosts(actor)) {
    return withVisibleLineAttachments(actor, commercialRecordFor(actor, inquiry));
  }

  if (isVipCustomer(actor)) return vipView.projectInquiryForActor(inquiry, actor);
  return customerInquiry(inquiry) as T;
}

function customerInquiryLine(line: Row): Row {
  const out = pick(line, CUSTOMER_LINE_FIELDS);
  const customerCosting = presentCustomerCostingFromLine({
    costingCalculationId: line.costingCalculationId as string | null | undefined,
    costingCalculated: line.costingCalculated as boolean | undefined,
    costingReadinessStatus: line.costingReadinessStatus as string | null | undefined,
    v2CurrentSnapshotId: line.v2CurrentSnapshotId as string | null | undefined,
    importedEngineeringReady: Boolean(line.importedEngineeringReady),
  });
  out.costingCalculated = customerCosting.calculated;
  out.customerCostingStatus = customerCosting.status;
  // R13-7B: the lagging choices of a cable are internal (the customer pages are unchanged).
  if ('configurationPayload' in line) out.configurationPayload = withoutInternalJsonKeys(withoutLaggingState(line.configurationPayload));
  if ('drumSchedule' in line) out.drumSchedule = withoutInternalJsonKeys(line.drumSchedule);
  if (Array.isArray(line.attachments)) out.attachments = visibleLineAttachments(CUSTOMER_READER, line.attachments as Array<{ kind: string }>);
  return out;
}

/** Whoever is not internal reads files as a customer does. */
const CUSTOMER_READER: RequestActor = { userType: 'customer' };

/** An offer is being worked on inside for this request and has not gone out yet. */
const offerIsNotOut = (inquiry: Row) => Array.isArray(inquiry.quotations) && inquiry.quotations.length > 0 && !inquiry.quotations.some((q) => isRow(q) && q.isCurrent !== false && isOfferIssued(q));

function customerInquiry(inquiry: Row): Row {
  const out = pick(inquiry, CUSTOMER_INQUIRY_FIELDS);
  const notOut = offerIsNotOut(inquiry);
  // The price of an offer is worked out inside until it is issued: the customer reads it from then on.
  if (notOut) for (const field of ['commercialProductsTotal', 'commercialOfferShipmentTotal'] as const) if (field in out) out[field] = null;
  // The container study page shows no freight figure to this reader (3F question 8).
  out.freightHidden = true;
  if ('commercialMetadata' in inquiry) out.commercialMetadata = customerCommercialMetadata(
      inquiry.commercialMetadata,
      inquiry.status === 'QUOTED' || (Array.isArray(inquiry.quotations) && inquiry.quotations.some((q) => Boolean((q as Row).issuedAt)))
    );
  projectNested(out, inquiry, 'attachments', (file) => pick(file, CUSTOMER_INQUIRY_FILE_FIELDS));
  projectNested(out, inquiry, 'lines', (line) => {
    const row = customerInquiryLine(line);
    if (notOut) for (const field of ['commercialUnitPrice', 'commercialLineTotal']) if (field in row) row[field] = null;
    return row;
  });
  projectNested(out, inquiry, 'quotations', (quotation) => {
    const { sellingPrice: _price, ...row } = customerQuotation(quotation);
    // The customer reads the quotation number only once Sales issued the offer; before that it is "Draft".
    if ('quotationNumber' in row) row.quotationNumber = customerOfferNumberLabel(row as { quotationNumber?: string | null; issuedAt?: Date | string | null });
    return row;
  });
  return out;
}

export function projectInquiryListForActor<T extends InquiryRecord>(
  inquiries: T[],
  actor: RequestActor
): T[] {
  return inquiries.map((row) => projectInquiryForActor(row, actor));
}

/** What the issued offer document prints, named field by field: the stored snapshot also keeps internal notes. */
const OFFER_DOCUMENT_FIELDS = [
  'documentType', 'templateId', 'templateVersion', 'quotationNumber', 'versionNo', 'currency', 'validUntil', 'validityDays', 'validityLabel',
  'incoterms', 'destination', 'paymentTerms', 'deliveryTerms', 'generatedAt', 'productsTotal', 'shipmentTotal', 'freightIncludedInPrices',
  'grandTotal', 'productsTotalLabel', 'grandTotalLabel', 'shippingLabel', 'hideShipping', 'extraRows', 'priceAdjustment', 'terms', 'notes',
  'company', 'from', 'greeting', 'footer', 'customer', 'lines', 'draft',
];
const OFFER_DOCUMENT_LINE_FIELDS = [
  'lineNumber', 'itemDescription', 'moqKm', 'quantityUom', 'cuWeightKgPerKm', 'alWeightKgPerKm', 'unitSellingPrice', 'lineTotal', 'materialNumber',
];

function customerOfferDocument(snapshot: unknown): Row | null {
  if (!isRow(snapshot) || !Array.isArray(snapshot.lines)) return null;
  const out = pick(snapshot, OFFER_DOCUMENT_FIELDS);
  out.lines = snapshot.lines.filter(isRow).map((line) => pick(line, OFFER_DOCUMENT_LINE_FIELDS));
  return out;
}

/** The V2 offer page of a customer: its own shape, named field by field. */
export function projectV2QuotationForCustomer(quotation: Record<string, unknown> | null, seesPriceBeforeIssue = false) {
  if (!quotation) return null;
  const showPrice = seesPriceBeforeIssue || isOfferIssued(quotation);
  const lines = Array.isArray(quotation.lines) ? quotation.lines : [];
  return {
    id: quotation.id,
    // "Draft" until Sales issues the offer: the customer never sees a reserved number or the draft placeholder.
    quotationNumber: customerOfferNumberLabel(quotation as { quotationNumber?: string | null; issuedAt?: Date | null }),
    versionNo: quotation.versionNo,
    status: quotation.status,
    issuedAt: quotation.issuedAt,
    // Once issued, the screen shows the same stored offer as the PDF, not one built again from the inquiry.
    commercialOfferSnapshot: isOfferIssued(quotation) ? customerOfferDocument(quotation.commercialOfferSnapshot) : null,
    validUntil: quotation.validUntil,
    validityDays: quotation.validityDays,
    commercialPricingStatus: quotation.commercialPricingStatus,
    technicalOfferStatus: quotation.technicalOfferStatus,
    commercialOfferStatus: quotation.commercialOfferStatus,
    sellingPrice: showPrice ? quotation.sellingPrice : null,
    customerDecision: quotation.customerDecision,
    customerDecisionReason: quotation.customerDecisionReason,
    customerDecisionAt: quotation.customerDecisionAt,
    lines: lines.map((line: Record<string, unknown>) => ({
      id: line.id,
      lineNumber: line.lineNumber,
      itemDescription: line.itemDescription,
      plannedLengthM: line.plannedLengthM,
      sellingPrice: showPrice ? line.sellingPrice : null,
    })),
  };
}

export function projectQuotationListForActor<T extends { inquiry?: InquiryRecord | null }>(
  quotations: T[],
  actor: RequestActor
): T[] {
  if (isVipCustomer(actor)) return vipView.projectQuotationListForActor(quotations, actor);
  return quotations.map((quotation) => projectQuotationForActor(quotation, actor));
}
