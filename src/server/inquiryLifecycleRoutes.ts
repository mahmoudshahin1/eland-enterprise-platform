/**
 * rc7: GET /api/inquiry-lifecycle/:inquiryId — "Workflow status & lifecycle" of one inquiry / order.
 *
 * One read that follows an inquiry end to end from what is recorded in PostgreSQL (no guessing):
 *   Inquiry → Technical Office (custom cables, TCR events) → Costing → Quotation (versions, approval, issue)
 *   → Customer decision → Sales order → Order release (PO review → Finance → Production) → Dispatch.
 * Each phase has a state (done / current / pending / skipped), when it started / finished and who acted.
 * Customers get the same phases without internal names.
 */
import { Router } from 'express';
import { customerOfferNumberLabel, internalOfferNumberLabel } from '../domain/quotationDraftNumber';
import { resolveRequestActor } from './auth';
import { getPrisma } from './db';
import { assertCanAccessInquiryOwnership } from './rbac';
import { buildInquiryLifecycle, type LifecycleFacts } from '../domain/inquiryLifecycle';
import { resolveLegacyInquiryParam } from './legacyInquiryNumber';

export const inquiryLifecycleRouter = Router();
// Item 6: an old INQ number of a renumbered Sales quotation still opens it.
inquiryLifecycleRouter.param('inquiryId', resolveLegacyInquiryParam);

inquiryLifecycleRouter.get('/:inquiryId', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  const prisma = getPrisma();
  if (!prisma) return res.status(503).json({ error: 'PostgreSQL is not configured.' });
  try {
    const id = req.params.inquiryId;
    const inquiry = await prisma.commercialInquiry.findFirst({
      where: { OR: [{ id }, { inquiryNumber: id }] },
      select: {
        id: true,
        inquiryNumber: true,
        customerId: true,
        customerMasterId: true,
        customerName: true,
        status: true,
        createdAt: true,
        createdBy: true,
        updatedAt: true,
        commercialMetadata: true,
        lines: { select: { id: true } },
      },
    });
    if (!inquiry) return res.status(404).json({ error: 'Inquiry not found.', code: 'NOT_FOUND' });
    try {
      assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
    } catch {
      return res.status(404).json({ error: 'Inquiry not found.', code: 'NOT_FOUND' });
    }
    const [tcrs, quotations, orders, studies] = await Promise.all([
      prisma.technicalOfficeRequest.findMany({
        where: { inquiryId: inquiry.id },
        orderBy: { createdAt: 'asc' },
        select: {
          requestNumber: true,
          customCableState: true,
          createdAt: true,
          updatedAt: true,
          approvedAt: true,
          autoCostedAt: true,
          assignedTo: { select: { fullName: true } },
          events: { orderBy: { createdAt: 'asc' }, select: { toDisplayStatus: true, toCanonicalStatus: true, changedByUserName: true, createdAt: true } },
        },
      }),
      prisma.commercialQuotation.findMany({
        where: { inquiryId: inquiry.id },
        orderBy: { versionNo: 'asc' },
        select: {
          quotationNumber: true,
          versionNo: true,
          status: true,
          createdAt: true,
          quotationApprovedAt: true,
          quotationApprovedBy: true,
          issuedAt: true,
          issuedBy: true,
          customerDecision: true,
          customerDecisionAt: true,
          customerDecisionBy: true,
        },
      }),
      prisma.epcSalesOrder.findMany({
        where: { inquiryId: inquiry.id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          salesOrderNumber: true,
          status: true,
          createdAt: true,
          createdBy: true,
          documentApprovedAt: true,
          release: {
            select: {
              stage: true,
              stageStartedAt: true,
              releasedAt: true,
              poNumber: true,
              events: { orderBy: { createdAt: 'asc' }, select: { action: true, toStage: true, actorName: true, createdAt: true, overridden: true } },
            },
          },
        },
      }),
      prisma.containerStudy.findMany({
        where: { inquiryId: inquiry.id },
        orderBy: { updatedAt: 'desc' },
        take: 1,
        select: { studyNumber: true, versionNo: true, status: true, updatedAt: true },
      }),
    ]);
    const facts: LifecycleFacts = {
      inquiry: {
        inquiryNumber: inquiry.inquiryNumber,
        customerName: inquiry.customerName,
        status: inquiry.status,
        createdAt: inquiry.createdAt.toISOString(),
        createdBy: inquiry.createdBy,
        lineCount: inquiry.lines.length,
        meta: (inquiry.commercialMetadata && typeof inquiry.commercialMetadata === 'object' ? inquiry.commercialMetadata : {}) as Record<string, unknown>,
      },
      tcrs: tcrs.map((t) => ({
        requestNumber: t.requestNumber,
        state: t.customCableState,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        approvedAt: t.approvedAt?.toISOString() ?? null,
        costedAt: t.autoCostedAt?.toISOString() ?? null,
        assignee: t.assignedTo?.fullName ?? null,
        events: t.events.map((e) => ({ status: e.toCanonicalStatus, label: e.toDisplayStatus, by: e.changedByUserName, at: e.createdAt.toISOString() })),
      })),
      quotations: quotations.map((q) => ({
        number: actor.userType === 'customer' ? customerOfferNumberLabel(q) : internalOfferNumberLabel(q),
        versionNo: q.versionNo,
        status: String(q.status),
        createdAt: q.createdAt.toISOString(),
        approvedAt: q.quotationApprovedAt?.toISOString() ?? null,
        approvedBy: q.quotationApprovedBy,
        issuedAt: q.issuedAt?.toISOString() ?? null,
        issuedBy: q.issuedBy,
        decision: q.customerDecision,
        decisionAt: q.customerDecisionAt?.toISOString() ?? null,
        decisionBy: q.customerDecisionBy,
      })),
      orders: orders.map((o) => ({
        id: o.id,
        number: o.salesOrderNumber,
        status: String(o.status),
        createdAt: o.createdAt.toISOString(),
        createdBy: o.createdBy,
        release: o.release
          ? {
              stage: String(o.release.stage),
              stageStartedAt: o.release.stageStartedAt.toISOString(),
              releasedAt: o.release.releasedAt?.toISOString() ?? null,
              poNumber: o.release.poNumber,
              events: o.release.events.map((e) => ({ action: e.action, toStage: e.toStage, by: e.actorName, at: e.createdAt.toISOString(), overridden: e.overridden })),
            }
          : null,
      })),
      containerStudy: studies[0]
        ? { number: `${studies[0].studyNumber} V${studies[0].versionNo}`, status: String(studies[0].status), at: studies[0].updatedAt.toISOString() }
        : null,
    };
    res.json({ lifecycle: buildInquiryLifecycle(facts, { forCustomer: actor.userType === 'customer' }) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Lifecycle could not be loaded.' });
  }
});
