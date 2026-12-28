/**
 * Sales Order document: Sales fills in the form fields the system does not derive, then approves the document.
 * Approval is one-time; after it the customer receives the full Sales Order PDF by e-mail (attachment) and a portal
 * notice. Delivery runs after the commit and never undoes the approval.
 */

import { Prisma } from '@prisma/client';
import { DomainError } from '../platform/errors/domainError';
import { normalizeSalesOrderFormDetails, SalesOrderFormValidationError, type SalesOrderFormDetails } from '../domain/salesOrderFormDetails';
import { buildSalesOrderDocument, type SalesOrderDocumentInput } from '../domain/salesOrderDocument';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';
import type { RequestActor } from './auth';

export interface DocumentOrder extends SalesOrderDocumentInput {
  id: string;
  inquiryId?: string | null;
  customerMasterId?: string | null;
  documentApprovedBy?: string | null;
}

export interface SalesOrderDocumentDeps {
  assertCanEdit(actor: RequestActor): void;
  load(idOrNumber: string, actor: RequestActor): Promise<DocumentOrder>;
  saveForm(id: string, form: SalesOrderFormDetails, by: string): Promise<DocumentOrder>;
  /** Sets the approval only when none exists yet; null when another request approved first. */
  markApproved(id: string, by: string, at: Date): Promise<DocumentOrder | null>;
  inquiryNumber(inquiryId: string | null | undefined): Promise<string | null>;
  renderPdf(order: DocumentOrder, printedBy: string, printedAt: Date): Promise<Buffer>;
  notify(event: WorkflowNotificationEvent, context: WorkflowNotificationContext): Promise<unknown>;
  audit(entry: { actor: RequestActor; order: DocumentOrder; action: string; message: string }): Promise<void>;
  now(): Date;
}

const actorLabel = (actor: RequestActor) => actor.name || actor.username || actor.email || 'Sales';

function assertEditable(order: DocumentOrder) {
  const status = String(order.status).toUpperCase();
  if (status === 'CANCELLED' || status === 'SUPERSEDED') {
    throw new DomainError('CONFLICT', `Sales Order ${order.salesOrderNumber} is ${status.toLowerCase()} and cannot be changed.`);
  }
  if (order.documentApprovedAt) {
    throw new DomainError('CONFLICT', `Sales Order ${order.salesOrderNumber} is already approved and sent to the customer.`, {
      reason: 'ALREADY_APPROVED',
    });
  }
}

export async function saveSalesOrderFormDetails(actor: RequestActor, idOrNumber: string, body: unknown, deps: SalesOrderDocumentDeps) {
  deps.assertCanEdit(actor);
  const order = await deps.load(idOrNumber, actor);
  assertEditable(order);
  let form: SalesOrderFormDetails;
  try {
    form = normalizeSalesOrderFormDetails(body);
  } catch (err) {
    if (err instanceof SalesOrderFormValidationError) {
      throw new DomainError('VALIDATION_FAILED', err.message, { problems: err.problems });
    }
    throw err;
  }
  return deps.saveForm(order.id, form, actorLabel(actor));
}

export async function approveSalesOrderDocument(actor: RequestActor, idOrNumber: string, deps: SalesOrderDocumentDeps) {
  deps.assertCanEdit(actor);
  const order = await deps.load(idOrNumber, actor);
  assertEditable(order);
  if (String(order.status).toUpperCase() !== 'CONFIRMED') {
    throw new DomainError('BUSINESS_RULE_REQUIRED', `Create (confirm) Sales Order ${order.salesOrderNumber} before approving its document.`);
  }
  const by = actorLabel(actor);
  const at = deps.now();
  const approved = await deps.markApproved(order.id, by, at);
  if (!approved) {
    throw new DomainError('CONFLICT', `Sales Order ${order.salesOrderNumber} is already approved and sent to the customer.`, {
      reason: 'ALREADY_APPROVED',
    });
  }

  const warnings: string[] = [];
  try {
    await deps.audit({ actor, order: approved, action: 'SALES_ORDER_DOCUMENT_APPROVED', message: `Sales Order ${approved.salesOrderNumber} document approved and sent to the customer` });
  } catch (err) {
    warnings.push(`audit failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    const pdf = await deps.renderPdf(approved, by, at);
    const { commercial } = buildSalesOrderDocument(approved, { printedBy: by, printedAt: at });
    const total = (commercial.find((f) => f.label.startsWith('Order Total')) ?? commercial.find((f) => f.label.startsWith('Total with Freight')) ?? commercial.find((f) => f.label.startsWith('Total Value')))?.value;
    await deps.notify('SALES_ORDER_DOCUMENT_APPROVED', {
      inquiryId: approved.inquiryId ?? null,
      inquiryNumber: await deps.inquiryNumber(approved.inquiryId),
      customerName: approved.customerName,
      customerMasterId: approved.customerMasterId ?? null,
      salesOrderNumber: approved.salesOrderNumber,
      salesOrderId: approved.id,
      grandTotalLabel: total ? `${total} ${approved.currency || 'USD'}` : null,
      emailAttachments: [{ filename: `${approved.salesOrderNumber}.pdf`, contentType: 'application/pdf', contentBase64: pdf.toString('base64') }],
    });
  } catch (err) {
    warnings.push(`notification failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { salesOrder: approved, warnings };
}

/* ---------------- Prisma-backed collaborators ---------------- */

export async function createPrismaSalesOrderDocumentDeps(): Promise<SalesOrderDocumentDeps> {
  const [{ getPrisma }, { assertCanMutateCommercialFulfillment }, { getSalesOrderById, attachSalesOrderTraceRefs }, { appendServerAudit }, { notifyWorkflowTransition }, { renderSalesOrderPdf }, lifecycle] =
    await Promise.all([
      import('./db'),
      import('./rbac'),
      import('./commercialCommitmentRepository'),
      import('./serverAudit'),
      import('./workflowNotificationService'),
      import('./salesOrderPdfRenderer'),
      import('../domain/inquiryPortalLifecycle'),
    ]);
  const prisma = () => {
    const client = getPrisma();
    if (!client) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
    return client;
  };
  const reload = async (id: string) => {
    const order = await prisma().epcSalesOrder.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { lineNumber: 'asc' } }, quotation: { select: { inquiryId: true } } } });
    return (await attachSalesOrderTraceRefs(prisma(), order)) as unknown as DocumentOrder;
  };

  return {
    assertCanEdit: assertCanMutateCommercialFulfillment,
    load: (idOrNumber, actor) => getSalesOrderById(idOrNumber, actor) as unknown as Promise<DocumentOrder>,
    async saveForm(id, form) {
      await prisma().epcSalesOrder.update({ where: { id }, data: { formDetails: form as Prisma.InputJsonValue } });
      return reload(id);
    },
    async markApproved(id, by, at) {
      const res = await prisma().epcSalesOrder.updateMany({
        where: { id, documentApprovedAt: null },
        data: { documentApprovedAt: at, documentApprovedBy: by },
      });
      return res.count === 1 ? reload(id) : null;
    },
    async inquiryNumber(inquiryId) {
      if (!inquiryId) return null;
      const inquiry = await prisma().commercialInquiry.findUnique({ where: { id: inquiryId } });
      return inquiry ? lifecycle.displayInquiryNumber(inquiry) : null;
    },
    renderPdf: (order, printedBy, printedAt) => renderSalesOrderPdf(buildSalesOrderDocument(order, { printedBy, printedAt })),
    notify: notifyWorkflowTransition,
    async audit({ actor, order, action, message }) {
      await appendServerAudit({
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'EpcSalesOrder',
        entityId: order.salesOrderNumber,
        action,
        newValue: { salesOrderId: order.id, documentApprovedAt: order.documentApprovedAt, formDetails: order.formDetails ?? null },
        message,
      });
    },
    now: () => new Date(),
  };
}
