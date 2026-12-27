import { withoutLaggingState } from '../domain/lagging/laggingStorage';
import { presentCustomerCostingFromLine } from '../domain/calculationCompleteness';
import { readCancelRequest } from '../domain/inquiryCancelRequest';
import { KEPT_SALES_PRICE_TERMS_KEY } from '../domain/salesPriceTerms';
import type { RequestActor } from './auth';
import { costingTotalsOnly } from './bomAccess';
import { customerOfferNumberLabel } from '../domain/quotationDraftNumber';
import { visibleLineAttachments, withVisibleLineAttachments } from './lineAttachmentVisibility';

/**
 * R13-18: what a VIP customer is sent. By the owner's decision a VIP customer sees their own costing figures and prices, so their answers stay
 * exactly as they were: the rules below are the customer rules as they stood before R13-18, word for word. Do not add the ordinary customer's
 * allow list here. (One key less since 3F question 9: the source offer's number, reserved before issue.) Used only through commercialProjection.ts, for an actor isVipCustomer() accepts.
 */
type InquiryRecord = {
  lines?: Array<Record<string, unknown>>;
  quotations?: Array<Record<string, unknown>>;
  commercialMetadata?: unknown;
  [key: string]: unknown;
};

const CUSTOMER_HIDDEN_LINE_FIELDS = new Set([
  'costingRunId',
  'costingReadinessStatus',
  'costingCalculationId',
  'materialCost',
  'materialCostCurrency',
  'unitCost',
  'totalCost',
  'margin',
  'marginPercent',
  'internalComments',
  // R13-7A: a customer reads the packing type and the coil type of a cable; the reel, the plan (weights, pallets, alarms) stay internal.
  'packingEnabled',
  'packingPlan',
  'reelCode',
]);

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
  'preferredContainerCount',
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

function projectCommercialMetadataForActor(metadata: unknown, actor: RequestActor): unknown {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata ?? null;
  if (canViewInternalInquiryCosts(actor)) return metadata;
  const source = metadata as Record<string, unknown>;
  const visible: Record<string, unknown> = {};
  for (const key of CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS) {
    if (key in source) visible[key] = source[key];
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
  return visible;
}

const CUSTOMER_HIDDEN_ORDER_FIELDS = [
  'createdBy',
  'idempotencyKey',
  'integrationStatus',
  'd365SyncStatus',
  'd365SalesOrderId',
  'd365Error',
  'revisionNote',
  'commitmentId',
  'quotationId',
  'supersedesSalesOrderId',
  'availableStockQuantity',
  'configurationId',
  'bomVersion',
];
const CUSTOMER_HIDDEN_ORDER_LINE_FIELDS = [
  'costingRunId',
  'costingCalculationId',
  'costingRunNumber',
  'costingCalculationNumber',
  'lineageSnapshot',
  'materialCost',
  'marginPercent',
  'commitmentId',
  'quotationId',
  'supersedesSalesOrderId',
  'availableStockQuantity',
  'configurationId',
  'bomVersion',
];

function isCustomerHiddenOrderKey(key: string, exact: readonly string[]): boolean {
  return exact.includes(key) || /^d365/i.test(key);
}

function omitKeys<T extends Record<string, unknown>>(row: T, keys: readonly string[]): T {
  const copy: Record<string, unknown> = { ...row };
  for (const key of Object.keys(copy)) {
    if (isCustomerHiddenOrderKey(key, keys)) delete copy[key];
  }
  return copy as T;
}

/** Sales Order for the actor: internal users get everything; customers lose costing lineage and ERP bookkeeping. */
export function projectSalesOrderForActor<T extends { lines?: unknown }>(order: T, actor: RequestActor): T {
  if (actor.userType !== 'customer' || !order || typeof order !== 'object') return order;
  const projected = omitKeys(order as unknown as Record<string, unknown>, CUSTOMER_HIDDEN_ORDER_FIELDS);
  // Until Sales approves the document the customer sees the preliminary order: system fields only.
  if (!projected.documentApprovedAt) delete projected.formDetails;
  delete projected.documentApprovedBy;
  if (Array.isArray(projected.lines)) {
    projected.lines = (projected.lines as Array<Record<string, unknown>>).map((line) => omitKeys(line, CUSTOMER_HIDDEN_ORDER_LINE_FIELDS));
  }
  return projected as unknown as T;
}

export function projectSalesOrderListForActor<T extends { lines?: unknown }>(orders: T[], actor: RequestActor): T[] {
  return orders.map((order) => projectSalesOrderForActor(order, actor));
}

/**
 * A line's costing result (bomAccess.ts). Owner decision, 24 Dec 2026 (3F question 3): a VIP customer reads their own cost figures again: every
 * total, the margin and the price, without a material line. `bomReadable` is canReadBomOfQuotation for the record it belongs to.
 */
export function projectLineCostingForActor<T>(payload: T, actor: RequestActor, bomReadable: boolean): T {
  if (!payload || typeof payload !== 'object') return payload;
  return bomReadable && actor.userType !== 'customer' ? payload : costingTotalsOnly(payload);
}

/** The stored calculation of a line: for whoever does not read the BOM, without the engine's own copies of its input (materials and prices). */
export function projectLineCalculationForActor<T extends { outputSnapshot: unknown; inputSnapshot?: unknown; referenceSnapshot?: unknown; snapshots?: unknown }>(calculation: T, actor: RequestActor, bomReadable: boolean) {
  const { inputSnapshot: _input, referenceSnapshot: _reference, snapshots: _snapshots, ...kept } = calculation;
  return { ...(bomReadable ? calculation : kept), outputSnapshot: projectLineCostingForActor(calculation.outputSnapshot, actor, bomReadable) };
}

export function canViewInternalInquiryCosts(actor: RequestActor): boolean {
  if (actor.userType !== 'customer') return true;
  return false;
}

export function projectInquiryForActor<T extends InquiryRecord>(
  inquiry: T,
  actor: RequestActor
): T {
  if (canViewInternalInquiryCosts(actor)) {
    return withVisibleLineAttachments(actor, inquiry);
  }

  const projected = { ...inquiry } as T;
  projected.commercialMetadata = projectCommercialMetadataForActor(
    inquiry.commercialMetadata,
    actor
  ) as T['commercialMetadata'];

  if (Array.isArray(inquiry.lines)) {
    projected.lines = inquiry.lines.map((line) => {
      const next = { ...line };
      const customerCosting = presentCustomerCostingFromLine({
        costingCalculationId: line.costingCalculationId,
        costingCalculated: line.costingCalculated,
        costingReadinessStatus: line.costingReadinessStatus,
        v2CurrentSnapshotId: line.v2CurrentSnapshotId,
        importedEngineeringReady: Boolean(line.importedEngineeringReady),
      });
      next.costingCalculated = customerCosting.calculated;
      next.customerCostingStatus = customerCosting.status;
      // R13-7B: the lagging choices of a cable are internal (the customer pages are unchanged).
      if ('configurationPayload' in next) next.configurationPayload = withoutLaggingState(next.configurationPayload);
      if (Array.isArray(next.attachments)) {
        next.attachments = visibleLineAttachments(actor, next.attachments as Array<{ kind: string }>);
      }
      for (const field of CUSTOMER_HIDDEN_LINE_FIELDS) {
        delete next[field];
      }
      return next;
    }) as T['lines'];
  }

  if (Array.isArray(inquiry.quotations)) {
    projected.quotations = inquiry.quotations.map((q) => {
      const next = { ...q };
      // The customer reads the quotation number only once Sales issued the offer; before that it is "Draft".
      if ('quotationNumber' in next) {
        next.quotationNumber = customerOfferNumberLabel(next as { quotationNumber?: string | null; issuedAt?: Date | string | null });
      }
      delete next.materialCostTotal;
      delete next.sellingPrice;
      delete next.commercialPricingStatus;
      return withoutSalesTerms(next);
    }) as T['quotations'];
  }

  return projected;
}

const SALES_TERMS_KEYS: ReadonlySet<string> = new Set(['salesMarginPercent', 'salesDiscountPercent', KEPT_SALES_PRICE_TERMS_KEY]);
/** The same figures, and the words that repeat them, in the price snapshot and the approval, when Sales entered them on that quotation (Eland's own quotations never carry them). */
const ENTERED_SNAPSHOT_KEYS: ReadonlySet<string> = new Set(['percentageValue', 'discountPercentage', 'discountAmount', 'baseSellingPrice', 'resolutionReason', 'approvalReason']);

const carriesTerms = (row: Record<string, unknown> | null): boolean => row?.salesMarginPercent != null || row?.salesDiscountPercent != null;

/** The margin and discount Sales entered are internal: off a record and everything inside it, for every customer reader.
 * A record without them comes back as it is, the same object. */
export function withoutSalesTerms<T>(value: T, entered = false): T {
  if (Array.isArray(value)) {
    const items = value.map((v) => withoutSalesTerms(v, entered));
    return items.some((v, i) => v !== value[i]) ? (items as T) : value;
  }
  // Only plain objects: a date or a Prisma decimal stays what it is.
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const row = value as Record<string, unknown>;
  const here = entered || carriesTerms(row);
  const kept = Object.entries(value)
    // The manager's reason goes whenever there is one: a header sent without its lines cannot show that only a line carries terms.
    .filter(([key, v]) => !SALES_TERMS_KEYS.has(key) && !(here && ENTERED_SNAPSHOT_KEYS.has(key)) && !(key === 'pricingAlarmApprovalReason' && v != null))
    .map(([key, v]) => [key, withoutSalesTerms(v, here), v] as const);
  const same = kept.length === Object.keys(value).length && kept.every(([, now, before]) => now === before);
  return same ? value : (Object.fromEntries(kept.map(([key, now]) => [key, now])) as T);
}

export function projectInquiryListForActor<T extends InquiryRecord>(
  inquiries: T[],
  actor: RequestActor
): T[] {
  return inquiries.map((row) => projectInquiryForActor(row, actor));
}

export function projectQuotationListForActor<T extends { inquiry?: InquiryRecord | null }>(
  quotations: T[],
  actor: RequestActor
): T[] {
  return quotations.map((quotation) => {
    if (!quotation) return quotation;
    const own = canViewInternalInquiryCosts(actor) ? quotation : withoutSalesTerms(quotation);
    return own.inquiry ? { ...own, inquiry: projectInquiryForActor(own.inquiry, actor) } : own;
  });
}
