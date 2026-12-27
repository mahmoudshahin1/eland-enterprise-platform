import { isOrdinaryQuotation } from '../domain/customerRequest';
import { quotationExtrasTotal } from '../domain/salesTerms';
import { DomainError } from '../platform/errors/domainError';
import { salesOrderReadiness } from '../domain/salesOrderCreation';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';
import type { RequestActor } from './auth';

/**
 * "Create Sales Order": Sales creates (confirms) the order for a quotation the customer has accepted.
 * The customer's approval prepared a DRAFT order; this releases it, marks the inquiry as ordered (which the
 * customer's Order step reads) and tells the customer. A second call for the same version is a conflict.
 * The notification runs after the commit and can never undo the order.
 */

export interface CreationQuotation {
  id: string;
  quotationNumber: string;
  versionNo: number;
  status: string;
  fulfillmentType: string | null;
  sellingPrice: number | null;
}

export interface CreationTarget {
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  customerName: string;
  customerMasterId: string | null;
  currency: string | null;
  metadata: unknown;
  portalLifecycle: string;
  quotation: CreationQuotation | null;
}

export interface ExistingOrder {
  id: string;
  salesOrderNumber: string;
  status: string;
}

export interface PersistedOrder {
  salesOrderId: string;
  salesOrderNumber: string;
  /** True when the draft order prepared at approval was confirmed instead of creating a new one. */
  adopted: boolean;
}

export interface SalesOrderCreationDeps {
  assertCanCreate(actor: RequestActor): void;
  loadTarget(inquiryId: string, actor: RequestActor): Promise<CreationTarget>;
  /**
   * B3: on a Sales quotation only its Sales owner, a Sales manager or an administrator creates the Sales Order
   * (throws a 403 DomainError otherwise). A no-op for an Eland (VIP) or customer inquiry.
   */
  assertCanActOnQuotation(actor: RequestActor, target: CreationTarget): Promise<void>;
  findActiveOrder(quotationId: string): Promise<ExistingOrder | null>;
  /** `actor`: B3, the write transaction checks the Sales owner again (a Change owner meanwhile wins: 403). */
  persist(input: {
    target: CreationTarget;
    existing: ExistingOrder | null;
    actor: RequestActor;
    releasedBy: string;
    releasedAt: string;
  }): Promise<PersistedOrder>;
  audit(entry: { actor: RequestActor; target: CreationTarget; order: PersistedOrder }): Promise<void>;
  notify(event: WorkflowNotificationEvent, context: WorkflowNotificationContext): Promise<unknown>;
  now(): Date;
}

export interface SalesOrderCreationResult extends PersistedOrder {
  warnings: string[];
}

const money = (value: number | null, currency: string | null) =>
  value && Number.isFinite(value) && value > 0
    ? `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency || ''}`.trim()
    : null;

export async function createSalesOrderForInquiry(
  actor: RequestActor,
  inquiryId: string,
  deps: SalesOrderCreationDeps,
  options: { expectedQuotationId?: string } = {}
): Promise<SalesOrderCreationResult> {
  deps.assertCanCreate(actor);
  const target = await deps.loadTarget(inquiryId, actor);
  await deps.assertCanActOnQuotation(actor, target);
  if (options.expectedQuotationId && target.quotation && target.quotation.id !== options.expectedQuotationId) {
    throw new DomainError(
      'CONFLICT',
      `The Sales Order is created from the inquiry's current quotation ${target.quotation.quotationNumber} V${target.quotation.versionNo}, not from an earlier version.`,
      { reason: 'QUOTATION_NOT_CURRENT' }
    );
  }

  const readiness = salesOrderReadiness({
    quotationStatus: target.quotation?.status,
    portalLifecycle: target.portalLifecycle,
    fulfillmentType: target.quotation?.fulfillmentType,
    inquiryMetadata: target.metadata,
  });
  if (readiness.ready === false) {
    throw new DomainError(readiness.reason === 'ALREADY_ORDERED' ? 'CONFLICT' : 'BUSINESS_RULE_REQUIRED', readiness.message, {
      reason: readiness.reason,
    });
  }
  const quotation = target.quotation as CreationQuotation;

  const existing = await deps.findActiveOrder(quotation.id);
  const releasedAt = deps.now().toISOString();
  const order = await deps.persist({ target, existing, actor, releasedBy: actor.name || actor.email || 'Sales', releasedAt });

  const warnings: string[] = [];
  try {
    await deps.audit({ actor, target, order });
  } catch (err) {
    warnings.push(`audit failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    await deps.notify('SALES_ORDER_CREATED', {
      inquiryId: target.inquiryId,
      inquiryNumber: target.inquiryNumber,
      inquiryVersion: target.versionNo,
      customerName: target.customerName,
      customerMasterId: target.customerMasterId,
      quotationNumber: quotation.quotationNumber,
      quotationVersion: quotation.versionNo,
      grandTotalLabel: money(Number(quotation.sellingPrice) + (quotationExtrasTotal(Number(quotation.sellingPrice), target.metadata, target.currency) ?? 0), target.currency),
      salesOrderNumber: order.salesOrderNumber,
    });
  } catch (err) {
    warnings.push(`notification failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  // R13-3 (rule 11): Planning is view-only and is told of every new Sales Order. A failure never undoes the order.
  try {
    await deps.notify('SALES_ORDER_CREATED_TO_PLANNING', {
      inquiryId: target.inquiryId,
      inquiryNumber: target.inquiryNumber,
      inquiryVersion: target.versionNo,
      customerName: target.customerName,
      customerMasterId: target.customerMasterId,
      quotationNumber: quotation.quotationNumber,
      quotationVersion: quotation.versionNo,
      salesOrderNumber: order.salesOrderNumber,
      salesOrderId: order.salesOrderId,
    });
  } catch (err) {
    warnings.push(`planning notification failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  // An ordinary quotation: the Technical Office that prepared it is told too. A VIP inquiry keeps its notices as they were.
  if (isOrdinaryQuotation({ id: target.inquiryId, commercialMetadata: target.metadata })) {
    try {
      await deps.notify('SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE', {
        inquiryId: target.inquiryId,
        inquiryNumber: target.inquiryNumber,
        inquiryVersion: target.versionNo,
        customerName: target.customerName,
        customerMasterId: target.customerMasterId,
        salesOrderNumber: order.salesOrderNumber,
      });
    } catch (err) {
      warnings.push(`Technical Office notification failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { ...order, warnings };
}

/** A quotation revision named by id or number (legacy POST /api/sales-orders/from-quotation/:quotationRevisionId). */
export interface QuotationRevisionRef {
  id: string;
  inquiryId: string;
  quotationNumber: string;
  versionNo: number;
  /** The inquiry's current version (not superseded). */
  isCurrent: boolean;
}

export interface SalesOrderFromQuotationDeps extends SalesOrderCreationDeps {
  findQuotation(idOrNumber: string): Promise<QuotationRevisionRef | null>;
}

/**
 * Design decision #5: the legacy "from quotation" path is the same use case as "Create Sales Order" — one Sales Order
 * per accepted quotation version, numbered SO26-00001…, 409 on a second call, customer told after the commit.
 */
export async function createSalesOrderForQuotation(
  actor: RequestActor,
  quotationRef: string,
  deps: SalesOrderFromQuotationDeps
): Promise<SalesOrderCreationResult> {
  deps.assertCanCreate(actor);
  const quotation = await deps.findQuotation(quotationRef);
  if (!quotation) throw new DomainError('NOT_FOUND', `Quotation ${quotationRef} not found.`);
  if (!quotation.isCurrent) {
    throw new DomainError(
      'CONFLICT',
      `Quotation ${quotation.quotationNumber} V${quotation.versionNo} is superseded; create the Sales Order from the current version.`,
      { reason: 'QUOTATION_NOT_CURRENT' }
    );
  }
  return createSalesOrderForInquiry(actor, quotation.inquiryId, deps, { expectedQuotationId: quotation.id });
}
