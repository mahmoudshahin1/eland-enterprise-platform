/**
 * R13-10B: reading a Sales Order's revisions: the list (Rev.0, Rev.1, ...), one revision, the comparison of two revisions or of a revision
 * with the prepared (not yet approved) version, and what the screen needs to show the amendment (who may approve it, and why not).
 * Read only. Customers never read revisions or amendments (the portal shows what it showed before).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { assertCanAccessInquiryOwnership, assertCanViewCustomerFulfillment } from '../rbac';
import { salesOfferOwnerRefusalFor } from '../salesOfferOwnerGuard';
import { salesOrderLineData } from '../inquiryPortalLifecycleRepository';
import { releaseCapabilities } from '../salesOrderReleaseService';
import { findFamilyLiveOrder } from './salesOrderFamily';
import {
  amendmentOrderRefusal,
  amendmentQuotationRefusal,
  compareRevisionContent,
  readHeaderSnapshot,
  readLineSnapshot,
  revisionLabel,
  type RevisionContent,
  type RevisionDifference,
} from '../../domain/salesOrderRevision/salesOrderRevisionRules';

type Db = PrismaClient | Prisma.TransactionClient;

function db(): PrismaClient {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export interface RevisionSummary {
  id: string;
  revNo: number;
  label: string;
  quotationId: string | null;
  quotationNumber: string | null;
  quotationVersionNo: number | null;
  approvedBy: string;
  approvedAt: string;
  reason: string;
  previousRevisionId: string | null;
  amendmentId: string | null;
  lineCount: number;
}

export interface AmendmentSummary {
  id: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'SUPERSEDED';
  path: 'A' | 'B';
  fromRevNo: number | null;
  toQuotationId: string;
  toQuotationNumber: string | null;
  toQuotationVersionNo: number | null;
  preparedBy: string;
  preparedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  supersededByAmendmentId: string | null;
}

export interface SalesOrderRevisionsView {
  salesOrderId: string;
  salesOrderNumber: string;
  status: string;
  integrationStatus: string;
  currentRevNo: number;
  currentLabel: string;
  revisions: RevisionSummary[];
  amendments: AmendmentSummary[];
  pending: AmendmentSummary | null;
  /** The viewer is a current Sales owner of the quotation and the amendment can be approved now. The server checks again on the approval. */
  canApprove: boolean;
  /** Why the viewer cannot approve (shown beside a pending amendment), or null. */
  approveBlockedReason: string | null;
  /** Why the order itself can no longer be amended, or the waiting amendment no longer approved, whoever is looking; or null. */
  orderRefusal: string | null;
  /** The order was already sent to the ERP (the one refusal after which the screen still says where the amendment came from). */
  sentToErp: boolean;
}

/** Internal users who may read the order. Customers never read revisions. */
export function assertCanReadRevisions(actor: RequestActor): void {
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'Sales Order revisions are internal.');
  // The people who may open the order on the release page (Sales, Finance, Planning: view only) read its revisions; so does a Sales user.
  if (releaseCapabilities(actor).view) return;
  assertCanViewCustomerFulfillment(actor);
}

export async function loadOrderForRevisions(client: Db, idOrNumber: string, actor: RequestActor) {
  assertCanReadRevisions(actor);
  const order = await client.epcSalesOrder.findFirst({
    where: { OR: [{ id: idOrNumber }, { salesOrderNumber: idOrNumber }] },
    select: { id: true, salesOrderNumber: true, status: true, integrationStatus: true, customerId: true, customerMasterId: true, inquiryId: true, quotationId: true, revisionNo: true },
  });
  if (!order) throw issue('NOT_FOUND', `Sales order ${idOrNumber} not found.`);
  assertCanAccessInquiryOwnership(actor, order.customerId, order.customerMasterId);
  return order;
}

/** An order created before revisions (or by a path that did not write one) gets its Rev.0 from its present state the first time it is read. */
export async function ensureRevisionZero(client: Db, orderId: string): Promise<void> {
  const count = await client.epcSalesOrderRevision.count({ where: { salesOrderId: orderId } });
  if (count > 0) return;
  try {
    await client.$queryRaw`SELECT r13_so_record_rev0(${orderId})`;
  } catch (err) {
    // Two readers at once: the other one wrote Rev.0 first (unique number). That is the answer wanted, not an error.
    const again = await client.epcSalesOrderRevision.count({ where: { salesOrderId: orderId } });
    if (again === 0) throw err;
  }
}

const toRevisionSummary = (r: Prisma.EpcSalesOrderRevisionGetPayload<{ include: { _count: { select: { lines: true } } } }>): RevisionSummary => ({
  id: r.id,
  revNo: r.revNo,
  label: revisionLabel(r.salesOrderNumber, r.revNo),
  quotationId: r.quotationId,
  quotationNumber: r.quotationNumber,
  quotationVersionNo: r.quotationVersionNo,
  approvedBy: r.approvedBy,
  approvedAt: r.approvedAt.toISOString(),
  reason: r.reason,
  previousRevisionId: r.previousRevisionId,
  amendmentId: r.amendmentId,
  lineCount: r._count.lines,
});

const toAmendmentSummary = (a: Prisma.SalesOrderAmendmentGetPayload<object>, revNoOf: Map<string, number>): AmendmentSummary => ({
  id: a.id,
  status: a.status,
  path: a.path === 'B' ? 'B' : 'A',
  fromRevNo: revNoOf.get(a.fromRevisionId) ?? null,
  toQuotationId: a.toQuotationId,
  toQuotationNumber: a.toQuotationNumber,
  toQuotationVersionNo: a.toQuotationVersionNo,
  preparedBy: a.preparedBy,
  preparedAt: a.preparedAt.toISOString(),
  decidedBy: a.decidedBy,
  decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
  decisionReason: a.decisionReason,
  supersededByAmendmentId: a.supersededByAmendmentId,
});

/** The live Sales Order of an inquiry's family (a revised version's page has none of its own): its number, or null. Read access as for the revisions. */
export async function salesOrderOfInquiryFamily(inquiryId: string, actor: RequestActor): Promise<{ salesOrderNumber: string; status: string } | null> {
  assertCanReadRevisions(actor);
  const prisma = db();
  const order = await findFamilyLiveOrder(prisma, inquiryId);
  if (!order) return null;
  await loadOrderForRevisions(prisma, order.id, actor);
  return { salesOrderNumber: order.salesOrderNumber, status: order.status };
}

export async function loadSalesOrderRevisionsView(idOrNumber: string, actor: RequestActor): Promise<SalesOrderRevisionsView> {
  const prisma = db();
  const order = await loadOrderForRevisions(prisma, idOrNumber, actor);
  await ensureRevisionZero(prisma, order.id);
  const [revisions, amendments] = await Promise.all([
    prisma.epcSalesOrderRevision.findMany({ where: { salesOrderId: order.id }, include: { _count: { select: { lines: true } } }, orderBy: { revNo: 'asc' } }),
    prisma.salesOrderAmendment.findMany({ where: { salesOrderId: order.id }, orderBy: { preparedAt: 'asc' } }),
  ]);
  const revNoOf = new Map(revisions.map((r) => [r.id, r.revNo]));
  const summaries = amendments.map((a) => toAmendmentSummary(a, revNoOf));
  const pending = summaries.find((a) => a.status === 'PENDING_APPROVAL') ?? null;
  const current = revisions[revisions.length - 1];
  let canApprove = false;
  let approveBlockedReason: string | null = null;
  const ofOrder = amendmentOrderRefusal({ orderStatus: order.status, integrationStatus: order.integrationStatus });
  let orderRefusal: string | null = ofOrder?.message ?? null;
  if (pending) {
    // The approval's own check of the prepared quotation version, so the button is not offered where the approval would refuse it.
    orderRefusal ??= amendmentQuotationRefusal(
      await prisma.commercialQuotation.findUnique({ where: { id: pending.toQuotationId }, select: { status: true, commercialApprovalStatus: true, fulfillmentType: true, supersededByQuotationId: true } })
    );
    const inquiry = order.inquiryId
      ? await prisma.commercialInquiry.findUnique({ where: { id: order.inquiryId }, select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true } })
      : null;
    approveBlockedReason = inquiry
      ? await salesOfferOwnerRefusalFor(inquiry, { id: actor.id, roles: actor.roles, role: actor.role }, 'SO_AMENDMENT')
      : 'The order has no quotation, so nobody can be named its Sales owner.';
    approveBlockedReason ??= orderRefusal;
    canApprove = approveBlockedReason === null;
  }
  return {
    salesOrderId: order.id,
    salesOrderNumber: order.salesOrderNumber,
    status: order.status,
    integrationStatus: order.integrationStatus,
    currentRevNo: current?.revNo ?? 0,
    currentLabel: revisionLabel(order.salesOrderNumber, current?.revNo ?? 0),
    revisions: revisions.map(toRevisionSummary),
    amendments: summaries,
    pending,
    canApprove,
    approveBlockedReason,
    orderRefusal,
    sentToErp: ofOrder?.code === 'ORDER_SENT_TO_ERP',
  };
}

async function revisionContent(client: Db, orderId: string, revNo: number): Promise<{ label: string; content: RevisionContent }> {
  const rev = await client.epcSalesOrderRevision.findUnique({ where: { salesOrderId_revNo: { salesOrderId: orderId, revNo } }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  if (!rev) throw issue('NOT_FOUND', `Revision ${revNo} was not found.`);
  return {
    label: revisionLabel(rev.salesOrderNumber, rev.revNo),
    content: { header: readHeaderSnapshot(rev.headerSnapshot), lines: rev.lines.map((l) => readLineSnapshot(l)) },
  };
}

/**
 * The commercial header a revised version carries: the same fields a new order takes from its inquiry version (customer reference, currency,
 * payment and delivery terms, incoterms). Bill to, ship to and the requested delivery date are the order's own and stay.
 */
export async function versionHeaderFields(client: Db, inquiryId: string | null): Promise<Record<string, unknown>> {
  if (!inquiryId) return {};
  const inq = await client.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { customerReference: true, currency: true, paymentTerms: true, deliveryTerms: true, incoterms: true } });
  return inq ? { customerReference: inq.customerReference, currency: inq.currency, paymentTerms: inq.paymentTerms, deliveryTerms: inq.deliveryTerms, incoterms: inq.incoterms } : {};
}

/** The content the order would have if the pending amendment were approved: its quotation version's lines under the order's own header. */
async function pendingContent(client: Db, orderId: string): Promise<{ label: string; content: RevisionContent }> {
  const amendment = await client.salesOrderAmendment.findFirst({ where: { salesOrderId: orderId, status: 'PENDING_APPROVAL' } });
  if (!amendment) throw issue('NOT_FOUND', 'No amendment is waiting for approval.');
  const order = await client.epcSalesOrder.findUniqueOrThrow({ where: { id: orderId } });
  const quotation = await client.commercialQuotation.findUnique({
    where: { id: amendment.toQuotationId },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
  });
  if (!quotation) throw issue('NOT_FOUND', 'The prepared quotation version is no longer there.');
  const header = readHeaderSnapshot({ ...order, ...(await versionHeaderFields(client, amendment.toInquiryId)), quotationId: quotation.id, inquiryId: amendment.toInquiryId ?? order.inquiryId });
  const lines = salesOrderLineData(quotation.lines).map((l, i) => readLineSnapshot({ ...l, lineNumber: l.lineNumber ?? i + 1 }));
  return { label: `${order.salesOrderNumber} prepared from ${quotation.quotationNumber} V${quotation.versionNo}`, content: { header, lines } };
}

export interface RevisionComparison {
  from: string;
  to: string;
  differences: RevisionDifference[];
}

/** `to` is a revision number or 'pending' (the version the waiting amendment would make). */
export async function compareSalesOrderRevisions(idOrNumber: string, fromNo: number, to: number | 'pending', actor: RequestActor): Promise<RevisionComparison> {
  const prisma = db();
  const order = await loadOrderForRevisions(prisma, idOrNumber, actor);
  await ensureRevisionZero(prisma, order.id);
  if (!Number.isInteger(fromNo) || fromNo < 0) throw issue('VALIDATION_FAILED', 'Choose the revisions to compare.');
  const from = await revisionContent(prisma, order.id, fromNo);
  const target = to === 'pending' ? await pendingContent(prisma, order.id) : await revisionContent(prisma, order.id, to);
  return { from: from.label, to: target.label, differences: compareRevisionContent(from.content, target.content) };
}
