import { Router, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { listInquiries, getInquiryById } from './commercialRepository';
import { getPrisma } from './db';
import { listDestinationPorts } from './shippingCostRepository';

export const customerPortalRouter = Router();

async function requireCustomerActor(authorization: string | undefined, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(authorization);
  if (!actor.id && !actor.email) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (actor.userType !== 'customer') {
    res.status(403).json({ error: 'This endpoint is for customer users only.', code: 'FORBIDDEN' });
    return null;
  }
  return actor;
}

/** List inquiries belonging to this customer. */
customerPortalRouter.get('/inquiries', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const customerMasterIds = actor.customerMasterIds?.length ? actor.customerMasterIds : undefined;
    const customerId = actor.customerId;
    const result = await listInquiries({
      customerMasterIds,
      customerId: customerMasterIds ? undefined : customerId,
      isCurrent: true,
      sortBy: 'updatedAt',
      sortDir: 'desc',
      page: Number(req.query.page) || 1,
      pageSize: Math.min(50, Number(req.query.pageSize) || 25),
    });
    res.json({
      inquiries: result.inquiries.map((inq) => ({
        id: inq.id,
        inquiryNumber: inq.inquiryNumber,
        status: inq.status,
        projectName: inq.projectName || null,
        customerName: inq.customerName,
        createdAt: inq.createdAt,
        updatedAt: inq.updatedAt,
        inquiryDate: inq.inquiryDate,
        lines: inq.lines.map((l) => ({ id: l.id, status: l.status })),
        quotationCount: (inq.quotations ?? []).length,
      })),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load inquiries.' });
  }
});

/** Get a single inquiry detail. */
customerPortalRouter.get('/inquiries/:id', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const inquiry = await getInquiryById(req.params.id);
    if (!inquiry) {
      res.status(404).json({ error: 'Inquiry not found.' });
      return;
    }
    const ownedIds = actor.customerMasterIds ?? [];
    const ownsIt =
      (actor.customerId && inquiry.customerId === actor.customerId) ||
      (inquiry.customerMasterId && ownedIds.includes(inquiry.customerMasterId));
    if (!ownsIt) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    res.json({ inquiry });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load inquiry.' });
  }
});

/** List quotations belonging to this customer. */
customerPortalRouter.get('/quotations', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const prisma = getPrisma();
    if (!prisma) {
      res.json({ quotations: [], total: 0, page: 1, pageSize: 25 });
      return;
    }
    const customerMasterIds = actor.customerMasterIds;
    const customerId = actor.customerId;

    const orFilter = [];
    if (customerId) orFilter.push({ inquiry: { customerId } });
    if (customerMasterIds?.length) orFilter.push({ inquiry: { customerMasterId: { in: customerMasterIds } } });

    const quotations = await prisma.commercialQuotation.findMany({
      where: orFilter.length ? { OR: orFilter } : { id: { equals: 'none' } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        quotationNumber: true,
        status: true,
        versionNo: true,
        createdAt: true,
        currency: true,
        isCurrent: true,
        inquiry: { select: { inquiryNumber: true } },
      },
    });

    res.json({
      quotations: quotations.map((q) => ({
        id: q.id,
        quotationNumber: q.quotationNumber,
        status: q.status,
        version: q.versionNo,
        currency: q.currency,
        createdAt: q.createdAt,
        inquiryNumber: q.inquiry?.inquiryNumber ?? null,
        isCurrent: q.isCurrent,
      })),
      total: quotations.length,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load quotations.' });
  }
});

/** Active destination ports for the customer's Country / Port pickers (no cost data). */
customerPortalRouter.get('/destination-ports', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const ports = await listDestinationPorts({ active: true });
    res.json({ ports: ports.map((p) => ({ code: p.code, name: p.name, countryCode: p.countryCode })) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load destination ports.' });
  }
});

/** Get a single quotation detail. */
customerPortalRouter.get('/quotations/:id', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const prisma = getPrisma();
    if (!prisma) {
      res.status(503).json({ error: 'Database not available.' });
      return;
    }
    const q = await prisma.commercialQuotation.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        quotationNumber: true,
        status: true,
        versionNo: true,
        createdAt: true,
        currency: true,
        validityDays: true,
        remarks: true,
        inquiry: {
          select: {
            customerName: true,
            projectName: true,
            customerId: true,
            customerMasterId: true,
            lines: {
              select: {
                id: true,
                lineNumber: true,
                materialNumber: true,
                cableDescription: true,
                requestedLengthMeters: true,
                status: true,
                quotationLines: {
                  where: { quotationId: req.params.id },
                  select: { sellingPrice: true, quantity: true },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });
    if (!q) {
      res.status(404).json({ error: 'Quotation not found.' });
      return;
    }
    const ownedIds = actor.customerMasterIds ?? [];
    const ownsIt =
      (actor.customerId && q.inquiry?.customerId === actor.customerId) ||
      (q.inquiry?.customerMasterId && ownedIds.includes(q.inquiry.customerMasterId));
    if (!ownsIt) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    res.json({
      quotation: {
        id: q.id,
        quotationNumber: q.quotationNumber,
        status: q.status,
        quotationDate: q.createdAt,
        currency: q.currency,
        validityDays: q.validityDays,
        notes: q.remarks,
        customerName: q.inquiry?.customerName ?? '',
        projectName: q.inquiry?.projectName ?? null,
        lines: (q.inquiry?.lines ?? []).map((l) => ({
          id: l.id,
          lineNumber: l.lineNumber,
          cableCode: l.materialNumber,
          cableDescription: l.cableDescription,
          requiredQtyM: Number(l.requestedLengthMeters),
          status: l.status,
          unitPriceUsd: l.quotationLines[0]?.sellingPrice != null ? Number(l.quotationLines[0].sellingPrice) : null,
          totalPriceUsd: (l.quotationLines[0]?.sellingPrice != null && l.quotationLines[0]?.quantity != null)
            ? Number(l.quotationLines[0].sellingPrice) * Number(l.quotationLines[0].quantity)
            : null,
        })),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load quotation.' });
  }
});
