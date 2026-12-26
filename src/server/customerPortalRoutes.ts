import { Router, type Response } from 'express';
import { customerOfferNumberLabel, isOfferIssued } from '../domain/quotationDraftNumber';
import { inquiryFileViewerOf } from '../domain/inquiryFileVisibility';
import { resolveRequestActor, type RequestActor } from './auth';
import { listInquiries, getInquiryById } from './commercialRepository';
import { isVipCustomer, projectInquiryForActor } from './commercialProjection';
import { getPrisma } from './db';
import { listCustomerDeliveryCombinations, listDestinationPorts } from './shippingCostRepository';
import {
  assertCustomerPortalPermission,
  assertCustomerPortalPermissionCode,
  ensureDefaultCustomerPortalPermissions,
  resolveCustomerPortalPermissions,
  type CustomerPortalPermissionCode,
} from './customerPortalPermissions';
import { hashPassword } from '../domain/passwordService';
import { appendServerAudit } from './serverAudit';
import { customerShippingIsRestricted } from './customerShippingPolicy';
import { ACTIVE_COMPANY_LINK } from './customerCompanyStatus';
import { accessoriesAreRestricted, customerAccessoryPolicies, customerShippingPolicies } from './customerPolicyLookups';
import { listAccessories } from './accessoryRepository';
import { listCustomerDocuments } from './customerDocumentRepository';
import { customerScopeGateDenial } from './customerScope';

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
  // P4: every customer portal path needs exactly one established company; no or several companies is a 403.
  const denied = await customerScopeGateDenial(actor);
  if (denied) {
    res.status(403).json({ error: denied.message, code: denied.code });
    return null;
  }
  return actor;
}

/** The company's owner decides what each of its users may open; a page asks before it reads. */
async function mayRead(actor: RequestActor, code: CustomerPortalPermissionCode, res: Response): Promise<boolean> {
  if ((await resolveCustomerPortalPermissions(actor)).includes(code)) return true;
  // A user whose rights nobody has set yet has the usual ones (they are written the first time somebody opens the page of users).
  if (!(await getPrisma()?.customerUserPermission.count({ where: { customerUser: { userAccountId: actor.id } } }))) return true;
  res.status(403).json({ error: `Customer portal permission required: ${code}`, code: 'FORBIDDEN' });
  return false;
}

async function requireCustomerOwnerManager(actor: RequestActor, res: Response) {
  const prisma = getPrisma();
  const scope = actor.customerMasterIds?.length ? actor.customerMasterIds : actor.customerId ? [actor.customerId] : [];
  if (!prisma || !actor.id || scope.length === 0) {
    res.status(403).json({ error: 'Customer ownership scope is required.', code: 'FORBIDDEN' });
    return null;
  }
  const link = await prisma.customerUser.findFirst({
    where: { userAccountId: actor.id, customerId: { in: scope }, ...ACTIVE_COMPANY_LINK },
    include: { customer: { select: { id: true, code: true, ownersCanManageUsers: true } } },
  });
  if (!link || link.customerRole !== 'OWNER' || !link.customer.ownersCanManageUsers) {
    res.status(403).json({ error: 'Only an active customer owner may manage portal users.', code: 'FORBIDDEN' });
    return null;
  }
  return { prisma, scope, customerId: link.customer.id };
}

export function requireCustomerScope(actor: RequestActor, res: Pick<Response, 'status'>): string[] | null {
  const scope = actor.customerMasterIds?.length ? actor.customerMasterIds : actor.customerId ? [actor.customerId] : [];
  if (scope.length === 0) {
    res.status(403).json({ error: 'An active customer assignment is required.', code: 'CUSTOMER_SCOPE_REQUIRED' });
    return null;
  }
  return scope;
}

customerPortalRouter.get('/profile', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const prisma = getPrisma();
    const scope = actor.customerMasterIds?.length ? actor.customerMasterIds : actor.customerId ? [actor.customerId] : [];
    if (!prisma || scope.length === 0) return res.status(404).json({ error: 'Customer profile not found.', code: 'NOT_FOUND' });
    const customer = await prisma.customer.findFirst({
      where: { id: { in: scope }, status: 'ACTIVE' },
      select: {
        id: true,
        code: true,
        name: true,
        legalName: true,
        countryCode: true,
        defaultCurrency: true,
        defaultIncoterm: true,
        companyLogoUrl: true,
        companyTagline: true,
        registrationNumber: true,
        contractStartDate: true,
        contractEndDate: true,
        brandPrimaryColor: true,
        brandSecondaryColor: true,
        commercialConditions: true,
        catalogPolicy: true,
        drumPolicy: true,
        shippingPolicy: true,
        accessoryPolicy: true,
        ownersCanManageUsers: true,
      },
      orderBy: { code: 'asc' },
    });
    if (!customer) return res.status(404).json({ error: 'Customer profile not found.', code: 'NOT_FOUND' });
    res.json({ profile: customer });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load customer profile.', code: 'INTERNAL_ERROR' });
  }
});

customerPortalRouter.get('/accessories', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:CATALOG:VIEW');
    const prisma = getPrisma();
    const ids = requireCustomerScope(actor, res);
    if (!ids) return;
    // A6: the company's accessory policy applies whatever its status.
    const restricted = prisma ? accessoriesAreRestricted(await customerAccessoryPolicies(prisma, ids)) : false;
    if (!restricted) return res.json({ accessories: await listAccessories(true), restricted: false });
    const assignments = await prisma?.customerAccessoryAssignment.findMany({ where: { customerId: { in: ids }, available: true }, include: { accessory: true }, orderBy: { accessoryCode: 'asc' } });
    res.json({ accessories: (assignments || []).map((a) => a.accessory), restricted: true });
  } catch (err) {
    const error = err as Error & { code?: string };
    res.status(error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN' ? 403 : 500).json({ error: error.message, code: error.code || 'INTERNAL_ERROR' });
  }
});

customerPortalRouter.get('/documents', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:DOCUMENT:VIEW');
    const ids = actor.customerMasterIds ?? [];
    const documents = (await Promise.all(ids.map((id) => listCustomerDocuments(id, true)))).flat();
    res.json({ documents: documents.map((document) => ({ ...document, storedFile: { id: document.storedFile.id, fileName: document.storedFile.fileName, mimeType: document.storedFile.mimeType, sizeBytes: document.storedFile.sizeBytes, createdAt: document.storedFile.createdAt } })) });
  } catch (err) {
    const error = err as Error & { code?: string };
    res.status(error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN' ? 403 : 500).json({ error: error.message, code: error.code || 'INTERNAL_ERROR' });
  }
});

customerPortalRouter.get('/users', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:USER:VIEW');
    const prisma = getPrisma();
    const scope = actor.customerMasterIds?.length ? actor.customerMasterIds : actor.customerId ? [actor.customerId] : [];
    if (!prisma || scope.length === 0) return res.json({ users: [] });
    const links = await prisma.customerUser.findMany({
      where: { customerId: { in: scope } },
      orderBy: [{ customerId: 'asc' }, { assignedAt: 'asc' }],
      include: {
        customer: { select: { id: true, code: true, name: true } },
        userAccount: { select: { id: true, email: true, fullName: true, username: true, status: true } },
        permissions: { where: { active: true }, select: { permissionCode: true } },
      },
    });
    res.json({ users: links.map((link) => ({
      id: link.id,
      status: link.status,
      customerRole: link.customerRole,
      assignedAt: link.assignedAt,
      customer: link.customer,
      user: link.userAccount,
      permissionCodes: link.permissions.map((permission) => permission.permissionCode),
    })) });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Unable to list customer users.', code: 'FORBIDDEN' });
  }
});

customerPortalRouter.post('/users', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const manager = await requireCustomerOwnerManager(actor, res);
    if (!manager) return;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || '').trim();
    const temporaryPassword = String(req.body?.temporaryPassword || '');
    if (!email || !fullName || temporaryPassword.length < 12) {
      return res.status(400).json({ error: 'email, fullName, and a temporaryPassword of at least 12 characters are required.', code: 'VALIDATION_FAILED' });
    }
    const customerId = manager.customerId;
    const existing = await manager.prisma.userAccount.findFirst({ where: { OR: [{ email }, { username: email }] }, select: { id: true } });
    if (existing) return res.status(409).json({ error: 'A user with this email already exists.', code: 'CONFLICT' });
    const passwordHash = await hashPassword(temporaryPassword);
    const created = await manager.prisma.$transaction(async (tx) => {
      const user = await tx.userAccount.create({
        data: {
          username: email,
          email,
          fullName,
          passwordHash,
          passwordChangedAt: new Date(),
          userType: 'customer',
          customerId,
          createdBy: actor.id,
        },
      });
      const role = await tx.role.findUnique({ where: { code: 'CUSTOMER_USER' } });
      if (!role) throw Object.assign(new Error('Customer user role is not configured.'), { code: 'CONFIGURATION_REQUIRED', http: 503 });
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id, assignedBy: actor.id } });
      const link = await tx.customerUser.create({ data: { customerId, userAccountId: user.id, customerRole: 'USER', assignedBy: actor.id } });
      await ensureDefaultCustomerPortalPermissions(tx, link.id, actor.id || actor.email || 'portal-owner');
      return link;
    });
    await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerUser', entityId: created.id, action: 'CREATE_PORTAL_USER', newValue: { customerId, email, userId: created.userAccountId } });
    res.status(201).json({ user: { id: created.id, status: created.status, customerRole: created.customerRole, userId: created.userAccountId, email, fullName } });
  } catch (err) {
    const error = err as Error & { code?: string; http?: number };
    res.status(error.http || (error.code === 'CONFLICT' ? 409 : 400)).json({ error: error.message, code: error.code || 'BAD_REQUEST' });
  }
});

customerPortalRouter.patch('/users/:id', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const manager = await requireCustomerOwnerManager(actor, res);
    if (!manager) return;
    const link = await manager.prisma.customerUser.findFirst({ where: { id: req.params.id, customerId: { in: manager.scope } } });
    if (!link) return res.status(404).json({ error: 'Customer user assignment not found.', code: 'NOT_FOUND' });
    const status = req.body?.status === 'INACTIVE' ? 'INACTIVE' : req.body?.status === 'ACTIVE' ? 'ACTIVE' : null;
    if (!status) return res.status(400).json({ error: 'status must be ACTIVE or INACTIVE.', code: 'VALIDATION_FAILED' });
    const updated = await manager.prisma.customerUser.update({ where: { id: link.id }, data: { status }, include: { userAccount: true } });
    res.json({ user: { id: updated.id, status: updated.status, customerRole: updated.customerRole, user: { id: updated.userAccount.id, email: updated.userAccount.email, fullName: updated.userAccount.fullName } } });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Unable to update customer user.', code: 'FORBIDDEN' });
  }
});

customerPortalRouter.put('/users/:id/permissions', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    const manager = await requireCustomerOwnerManager(actor, res);
    if (!manager) return;
    const link = await manager.prisma.customerUser.findFirst({
      where: { id: req.params.id, customerId: { in: manager.scope } },
      include: { permissions: { where: { active: true }, select: { permissionCode: true } } },
    });
    if (!link) return res.status(404).json({ error: 'Customer user assignment not found.', code: 'NOT_FOUND' });
    const rawCodes = Array.isArray(req.body?.permissionCodes) ? req.body.permissionCodes : [];
    const permissionCodes = [...new Set<string>(rawCodes.map((code: unknown) => String(code).trim()).filter(Boolean))];
    permissionCodes.forEach(assertCustomerPortalPermissionCode);
    const previous = link.permissions.map((permission) => permission.permissionCode);
    await manager.prisma.$transaction(async (tx) => {
      await tx.customerUserPermission.deleteMany({ where: { customerUserId: link.id } });
      if (permissionCodes.length) {
        await tx.customerUserPermission.createMany({
          data: permissionCodes.map((permissionCode) => ({ customerUserId: link.id, permissionCode, createdBy: actor.id })),
        });
      }
    });
    await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerUser', entityId: link.id, action: 'UPDATE_PORTAL_PERMISSIONS', oldValue: { permissionCodes: previous }, newValue: { permissionCodes } });
    res.json({ userId: link.userAccountId, permissionCodes });
  } catch (err) {
    const error = err as Error & { code?: string };
    res.status(error.code === 'VALIDATION_FAILED' ? 400 : 403).json({ error: error.message, code: error.code || 'FORBIDDEN' });
  }
});

/** List inquiries belonging to this customer. */
customerPortalRouter.get('/inquiries', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:INQUIRY:VIEW');
    const customerMasterIds = requireCustomerScope(actor, res);
    if (!customerMasterIds) return;
    const result = await listInquiries({
      customerMasterIds,
      customerId: undefined,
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
    const error = err as Error & { code?: string };
    if (error.code === 'FORBIDDEN' || error.code === 'UNAUTHORIZED') {
      return res.status(403).json({ error: error.message, code: error.code });
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load inquiries.' });
  }
});

/** Get a single inquiry detail. */
customerPortalRouter.get('/inquiries/:id', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  if (!(await mayRead(actor, 'CUSTOMER_PORTAL:INQUIRY:VIEW', res))) return;
  try {
    const inquiry = await getInquiryById(req.params.id, inquiryFileViewerOf(actor));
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
    res.json({ inquiry: projectInquiryForActor(inquiry, actor) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load inquiry.' });
  }
});

/** List quotations belonging to this customer. */
customerPortalRouter.get('/quotations', async (req, res) => {
  const actor = await requireCustomerActor(req.headers.authorization, res);
  if (!actor) return;
  if (!(await mayRead(actor, 'CUSTOMER_PORTAL:QUOTATION:VIEW', res))) return;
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
        issuedAt: true,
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
        quotationNumber: customerOfferNumberLabel(q),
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
    const prisma = getPrisma();
    const scope = requireCustomerScope(actor, res);
    if (!scope) return;
    // A6: the company's shipping policy applies whatever its status.
    const policies = prisma ? await customerShippingPolicies(prisma, scope) : [];
    const restricted = customerShippingIsRestricted(policies);
    if (restricted) {
      const combinations = (await Promise.all(scope.map((customerId) => listCustomerDeliveryCombinations(customerId)))).flat();
      const unique = new Map(combinations.map((row) => [row.destinationPortCode, { code: row.destinationPortCode, name: row.destinationPortName, countryCode: row.countryCode }]));
      return res.json({ ports: [...unique.values()] });
    }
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
  if (!(await mayRead(actor, 'CUSTOMER_PORTAL:QUOTATION:VIEW', res))) return;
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
        issuedAt: true,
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
    // The VIP customer prices for themselves; anyone else reads a price once the offer is issued.
    const showPrice = isVipCustomer(actor) || isOfferIssued(q);
    res.json({
      quotation: {
        id: q.id,
        quotationNumber: customerOfferNumberLabel(q),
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
          unitPriceUsd: showPrice && l.quotationLines[0]?.sellingPrice != null ? Number(l.quotationLines[0].sellingPrice) : null,
          totalPriceUsd: (showPrice && l.quotationLines[0]?.sellingPrice != null && l.quotationLines[0]?.quantity != null)
            ? Number(l.quotationLines[0].sellingPrice) * Number(l.quotationLines[0].quantity)
            : null,
        })),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load quotation.' });
  }
});
