import {
  projectAgreementReleaseForActor,
  projectCommitmentForActor,
  projectSalesAgreementForActor,
  projectSalesOrderForActor,
  projectSalesOrderListForActor,
  isInternalActor,
} from './commercialProjection';
import { Router } from 'express';
import { getPrisma } from './db';
import { onlyMySalesOrders } from './mySalesOrders';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor } from './auth';
import { assertCanApproveCommercialQuotation, assertCanCreateCustomerCommitment, assertCanManageQuotations, assertCanMutateCommercialFulfillment, assertCanViewCustomerCommitment, assertCanViewCustomerFulfillment, assertCanWriteCommercialRecords } from './rbac';
import { assertCustomerBusinessScope, resolveCustomerScope } from './customerScope';
import { isCustomerScopeForbidden } from './customerScopeGuard';
import {
  approveAndReleaseQuotation,
  approveCommercialQuotation,
  createAgreementRelease,
  createCommitmentFromQuotation,
  createDirectMtsSalesOrder,
  createSalesAgreementFromApprovedQuotation,
  createSalesAgreementFromCommitment,
  createSalesOrderFromCommitment,
  getAgreementReleaseById,
  getCommitmentById,
  getSalesAgreementById,
  getSalesOrderById,
  listAgreementReleases,
  listCommitments,
  listSalesAgreements,
  listSalesOrders,
} from './commercialCommitmentRepository';
import { createSalesOrderForQuotation } from './salesOrderCreationService';
import { prismaSalesOrderFromQuotationDeps } from './salesOrderCreationDeps';
import { rowsInSalesScope } from './salesRecordScope';

async function actorFromRequest(req: { headers: { authorization?: string } }) {
  return resolveRequestActor(req.headers.authorization);
}

function sendDomainError(res: { status: (n: number) => { json: (b: unknown) => unknown } }, err: unknown) {
  if (err instanceof DomainError) {
    const status =
      err.code === 'NOT_FOUND'
        ? 404
        : err.code === 'UNAUTHORIZED' || isCustomerScopeForbidden(err)
          ? 403
          : err.code === 'CONFLICT'
            ? 409
            : 422;
    return res.status(status).json({ error: err.message, code: err.code, details: err.details });
  }
  const anyErr = err as { code?: string; message?: string };
  if (anyErr?.code === 'NOT_FOUND') return res.status(404).json({ error: anyErr.message, code: anyErr.code });
  return res.status(500).json({ error: anyErr?.message || 'Unexpected error' });
}

async function requireQuotationManager(req: { headers: { authorization?: string } }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanMutateCommercialFulfillment(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function requireFulfillmentViewer(req: { headers: { authorization?: string } }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanViewCustomerFulfillment(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function requireCommitmentActor(req: { headers: { authorization?: string } }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanViewCustomerCommitment(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function requireCommitmentCreator(req: { headers: { authorization?: string } }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanCreateCustomerCommitment(actor);
    // Viewing roles (Finance) read commitments but do not create them.
    assertCanWriteCommercialRecords(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function requireCommercialApprover(req: { headers: { authorization?: string } }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanApproveCommercialQuotation(actor);
    assertCanWriteCommercialRecords(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function customerListFilter(actor: Awaited<ReturnType<typeof actorFromRequest>>) {
  if (actor.userType !== 'customer') return {};
  const scope = await resolveCustomerScope(actor);
  return { customerIds: scope.matchKeys, customerMasterIds: scope.masterIds };
}

export const commercialCommitmentsRouter = Router();
export const epcSalesOrdersRouter = Router();
export const salesAgreementsRouter = Router();
export const agreementReleasesRouter = Router();

/** Attach commercial-approve to existing quotations router (pricing approve stays separate). */
export function attachCommercialApprovalRoutes(quotationsRouter: Router) {
  quotationsRouter.post('/:id/approve-and-release', async (req, res) => {
    const actor = await requireCommercialApprover(req, res);
    if (!actor) return;
    try {
      const fulfillmentType = req.body?.fulfillmentType;
      if (fulfillmentType !== 'DIRECT_ORDER' && fulfillmentType !== 'SALES_AGREEMENT') {
        res.status(422).json({ error: 'fulfillmentType must be DIRECT_ORDER or SALES_AGREEMENT.', code: 'VALIDATION_FAILED' });
        return;
      }
      const released = await approveAndReleaseQuotation(req.params.id, { ...(req.body || {}), fulfillmentType }, actor);
      res.json({
        quotation: released.quotation,
        salesOrder: released.salesOrder,
        agreement: released.agreement,
        message: `Quotation approved and released as ${fulfillmentType}.`,
      });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  quotationsRouter.post('/:id/approve-commercial', async (req, res) => {
    const actor = await requireCommercialApprover(req, res);
    if (!actor) return;
    try {
      const quotation = await approveCommercialQuotation(req.params.id, req.body || {}, actor);
      res.json({
        quotation,
        message: `Quotation commercially approved as ${quotation.fulfillmentType}. Pricing status unchanged.`,
      });
    } catch (err) {
      sendDomainError(res, err);
    }
  });

  quotationsRouter.post('/:id/commitments', async (req, res) => {
    const actor = await requireCommitmentCreator(req, res);
    if (!actor) return;
    try {
      const commitment = await createCommitmentFromQuotation(req.params.id, actor);
      res.status(201).json({ commitment: projectCommitmentForActor(commitment, actor), message: 'Commercial commitment created from approved quotation.' });
    } catch (err) {
      sendDomainError(res, err);
    }
  });
}

commercialCommitmentsRouter.get('/', async (req, res) => {
  const actor = await requireCommitmentActor(req, res);
  if (!actor) return;
  try {
    const scope = await customerListFilter(actor);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const inquiryId = typeof req.query.inquiryId === 'string' ? req.query.inquiryId : undefined;
    const commitments = await rowsInSalesScope(actor, await listCommitments(actor, { ...scope, status, inquiryId }), (c) => c.quotation?.inquiryId ?? c.inquiryId, (c) => c.createdBy);
    res.json({ commitments: commitments.map((commitment) => projectCommitmentForActor(commitment, actor)) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

commercialCommitmentsRouter.post('/', async (req, res) => {
  const actor = await requireCommitmentCreator(req, res);
  if (!actor) return;
  try {
    const quotationId = String(req.body?.quotationId || req.body?.quotationRevisionId || '');
    if (!quotationId) {
      res.status(422).json({ error: 'quotationId is required.', code: 'VALIDATION_FAILED' });
      return;
    }
    const fulfillmentType = req.body?.fulfillmentType as 'DIRECT_ORDER' | 'SALES_AGREEMENT' | undefined;
    const commitment = await createCommitmentFromQuotation(quotationId, actor, { fulfillmentType });
    res.status(201).json({ commitment: projectCommitmentForActor(commitment, actor), message: 'Commercial commitment created from approved quotation.' });
  } catch (err) {
    sendDomainError(res, err);
  }
});

commercialCommitmentsRouter.get('/:id', async (req, res) => {
  const actor = await requireCommitmentActor(req, res);
  if (!actor) return;
  try {
    const commitment = await getCommitmentById(req.params.id, actor);
    res.json({ commitment: projectCommitmentForActor(commitment, actor) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

commercialCommitmentsRouter.post('/:id/sales-orders', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const salesOrder = await createSalesOrderFromCommitment(req.params.id, req.body || {}, actor);
    res.status(201).json({
      salesOrder,
      message: 'EPC sales order created. D365 sync remains NOT_SENT / NOT_IMPLEMENTED.',
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

commercialCommitmentsRouter.post('/:id/sales-agreements', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const agreement = await createSalesAgreementFromCommitment(req.params.id, req.body || {}, actor);
    res.status(201).json({
      agreement,
      message: 'Sales agreement created. D365 sync remains NOT_SENT / NOT_IMPLEMENTED.',
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

epcSalesOrdersRouter.get('/', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const scope = await customerListFilter(actor);
    const commitmentId = typeof req.query.commitmentId === 'string' ? req.query.commitmentId : undefined;
    const all = await rowsInSalesScope(actor, await listSalesOrders(actor, { ...scope, commitmentId }), (o) => o.inquiryId, (o) => o.createdBy);
    // My Orders: the orders of the quotations this Sales user owns, and the ones they made without a quotation.
    const salesOrders = req.query.scope === 'mine' && isInternalActor(actor) ? await onlyMySalesOrders(all, actor) : all;
    res.json({ salesOrders: projectSalesOrderListForActor(salesOrders, actor) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

/**
 * Customer "Sales orders · production · shipments · statement" page (rc7).
 * One read for the four tabs, scoped exactly like GET / (the customer's own orders only):
 *   - orders: the visible sales orders + their release stage (PO review -> finance -> production release)
 *   - production: work orders handed to the plant at production release (SO-NN lines, planned finish)
 *   - shipments: the container study of each released order's inquiry (containers, drums, weight)
 *   - statement: the latest finance snapshot of the customer (Excel / manual until D365 F&O is connected)
 * Nothing is invented: what is not recorded yet comes back null and the page says so.
 */
epcSalesOrdersRouter.get('/customer-tracking', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const scope = await customerListFilter(actor);
    const raw = (await rowsInSalesScope(actor, await listSalesOrders(actor, { ...scope }), (o) => o.inquiryId, (o) => o.createdBy)) as unknown as Array<Record<string, unknown>>;
    const rawById = new Map(raw.map((o) => [String(o.id), o]));
    const salesOrders = projectSalesOrderListForActor(raw as never[], actor) as Array<Record<string, unknown>>;
    const prisma = getPrisma();
    const ids = salesOrders.map((o) => String(o.id));
    const releases = prisma && ids.length
      ? await prisma.salesOrderRelease.findMany({
          where: { salesOrderId: { in: ids } },
          include: { events: { orderBy: { createdAt: 'asc' }, select: { action: true, toStage: true, createdAt: true } } },
        })
      : [];
    const releaseBySo = new Map(releases.map((r) => [r.salesOrderId, r]));
    const inquiryIds = Array.from(new Set(raw.map((o) => (typeof o.inquiryId === 'string' ? o.inquiryId : null)).filter((x): x is string => Boolean(x))));
    const studies = prisma && inquiryIds.length
      ? await prisma.containerStudy.findMany({
          where: { inquiryId: { in: inquiryIds } },
          orderBy: { updatedAt: 'desc' },
          select: {
            inquiryId: true,
            studyNumber: true,
            versionNo: true,
            currentResult: { select: { containers: { select: { typeCode: true, drumCountQ3: true, loadedWeightKg: true } } } },
          },
        })
      : [];
    const studyByInquiry = new Map<string, (typeof studies)[number]>();
    for (const s of studies) if (!studyByInquiry.has(s.inquiryId)) studyByInquiry.set(s.inquiryId, s);
    const customerIds = Array.from(new Set(raw.map((o) => (typeof o.customerId === 'string' ? o.customerId : null)).filter((x): x is string => Boolean(x))));
    const scopeCustomerIds = [...customerIds, ...(((scope as { customerIds?: string[] }).customerIds) || [])];
    const finance = prisma && scopeCustomerIds.length
      ? await prisma.customerFinanceSnapshot.findMany({
          where: { customerId: { in: Array.from(new Set(scopeCustomerIds)) } },
          orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }],
          take: 24,
        })
      : [];
    const n = (v: unknown) => (v == null ? null : Number(v));
    const orders = salesOrders.map((o) => {
      const r = releaseBySo.get(String(o.id));
      const src = rawById.get(String(o.id)) || o;
      const inquiryId = typeof src.inquiryId === 'string' ? src.inquiryId : null;
      const study = inquiryId ? studyByInquiry.get(inquiryId) : undefined;
      const containers = study?.currentResult?.containers || [];
      const types: Record<string, number> = {};
      for (const c of containers) types[c.typeCode || 'Container'] = (types[c.typeCode || 'Container'] || 0) + 1;
      return {
        ...o,
        inquiryId,
        inquiryNumber: typeof src.inquiryNumber === 'string' ? src.inquiryNumber : null,
        release: r
          ? {
              stage: r.stage,
              stageStartedAt: r.stageStartedAt,
              releasedAt: r.releasedAt,
              poNumber: r.poNumber,
              workOrders: Array.isArray(r.workOrdersJson) ? r.workOrdersJson : [],
              events: r.events.map((e) => ({ action: e.action, toStage: e.toStage, at: e.createdAt })),
            }
          : null,
        containerPlan: study
          ? {
              studyNumber: `${study.studyNumber} V${study.versionNo}`,
              containers: containers.length,
              containerTypes: Object.entries(types).map(([t, c]) => `${c} × ${t}`).join(', '),
              drums: containers.reduce((sum, c) => sum + (c.drumCountQ3 || 0), 0),
              loadedWeightKg: containers.reduce((sum, c) => sum + (n(c.loadedWeightKg) || 0), 0),
            }
          : null,
      };
    });
    res.json({
      orders,
      statement: finance.map((f) => ({
        asOfDate: f.asOfDate,
        currency: f.currency,
        creditLimit: n(f.creditLimit),
        creditUsed: n(f.creditUsed),
        openInvoices: n(f.openInvoices),
        overdueAmount: n(f.overdueAmount),
        paymentTerms: f.paymentTerms,
        source: f.source,
        note: f.note,
      })),
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

/**
 * Legacy path, closed onto "Create Sales Order" (design decision #5): same readiness rules, SO26-00001 sequence,
 * 409 on a second order for the same quotation version, customer notified after the commit.
 */
epcSalesOrdersRouter.post('/from-quotation/:quotationRevisionId', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const created = await createSalesOrderForQuotation(actor, req.params.quotationRevisionId, prismaSalesOrderFromQuotationDeps);
    res.status(201).json({
      salesOrderId: created.salesOrderId,
      salesOrderNumber: created.salesOrderNumber,
      adopted: created.adopted,
      salesOrder: { id: created.salesOrderId, salesOrderNumber: created.salesOrderNumber },
      message: `Sales Order ${created.salesOrderNumber} created. D365 sync remains NOT_SENT / NOT_IMPLEMENTED.`,
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

/** Direct MTS — no quotation / Commercial Commitment. Cable must be MTS-eligible. */
epcSalesOrdersRouter.post('/direct-mts', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const salesOrder = await createDirectMtsSalesOrder(req.body || {}, actor);
    res.status(201).json({
      salesOrder,
      message:
        'Direct MTS EPC sales order created (no Commercial Commitment). D365 sync remains NOT_SENT / NOT_IMPLEMENTED.',
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

epcSalesOrdersRouter.get('/:id', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const salesOrder = await getSalesOrderById(req.params.id, actor);
    res.json({ salesOrder: projectSalesOrderForActor(salesOrder, actor) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

/** Printable Sales Order (company SO form layout, Commercial Offer letterhead). Same access rule as GET /:id. */
epcSalesOrdersRouter.get('/:id/pdf', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const salesOrder = await getSalesOrderById(req.params.id, actor);
    const { buildSalesOrderDocument } = await import('../domain/salesOrderDocument');
    const { renderSalesOrderPdf } = await import('./salesOrderPdfRenderer');
    // The customer's copy is preliminary (system fields only) until Sales approves the document.
    const model = buildSalesOrderDocument(projectSalesOrderForActor(salesOrder, actor), {
      printedBy: actor.name || actor.username || actor.email || '',
      printedAt: new Date(),
      includeFormDetails: actor.userType !== 'customer' || Boolean(salesOrder.documentApprovedAt),
    });
    const pdf = await renderSalesOrderPdf(model);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${salesOrder.salesOrderNumber}.pdf"`);
    res.send(pdf);
  } catch (err) {
    sendDomainError(res, err);
  }
});

/** Sales fills in the Sales Order form fields (WF Code, NSO #, LG #, Bank, commercial %, remarks). Internal only. */
epcSalesOrdersRouter.put('/:id/form-details', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const { saveSalesOrderFormDetails, createPrismaSalesOrderDocumentDeps } = await import('./salesOrderDocumentService');
    const salesOrder = await saveSalesOrderFormDetails(actor, req.params.id, req.body || {}, await createPrismaSalesOrderDocumentDeps());
    res.json({ salesOrder, message: `Sales Order ${salesOrder.salesOrderNumber} form saved.` });
  } catch (err) {
    sendDomainError(res, err);
  }
});

/** Sales approves the Sales Order document: the customer receives the full PDF by e-mail and a portal notice. */
epcSalesOrdersRouter.post('/:id/approve-document', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const { approveSalesOrderDocument, createPrismaSalesOrderDocumentDeps } = await import('./salesOrderDocumentService');
    const result = await approveSalesOrderDocument(actor, req.params.id, await createPrismaSalesOrderDocumentDeps());
    res.json({
      salesOrder: result.salesOrder,
      warnings: result.warnings,
      message: `Sales Order ${result.salesOrder.salesOrderNumber} approved and sent to the customer.`,
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

salesAgreementsRouter.get('/', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const scope = await customerListFilter(actor);
    const commitmentId = typeof req.query.commitmentId === 'string' ? req.query.commitmentId : undefined;
    const agreements = await rowsInSalesScope(actor, await listSalesAgreements(actor, { ...scope, commitmentId }), (a) => a.quotation?.inquiryId, (a) => a.createdBy);
    res.json({ agreements: agreements.map((agreement) => projectSalesAgreementForActor(agreement, actor)) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

salesAgreementsRouter.post('/from-quotation/:quotationRevisionId', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const agreement = await createSalesAgreementFromApprovedQuotation(
      req.params.quotationRevisionId,
      req.body || {},
      actor
    );
    res.status(201).json({
      agreement,
      message: 'Sales agreement created from approved quotation. D365 sync remains NOT_SENT / NOT_IMPLEMENTED.',
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

salesAgreementsRouter.get('/:id', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const agreement = await getSalesAgreementById(req.params.id, actor);
    res.json({ agreement: projectSalesAgreementForActor(agreement, actor) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

salesAgreementsRouter.get('/:id/releases', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const releases = await listAgreementReleases(req.params.id, actor);
    res.json({ releases: releases.map((release) => projectAgreementReleaseForActor(release, actor)) });
  } catch (err) {
    sendDomainError(res, err);
  }
});

salesAgreementsRouter.post('/:id/releases', async (req, res) => {
  const actor = await requireQuotationManager(req, res);
  if (!actor) return;
  try {
    const result = await createAgreementRelease(req.params.id, req.body || {}, actor);
    res.status(201).json({
      release: result.release,
      salesOrder: result.salesOrder,
      message: 'Agreement release created EPC sales order. D365 sync remains NOT_SENT / NOT_IMPLEMENTED.',
    });
  } catch (err) {
    sendDomainError(res, err);
  }
});

agreementReleasesRouter.get('/:id', async (req, res) => {
  const actor = await requireFulfillmentViewer(req, res);
  if (!actor) return;
  try {
    const release = await getAgreementReleaseById(req.params.id, actor);
    res.json({ release: projectAgreementReleaseForActor(release, actor) });
  } catch (err) {
    sendDomainError(res, err);
  }
});
