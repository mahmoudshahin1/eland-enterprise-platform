/**
 * Lean CRM API (Energya Quotation) — internal users only.
 *
 *   GET   /api/crm/accounts?q=             customers with open pipeline counts
 *   GET   /api/crm/accounts/:customerId    account 360: contacts, opportunities, activities, inquiries, KPIs
 *   POST  /api/crm/opportunities           create
 *   PATCH /api/crm/opportunities/:id       update fields or stage (LOST needs a reason)
 *   POST  /api/crm/activities              log a call / email / meeting / visit / task / note
 *   PATCH /api/crm/activities/:id/complete mark a task done
 */
import { Router } from 'express';
import { rowsInSalesScope, salesRecordWhere } from './salesRecordScope';
import { DomainError, issue } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { assertCanManageInquiry } from './rbac';
import { getPrisma } from './db';
import { appendServerAudit } from './serverAudit';
import { loadCrmSettings, opportunityExtraFields } from './crmModuleRoutes';
import { respondIfCustomerInactiveForQuoting } from './customerCompanyStatus';
import {
  CRM_LOSS_REASONS,
  CRM_OPEN_STAGES,
  applyStageChange,
  nextOpportunityNumber,
  summariseOpportunities,
  validateActivityCreate,
  validateOpportunityCreate,
} from '../domain/crmDomain';

export const crmRouter = Router();

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

async function requireInternal(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The CRM is for internal users.');
  assertCanManageInquiry(actor);
  return actor;
}

function send(res: { status: (n: number) => { json: (b: unknown) => unknown } }, err: unknown) {
  if (respondIfCustomerInactiveForQuoting(err, res)) return;
  if (err instanceof DomainError) {
    const status = err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : err.code === 'DATA_REQUIRED' ? 503 : 400;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: (err as Error)?.message || 'CRM request failed.', code: 'ERROR' });
}

const toNum = (v: unknown) => (v == null ? null : Number(v));
const actorName = (a: RequestActor) => a.name || a.email || a.id || 'user';

crmRouter.get('/meta', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = getPrisma();
    const settings = prisma ? await loadCrmSettings(prisma) : null;
    res.json({ lossReasons: settings?.lossReasons || CRM_LOSS_REASONS, competitors: settings?.competitors || [] });
  } catch (err) {
    send(res, err);
  }
});

crmRouter.get('/accounts', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const customers = await prisma.customer.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] } : {},
      orderBy: { name: 'asc' },
      take: 50,
      select: {
        id: true, code: true, name: true, status: true, defaultInquiryProcessCode: true,
        crmOpportunities: { where: { stage: { in: CRM_OPEN_STAGES } }, select: { estimatedValue: true, currency: true } },
        _count: { select: { inquiries: true } },
      },
    });
    res.json({
      accounts: customers.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        status: c.status,
        workflow: c.defaultInquiryProcessCode === 'VIP_FAST_TRACK' ? 'VIP' : 'STANDARD',
        openOpportunities: c.crmOpportunities.length,
        openByCurrency: c.crmOpportunities.reduce<Record<string, number>>((m, o) => {
          m[o.currency] = (m[o.currency] || 0) + (toNum(o.estimatedValue) ?? 0);
          return m;
        }, {}),
        inquiries: c._count.inquiries,
      })),
    });
  } catch (err) {
    send(res, err);
  }
});

crmRouter.get('/accounts/:customerId', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const c = await prisma.customer.findUnique({
      where: { id: req.params.customerId },
      include: {
        contacts: { where: { active: true }, orderBy: { isPrimary: 'desc' } },
        paymentTerm: true,
        crmOpportunities: { orderBy: [{ stage: 'asc' }, { expectedCloseDate: 'asc' }] },
        crmActivities: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!c) throw issue('NOT_FOUND', 'Customer not found.');
    const inquiries = await prisma.commercialInquiry.findMany({
      where: { AND: [{ customerMasterId: c.id, isCurrent: true }, (await salesRecordWhere(actor)) ?? {}] },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, inquiryNumber: true, status: true, projectName: true, createdAt: true },
    });
    const open = await rowsInSalesScope(actor, c.crmOpportunities, (o) => o.inquiryId);
    const hidden = new Set(c.crmOpportunities.filter((o) => !open.includes(o)).map((o) => o.id));
    const opportunities = open.map((o) => ({ ...o, estimatedValue: toNum(o.estimatedValue) }));
    res.json({
      account: {
        id: c.id,
        code: c.code,
        name: c.name,
        status: c.status,
        workflow: c.defaultInquiryProcessCode === 'VIP_FAST_TRACK' ? 'VIP' : 'STANDARD',
        currency: c.defaultCurrency,
        paymentTerms: c.paymentTerm?.name || c.paymentTerms || null,
      },
      contacts: c.contacts.map((p) => ({ id: p.id, name: p.name, isPrimary: p.isPrimary, email: p.email ?? null, phone: p.phone ?? null })),
      opportunities,
      activities: c.crmActivities.filter((a) => !a.opportunityId || !hidden.has(a.opportunityId)),
      inquiries,
      summary: summariseOpportunities(opportunities),
    });
  } catch (err) {
    send(res, err);
  }
});

crmRouter.post('/opportunities', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const v = validateOpportunityCreate(req.body || {});
    const customer = await prisma.customer.findUnique({ where: { id: v.customerId }, select: { id: true } });
    if (!customer) throw issue('NOT_FOUND', 'Customer not found.');
    const created = await prisma.crmOpportunity.create({
      data: { ...v, ...opportunityExtraFields(req.body || {}), number: nextOpportunityNumber(), ownerId: actor.id ?? null, ownerName: actorName(actor), createdBy: actorName(actor) },
    });
    await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CrmOpportunity', entityId: created.number, action: 'CREATE', newValue: v });
    res.status(201).json({ opportunity: { ...created, estimatedValue: toNum(created.estimatedValue) } });
  } catch (err) {
    send(res, err);
  }
});

/**
 * rc6: Opportunity → Inquiry. Creates a Sales-led inquiry for the opportunity's customer (same rules as RFQ intake:
 * the customer must be in Customer Master) and links it to the opportunity. Idempotent: a linked inquiry is returned.
 */
crmRouter.post('/opportunities/:id/create-inquiry', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    assertCanManageInquiry(actor);
    const prisma = requirePrisma();
    const opp = await prisma.crmOpportunity.findUnique({ where: { id: req.params.id } });
    if (!opp) throw issue('NOT_FOUND', 'Opportunity not found.');
    if (opp.inquiryId) {
      const existing = await prisma.commercialInquiry.findUnique({ where: { id: opp.inquiryId }, select: { id: true, inquiryNumber: true } });
      if (existing) return res.json({ inquiry: existing, created: false });
    }
    const { createInquiry } = await import('./commercialRepository');
    const inquiry = await createInquiry(
      {
        customerMasterId: opp.customerId,
        projectName: opp.name,
        currency: opp.currency || 'USD',
        notes: `Created from CRM opportunity ${opp.number}.`,
      },
      actor
    );
    await prisma.crmOpportunity.update({ where: { id: opp.id }, data: { inquiryId: inquiry.id } });
    await appendServerAudit({
      actorId: actor.id, actorName: actorName(actor), entity: 'CrmOpportunity', entityId: opp.number,
      action: 'CREATE_INQUIRY', newValue: { inquiryId: inquiry.id, inquiryNumber: inquiry.inquiryNumber },
    });
    res.status(201).json({ inquiry: { id: inquiry.id, inquiryNumber: inquiry.inquiryNumber }, created: true });
  } catch (err) {
    send(res, err);
  }
});

crmRouter.patch('/opportunities/:id', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const current = await prisma.crmOpportunity.findUnique({ where: { id: req.params.id } });
    if (!current) throw issue('NOT_FOUND', 'Opportunity not found.');
    const body = req.body || {};
    const data: Record<string, unknown> = {};
    if (body.stage !== undefined) {
      const settings = await loadCrmSettings(prisma);
      Object.assign(data, applyStageChange(current.stage, { stage: body.stage, lossReason: body.lossReason, lossNote: body.lossNote }, new Date(), settings.lossReasons));
    }
    Object.assign(data, opportunityExtraFields(body));
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name || name.length > 200) throw issue('VALIDATION_FAILED', 'Give the opportunity a name (up to 200 characters).');
      data.name = name;
    }
    if (body.estimatedValue !== undefined) {
      const n = body.estimatedValue === null || body.estimatedValue === '' ? null : Number(body.estimatedValue);
      if (n !== null && (!Number.isFinite(n) || n < 0)) throw issue('VALIDATION_FAILED', 'Estimated value must be zero or more.');
      data.estimatedValue = n;
    }
    if (body.expectedCloseDate !== undefined) {
      const d = body.expectedCloseDate ? new Date(String(body.expectedCloseDate)) : null;
      if (d && Number.isNaN(d.getTime())) throw issue('VALIDATION_FAILED', 'Expected close date is not a valid date.');
      data.expectedCloseDate = d;
    }
    for (const key of ['inquiryId', 'quotationNumber'] as const) {
      if (body[key] !== undefined) data[key] = body[key] ? String(body[key]).slice(0, 64) : null;
    }
    const updated = await prisma.crmOpportunity.update({ where: { id: current.id }, data });
    await appendServerAudit({
      actorId: actor.id, actorName: actorName(actor), entity: 'CrmOpportunity', entityId: current.number,
      action: body.stage !== undefined ? 'STAGE_CHANGE' : 'UPDATE',
      oldValue: { stage: current.stage, estimatedValue: toNum(current.estimatedValue) },
      newValue: data,
    });
    res.json({ opportunity: { ...updated, estimatedValue: toNum(updated.estimatedValue) } });
  } catch (err) {
    send(res, err);
  }
});

crmRouter.post('/activities', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const v = validateActivityCreate(req.body || {});
    const customer = await prisma.customer.findUnique({ where: { id: v.customerId }, select: { id: true } });
    if (!customer) throw issue('NOT_FOUND', 'Customer not found.');
    if (v.opportunityId) {
      const opp = await prisma.crmOpportunity.findUnique({ where: { id: v.opportunityId }, select: { customerId: true } });
      if (!opp || opp.customerId !== v.customerId) throw issue('VALIDATION_FAILED', 'That opportunity belongs to another customer.');
    }
    const created = await prisma.crmActivity.create({
      data: { ...v, completedAt: req.body?.completed === true ? new Date() : null, ownerId: actor.id ?? null, ownerName: actorName(actor), createdBy: actorName(actor) },
    });
    res.status(201).json({ activity: created });
  } catch (err) {
    send(res, err);
  }
});

crmRouter.patch('/activities/:id/complete', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const current = await prisma.crmActivity.findUnique({ where: { id: req.params.id } });
    if (!current) throw issue('NOT_FOUND', 'Activity not found.');
    const updated = await prisma.crmActivity.update({ where: { id: current.id }, data: { completedAt: current.completedAt ?? new Date() } });
    res.json({ activity: updated });
  } catch (err) {
    send(res, err);
  }
});
