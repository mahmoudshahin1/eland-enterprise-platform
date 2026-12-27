/**
 * Full CRM module API (Energya Quotation) — internal users only. Mounted on /api/crm next to crmRoutes.ts.
 *
 *   GET  /settings  ·  PUT /settings                         stages, lost reasons, competitors, automation
 *   GET  /dashboard?scope=me|all&period=2026-Q4              KPIs, stages, by month, activities, attention, leaderboard
 *   GET  /opportunities?pipeline=&owner=&q=&stage=           board / list
 *   GET  /opportunities/:id                                  opportunity record (customer, contacts, inquiry, quotations, project, activities)
 *   GET  /leads · POST /leads · PATCH /leads/:id · POST /leads/:id/convert
 *   GET  /activities?from=&to=&owner=me|all&open=1           calendar / list across accounts
 *   GET  /projects · POST /projects · PATCH /projects/:id
 *   GET  /campaigns · POST /campaigns · PATCH /campaigns/:id
 *   GET  /quotas?period= · PUT /quotas
 *   GET  /reports?period=                                    forecast vs quota, win/loss, stages, cycle
 *   GET  /finance?q= · GET /finance/:customerId · POST /finance · POST /finance/import
 *   POST /sync                                               apply automation rules from inquiries / quotations / orders
 *
 * Writes only CRM tables (and, on lead conversion, one inactive prospect Customer record). Never writes
 * inquiries, quotations, orders, costing or pricing.
 */
import { quotationExtrasTotal } from '../domain/salesTerms';
import { Router } from 'express';
import { rowsInSalesScope } from './salesRecordScope';
import { DRAFT_QUOTATION_NUMBER_PREFIX, internalOfferNumberLabel } from '../domain/quotationDraftNumber';
import type { PrismaClient } from '@prisma/client';
import { DomainError, issue } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { assertCanEnterFinanceData, assertCanManageInquiry, assertCanViewFinanceData } from './rbac';
import { getPrisma } from './db';
import { appendServerAudit } from './serverAudit';
import { CRM_OPEN_STAGES, isOpenStage, nextOpportunityNumber } from '../domain/crmDomain';
import {
  CRM_AUTOMATION_RULES,
  CRM_LEAD_STATUSES,
  CRM_PIPELINES,
  CRM_PROJECT_PHASES,
  creditStatus,
  forecastByOwner,
  idleOpportunities,
  mergeCrmSettings,
  nextCrmNumber,
  normaliseCompanyName,
  pipelineByStage,
  prospectCustomerCode,
  quarterOf,
  stageProbability,
  validateFinanceRow,
  validateLeadInput,
  winLoss,
  type CrmSettings,
} from '../domain/crmModule';

export const crmModuleRouter = Router();

type Db = PrismaClient;

function requirePrisma(): Db {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma as Db;
}

async function requireSignedInInternal(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The CRM is for internal users.');
  return actor;
}

async function requireInternal(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await requireSignedInInternal(req);
  assertCanManageInquiry(actor);
  return actor;
}

/** The finance figures are Finance's own data: Finance reads and enters them without commercial inquiry rights. */
async function requireFinanceReader(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await requireSignedInInternal(req);
  assertCanViewFinanceData(actor);
  return actor;
}

async function requireFinanceWriter(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await requireSignedInInternal(req);
  assertCanEnterFinanceData(actor);
  return actor;
}

function send(res: { status: (n: number) => { json: (b: unknown) => unknown } }, err: unknown) {
  if (err instanceof DomainError) {
    const status = err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : err.code === 'DATA_REQUIRED' ? 503 : 400;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: (err as Error)?.message || 'CRM request failed.', code: 'ERROR' });
}

const toNum = (v: unknown) => (v == null ? null : Number(v));
const actorName = (a: RequestActor) => a.name || a.email || a.id || 'user';
const qs = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** "me" → the signed-in user, "unassigned"/"" → nobody, anything else → that name. */
const ownerFrom = (v: unknown, actor: RequestActor): string | null => {
  const s = v == null ? '' : String(v).trim();
  if (s.toLowerCase() === 'me') return actorName(actor);
  if (!s || s.toLowerCase() === 'unassigned') return null;
  return s.slice(0, 120);
};
const optStr = (v: unknown, max: number) => (v == null || v === '' ? null : String(v).trim().slice(0, max) || null);
const optDate = (v: unknown) => {
  if (v == null || v === '') return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw issue('VALIDATION_FAILED', 'A date is not valid.');
  return d;
};
const optMoney = (v: unknown, label: string) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) throw issue('VALIDATION_FAILED', `${label} must be zero or more.`);
  return n;
};

/* ---------------- Settings ---------------- */

const SETTINGS_KEY = 'crm';

export async function loadCrmSettings(prisma: unknown): Promise<CrmSettings> {
  try {
    const row = await (prisma as Db).crmSetting.findUnique({ where: { key: SETTINGS_KEY } });
    return mergeCrmSettings((row?.value as Record<string, unknown>) || null);
  } catch {
    return mergeCrmSettings(null);
  }
}

/** Optional opportunity fields added by the full CRM module (used by create and update). */
export function opportunityExtraFields(body: Record<string, unknown>): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (body.pipeline !== undefined) {
    const p = String(body.pipeline || 'PROJECTS').toUpperCase();
    if (!(CRM_PIPELINES as readonly string[]).includes(p)) throw issue('VALIDATION_FAILED', `Pipeline must be one of ${CRM_PIPELINES.join(', ')}.`);
    data.pipeline = p;
  }
  if (body.probability !== undefined) {
    if (body.probability === null || body.probability === '') data.probability = null;
    else {
      const n = Number(body.probability);
      if (!Number.isInteger(n) || n < 0 || n > 100) throw issue('VALIDATION_FAILED', 'Probability must be a whole number from 0 to 100.');
      data.probability = n;
    }
  }
  if (body.priceGapPct !== undefined) {
    if (body.priceGapPct === null || body.priceGapPct === '') data.priceGapPct = null;
    else {
      const n = Number(body.priceGapPct);
      if (!Number.isFinite(n) || Math.abs(n) > 1000) throw issue('VALIDATION_FAILED', 'Price gap must be a percentage.');
      data.priceGapPct = n;
    }
  }
  for (const k of ['source', 'competitor'] as const) if (body[k] !== undefined) data[k] = optStr(body[k], 120);
  for (const k of ['projectId', 'contactId', 'leadId'] as const) if (body[k] !== undefined) data[k] = optStr(body[k], 64);
  return data;
}

crmModuleRouter.get('/settings', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    res.json({ settings: await loadCrmSettings(prisma), automationRules: CRM_AUTOMATION_RULES });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.put('/settings', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const before = await loadCrmSettings(prisma);
    const next = mergeCrmSettings({ ...before, ...(req.body || {}) });
    await prisma.crmSetting.upsert({
      where: { key: SETTINGS_KEY },
      create: { key: SETTINGS_KEY, value: next as never, updatedBy: actorName(actor) },
      update: { value: next as never, updatedBy: actorName(actor) },
    });
    await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CrmSetting', entityId: SETTINGS_KEY, action: 'UPDATE', oldValue: before, newValue: next });
    res.json({ settings: next });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Opportunities ---------------- */

type OppRow = Awaited<ReturnType<Db['crmOpportunity']['findMany']>>[number] & { customer?: { name: string; code: string } };

async function opportunitiesWithActivity(prisma: Db, where: Record<string, unknown>) {
  const opps = (await prisma.crmOpportunity.findMany({
    where,
    include: { customer: { select: { name: true, code: true } }, project: { select: { id: true, name: true } } },
    orderBy: [{ expectedCloseDate: 'asc' }, { createdAt: 'desc' }],
    take: 1000,
  })) as unknown as Array<OppRow & { project?: { id: string; name: string } | null }>;
  const ids = opps.map((o) => o.id);
  const last = ids.length
    ? await prisma.crmActivity.groupBy({ by: ['opportunityId'], where: { opportunityId: { in: ids } }, _max: { createdAt: true } })
    : [];
  const lastBy = new Map(last.map((l) => [l.opportunityId, l._max.createdAt]));
  const next = ids.length
    ? await prisma.crmActivity.findMany({ where: { opportunityId: { in: ids }, completedAt: null }, orderBy: { dueAt: 'asc' }, select: { opportunityId: true, subject: true, type: true, dueAt: true } })
    : [];
  const nextBy = new Map<string, (typeof next)[number]>();
  for (const a of next) if (a.opportunityId && !nextBy.has(a.opportunityId)) nextBy.set(a.opportunityId, a);
  return opps.map((o) => ({
    ...o,
    estimatedValue: toNum(o.estimatedValue),
    priceGapPct: toNum((o as unknown as { priceGapPct?: unknown }).priceGapPct),
    lastActivityAt: lastBy.get(o.id) || null,
    nextActivity: nextBy.get(o.id) || null,
  }));
}

crmModuleRouter.get('/opportunities', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const settings = await loadCrmSettings(prisma);
    const where: Record<string, unknown> = {};
    const pipeline = qs(req.query.pipeline).toUpperCase();
    if (pipeline) where.pipeline = pipeline;
    const owner = qs(req.query.owner);
    if (owner) where.ownerName = owner;
    const stage = qs(req.query.stage).toUpperCase();
    if (stage) where.stage = stage;
    const q = qs(req.query.q);
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { number: { contains: q, mode: 'insensitive' } }, { quotationNumber: { contains: q, mode: 'insensitive' } }, { customer: { name: { contains: q, mode: 'insensitive' } } }];
    const rows = await rowsInSalesScope(actor, await opportunitiesWithActivity(prisma, where), (o) => o.inquiryId);
    const idle = new Set(idleOpportunities(rows, new Date(), settings).map((o) => o.id));
    res.json({
      opportunities: rows.map((o) => ({ ...o, effectiveProbability: stageProbability(o.stage, o.probability, settings), idle: idle.has(o.id) })),
      settings,
    });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.get('/opportunities/:id', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const settings = await loadCrmSettings(prisma);
    const o = await prisma.crmOpportunity.findFirst({
      where: { OR: [{ id: req.params.id }, { number: req.params.id }] },
      include: {
        customer: { select: { id: true, name: true, code: true, contacts: { where: { active: true }, orderBy: { isPrimary: 'desc' } } } },
        project: true,
        activities: { orderBy: { createdAt: 'desc' }, take: 200 },
      },
    });
    if (!o) throw issue('NOT_FOUND', 'Opportunity not found.');
    const found = o.inquiryId
      ? await prisma.commercialInquiry.findUnique({ where: { id: o.inquiryId }, select: { id: true, inquiryNumber: true, status: true, projectName: true, currency: true, commercialMetadata: true } })
      : null;
    const { commercialMetadata, ...inquiry } = found ?? { commercialMetadata: null };
    const quotations = o.inquiryId
      ? await prisma.commercialQuotation.findMany({
          where: { inquiryId: o.inquiryId },
          orderBy: [{ versionNo: 'desc' }],
          select: { id: true, quotationNumber: true, versionNo: true, status: true, currency: true, sellingPrice: true, createdAt: true, issuedAt: true },
        })
      : [];
    const finance = await prisma.customerFinanceSnapshot.findFirst({ where: { customerId: o.customerId }, orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }] });
    res.json({
      opportunity: { ...o, estimatedValue: toNum(o.estimatedValue), priceGapPct: toNum(o.priceGapPct), effectiveProbability: stageProbability(o.stage, o.probability, settings) },
      inquiry: found && inquiry,
      quotations: quotations.map((q) => ({ ...q, quotationNumber: internalOfferNumberLabel(q), sellingPrice: q.sellingPrice == null ? toNum(q.sellingPrice) : Number(q.sellingPrice) + (quotationExtrasTotal(Number(q.sellingPrice), commercialMetadata, q.currency) ?? 0) })),
      finance: finance ? financeView(finance) : null,
      settings,
    });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Dashboard ---------------- */

crmModuleRouter.get('/dashboard', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const settings = await loadCrmSettings(prisma);
    const mine = qs(req.query.scope) === 'me';
    const period = qs(req.query.period) || quarterOf(new Date());
    const ownerFilter = mine ? { ownerName: actorName(actor) } : {};
    const opps = await opportunitiesWithActivity(prisma, ownerFilter);
    const yearAgo = new Date(Date.now() - 365 * 86_400_000);
    const open = opps.filter((o) => isOpenStage(o.stage));
    const recentClosed = opps.filter((o) => !isOpenStage(o.stage) && (!o.closedAt || new Date(o.closedAt) >= yearAgo));
    const forecast = forecastByOwner(opps, period, settings);
    const totals = forecast.reduce((a, r) => ({ won: a.won + r.won, forecast: a.forecast + r.forecast }), { won: 0, forecast: 0 });
    const quotas = await prisma.crmQuota.findMany({ where: { period, ...(mine ? { ownerName: actorName(actor) } : {}) } });
    const quotaTotal = quotas.reduce((a, q) => a + Number(q.amount), 0);
    const leads30 = await prisma.crmLead.count({ where: { createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) }, ...(mine ? { ownerName: actorName(actor) } : {}) } });
    const unassignedLeads = await prisma.crmLead.count({ where: { ownerName: null, status: { in: ['NEW', 'CONTACTED'] } } });
    const now = new Date();
    const acts = await prisma.crmActivity.findMany({
      where: { completedAt: null, ...(mine ? { ownerName: actorName(actor) } : {}) },
      include: { customer: { select: { name: true } }, opportunity: { select: { id: true, number: true, name: true } } },
      orderBy: { dueAt: 'asc' },
      take: 12,
    });
    const overdue = await prisma.crmActivity.count({ where: { completedAt: null, dueAt: { lt: now }, ...(mine ? { ownerName: actorName(actor) } : {}) } });
    const projects = await prisma.crmProject.findMany({
      where: { nextDeadline: { gte: now, lte: new Date(now.getTime() + 14 * 86_400_000) } },
      select: { id: true, name: true, nextDeadline: true, nextDeadlineLabel: true },
      orderBy: { nextDeadline: 'asc' },
      take: 5,
    });
    const idle = idleOpportunities(open, now, settings);
    const months: Array<{ month: string; won: number; open: number }> = [];
    for (let i = -2; i < 4; i++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
      const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      const key = d.toISOString().slice(0, 7);
      const won = opps.filter((o) => o.stage === 'WON' && o.closedAt && new Date(o.closedAt) >= d && new Date(o.closedAt) < e).reduce((a, o) => a + (o.estimatedValue ?? 0), 0);
      const openW = open
        .filter((o) => o.expectedCloseDate && new Date(o.expectedCloseDate) >= d && new Date(o.expectedCloseDate) < e)
        .reduce((a, o) => a + ((o.estimatedValue ?? 0) * stageProbability(o.stage, o.probability, settings)) / 100, 0);
      months.push({ month: key, won, open: Math.round(openW) });
    }
    const wl = winLoss(recentClosed);
    res.json({
      period,
      kpis: {
        openCount: open.length,
        openValue: open.reduce((a, o) => a + (o.estimatedValue ?? 0), 0),
        weighted: Math.round(open.reduce((a, o) => a + ((o.estimatedValue ?? 0) * stageProbability(o.stage, o.probability, settings)) / 100, 0)),
        wonPeriod: totals.won,
        forecastPeriod: totals.forecast,
        quotaPeriod: quotaTotal || null,
        winRate12m: wl.winRateByCount,
        winRateByValue12m: wl.winRateByValue,
        leads30,
        overdueActivities: overdue,
      },
      stages: pipelineByStage(opps.filter((o) => isOpenStage(o.stage) || recentClosed.includes(o)), settings),
      months,
      activities: acts,
      attention: {
        idle: idle.slice(0, 10).map((o) => ({ id: o.id, number: o.number, name: o.name, stage: o.stage, idleDays: o.idleDays })),
        unassignedLeads,
        deadlines: projects,
      },
      leaderboard: forecast.map((r) => ({ owner: r.owner, won: r.won })).sort((a, b) => b.won - a.won).slice(0, 8),
      currencyNote: 'Values are shown as entered on each opportunity (mostly USD); they are not converted.',
    });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Leads ---------------- */

crmModuleRouter.get('/leads', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const where: Record<string, unknown> = {};
    const status = qs(req.query.status).toUpperCase();
    if (status) where.status = status;
    const source = qs(req.query.source);
    if (source) where.source = source;
    if (qs(req.query.owner) === 'unassigned') where.ownerName = null;
    const q = qs(req.query.q);
    if (q) where.OR = [{ company: { contains: q, mode: 'insensitive' } }, { contactName: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, { number: { contains: q, mode: 'insensitive' } }];
    const leads = await prisma.crmLead.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: 500, include: { campaign: { select: { id: true, name: true } } } });
    const bySource = await prisma.crmLead.groupBy({ by: ['source'], _count: { _all: true } });
    res.json({
      leads: leads.map((l) => ({ ...l, estimatedValue: toNum(l.estimatedValue) })),
      sources: bySource.map((s) => ({ source: s.source, count: s._count._all })),
    });
  } catch (err) {
    send(res, err);
  }
});

async function findDuplicates(prisma: Db, company: string, email: string | null) {
  const norm = normaliseCompanyName(company);
  const first = norm.split(' ')[0] || company;
  const customers = await prisma.customer.findMany({ where: { name: { contains: first, mode: 'insensitive' } }, select: { id: true, name: true, code: true }, take: 20 });
  const leads = await prisma.crmLead.findMany({
    where: { OR: [{ company: { contains: first, mode: 'insensitive' } }, ...(email ? [{ email: { equals: email, mode: 'insensitive' as const } }] : [])], status: { not: 'CONVERTED' } },
    select: { id: true, number: true, company: true, status: true },
    take: 20,
  });
  return {
    customers: customers.filter((c) => normaliseCompanyName(c.name) === norm),
    leads: leads.filter((l) => normaliseCompanyName(l.company) === norm || (email && l.company)),
  };
}

crmModuleRouter.post('/leads', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const v = validateLeadInput(req.body || {});
    const dup = await findDuplicates(prisma, v.company, v.email);
    if ((dup.customers.length || dup.leads.length) && req.body?.allowDuplicate !== true) {
      return res.status(409).json({ error: 'A matching account or lead already exists.', code: 'POSSIBLE_DUPLICATE', duplicates: dup });
    }
    const ownerName = req.body?.ownerName === undefined ? actorName(actor) : ownerFrom(req.body.ownerName, actor);
    const created = await prisma.crmLead.create({
      data: {
        ...v,
        qualification: v.qualification as never,
        number: nextCrmNumber('LEAD'),
        ownerName,
        ownerId: ownerName === actorName(actor) ? actor.id ?? null : null,
        createdBy: actorName(actor),
        log: [{ at: new Date().toISOString(), by: actorName(actor), text: `Lead created (source: ${v.source})` }] as never,
      },
    });
    await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CrmLead', entityId: created.number, action: 'CREATE', newValue: { company: v.company, source: v.source } });
    res.status(201).json({ lead: { ...created, estimatedValue: toNum(created.estimatedValue) } });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.patch('/leads/:id', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const cur = await prisma.crmLead.findUnique({ where: { id: req.params.id } });
    if (!cur) throw issue('NOT_FOUND', 'Lead not found.');
    if (cur.status === 'CONVERTED') throw issue('VALIDATION_FAILED', 'This lead is already converted; work on its opportunity instead.');
    const body = req.body || {};
    const merged = validateLeadInput({ ...cur, estimatedValue: toNum(cur.estimatedValue), ...body });
    const data: Record<string, unknown> = { ...merged, qualification: merged.qualification };
    if (body.status !== undefined) {
      const s = String(body.status).toUpperCase();
      if (!(CRM_LEAD_STATUSES as readonly string[]).includes(s) || s === 'CONVERTED') throw issue('VALIDATION_FAILED', 'Use Convert to turn a lead into an opportunity.');
      data.status = s;
    }
    if (body.ownerName !== undefined) data.ownerName = ownerFrom(body.ownerName, actor);
    const log = Array.isArray(cur.log) ? (cur.log as unknown[]) : [];
    const entry = optStr(body.logText, 2000);
    const changes = [body.status !== undefined ? `status → ${data.status}` : '', body.ownerName !== undefined ? `owner → ${data.ownerName || 'unassigned'}` : ''].filter(Boolean).join(', ');
    if (entry || changes) data.log = [{ at: new Date().toISOString(), by: actorName(actor), text: entry || changes }, ...log].slice(0, 200);
    const updated = await prisma.crmLead.update({ where: { id: cur.id }, data: data as never });
    res.json({ lead: { ...updated, estimatedValue: toNum(updated.estimatedValue) } });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.post('/leads/:id/convert', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const lead = await prisma.crmLead.findUnique({ where: { id: req.params.id } });
    if (!lead) throw issue('NOT_FOUND', 'Lead not found.');
    if (lead.status === 'CONVERTED') throw issue('VALIDATION_FAILED', 'This lead is already converted.');
    const body = req.body || {};
    const oppName = optStr(body.opportunityName, 200) || `${lead.company} — ${lead.need ? lead.need.slice(0, 60) : 'new opportunity'}`;
    const pipeline = String(body.pipeline || 'PROJECTS').toUpperCase();
    if (!(CRM_PIPELINES as readonly string[]).includes(pipeline)) throw issue('VALIDATION_FAILED', 'Unknown pipeline.');
    const value = body.estimatedValue !== undefined ? optMoney(body.estimatedValue, 'Estimated value') : toNum(lead.estimatedValue);
    const result = await prisma.$transaction(async (tx) => {
      let customerId = optStr(body.customerId, 64);
      let createdCustomer = false;
      if (customerId) {
        const c = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true } });
        if (!c) throw issue('NOT_FOUND', 'Customer not found.');
      } else {
        // New prospect: an INACTIVE Customer Master record; Administration activates it when trading starts.
        const c = await tx.customer.create({
          data: {
            code: prospectCustomerCode(lead.company),
            name: lead.company,
            status: 'INACTIVE',
            remarks: `Prospect created from CRM lead ${lead.number}. Activate in Administration before quoting.`,
            createdBy: actorName(actor),
          },
        });
        customerId = c.id;
        createdCustomer = true;
      }
      const contact = await tx.customerContact.create({
        data: { customerId, name: lead.contactName, email: lead.email, phone: lead.phone, isPrimary: createdCustomer, crmRole: optStr(body.contactRole, 60), createdBy: actorName(actor) },
      });
      const opp = await tx.crmOpportunity.create({
        data: {
          number: nextOpportunityNumber(),
          customerId,
          name: oppName,
          stage: 'QUALIFYING',
          estimatedValue: value,
          currency: lead.currency,
          expectedCloseDate: optDate(body.expectedCloseDate),
          pipeline,
          source: lead.source,
          leadId: lead.id,
          contactId: contact.id,
          ownerId: actor.id ?? null,
          ownerName: lead.ownerName || actorName(actor),
          createdBy: actorName(actor),
        },
      });
      const log = Array.isArray(lead.log) ? (lead.log as unknown[]) : [];
      await tx.crmLead.update({
        where: { id: lead.id },
        data: {
          status: 'CONVERTED',
          convertedCustomerId: customerId,
          convertedOpportunityId: opp.id,
          log: [{ at: new Date().toISOString(), by: actorName(actor), text: `Converted to ${opp.number}` }, ...log] as never,
        },
      });
      return { opp, customerId, createdCustomer };
    });
    await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CrmLead', entityId: lead.number, action: 'CONVERT', newValue: { opportunity: result.opp.number, customerId: result.customerId, createdCustomer: result.createdCustomer } });
    res.status(201).json({ opportunity: { ...result.opp, estimatedValue: toNum(result.opp.estimatedValue) }, customerId: result.customerId, createdProspectCustomer: result.createdCustomer });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Activities (calendar / list across accounts) ---------------- */

crmModuleRouter.get('/activities', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const where: Record<string, unknown> = {};
    const from = optDate(req.query.from);
    const to = optDate(req.query.to);
    if (from || to) where.dueAt = { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };
    if (qs(req.query.owner) !== 'all') where.ownerName = actorName(actor);
    if (qs(req.query.open) === '1') where.completedAt = null;
    const rows = await prisma.crmActivity.findMany({
      where,
      include: { customer: { select: { id: true, name: true } }, opportunity: { select: { id: true, number: true, name: true } } },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const now = new Date();
    res.json({
      activities: rows,
      counts: {
        dueToday: rows.filter((a) => !a.completedAt && a.dueAt && new Date(a.dueAt).toDateString() === now.toDateString()).length,
        overdue: rows.filter((a) => !a.completedAt && a.dueAt && new Date(a.dueAt) < now && new Date(a.dueAt).toDateString() !== now.toDateString()).length,
        done7: await prisma.crmActivity.count({ where: { completedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, ...(qs(req.query.owner) !== 'all' ? { ownerName: actorName(actor) } : {}) } }),
      },
    });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Projects & tenders ---------------- */

function projectData(body: Record<string, unknown>, partial: boolean) {
  const data: Record<string, unknown> = {};
  const name = optStr(body.name, 200);
  if (!partial || body.name !== undefined) {
    if (!name) throw issue('VALIDATION_FAILED', 'Give the project a name.');
    data.name = name;
  }
  for (const k of ['country', 'endClient', 'consultant', 'epc', 'cableScope', 'nextDeadlineLabel', 'ownerName'] as const) if (body[k] !== undefined) data[k] = optStr(body[k], 300);
  if (body.phase !== undefined) {
    const p = String(body.phase).toUpperCase();
    if (!(CRM_PROJECT_PHASES as readonly string[]).includes(p)) throw issue('VALIDATION_FAILED', 'Unknown project phase.');
    data.phase = p;
  }
  if (body.estimatedValue !== undefined) data.estimatedValue = optMoney(body.estimatedValue, 'Estimated value');
  if (body.nextDeadline !== undefined) data.nextDeadline = optDate(body.nextDeadline);
  for (const k of ['milestones', 'requirements'] as const) {
    if (body[k] !== undefined) {
      if (!Array.isArray(body[k])) throw issue('VALIDATION_FAILED', `${k} must be a list.`);
      data[k] = (body[k] as unknown[]).slice(0, 100);
    }
  }
  return data;
}

crmModuleRouter.get('/projects', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const phase = qs(req.query.phase).toUpperCase();
    const rows = await prisma.crmProject.findMany({
      where: phase ? { phase } : {},
      include: { opportunities: { select: { id: true, number: true, name: true, stage: true, estimatedValue: true, customer: { select: { name: true } } } } },
      orderBy: [{ nextDeadline: 'asc' }, { createdAt: 'desc' }],
      take: 300,
    });
    res.json({ projects: rows.map((p) => ({ ...p, estimatedValue: toNum(p.estimatedValue), opportunities: p.opportunities.map((o) => ({ ...o, estimatedValue: toNum(o.estimatedValue) })) })) });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.post('/projects', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const data = projectData(req.body || {}, false);
    const created = await prisma.crmProject.create({ data: { ...(data as { name: string }), number: nextCrmNumber('PRJ'), createdBy: actorName(actor), ownerName: (data.ownerName as string) || actorName(actor) } as never });
    res.status(201).json({ project: created });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.patch('/projects/:id', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const cur = await prisma.crmProject.findUnique({ where: { id: req.params.id } });
    if (!cur) throw issue('NOT_FOUND', 'Project not found.');
    const updated = await prisma.crmProject.update({ where: { id: cur.id }, data: projectData(req.body || {}, true) as never });
    res.json({ project: updated });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Campaigns ---------------- */

const CAMPAIGN_TYPES = ['EMAIL', 'EVENT', 'PRICE_LIST', 'WEBINAR', 'OTHER'];
const CAMPAIGN_STATUSES = ['DRAFT', 'SCHEDULED', 'RUNNING', 'COMPLETED'];

function campaignData(body: Record<string, unknown>, partial: boolean) {
  const data: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    const name = optStr(body.name, 200);
    if (!name) throw issue('VALIDATION_FAILED', 'Give the campaign a name.');
    data.name = name;
  }
  if (body.type !== undefined) {
    const t = String(body.type).toUpperCase();
    if (!CAMPAIGN_TYPES.includes(t)) throw issue('VALIDATION_FAILED', 'Unknown campaign type.');
    data.type = t;
  }
  if (body.status !== undefined) {
    const s = String(body.status).toUpperCase();
    if (!CAMPAIGN_STATUSES.includes(s)) throw issue('VALIDATION_FAILED', 'Unknown campaign status.');
    data.status = s;
  }
  if (body.startDate !== undefined) data.startDate = optDate(body.startDate);
  if (body.budget !== undefined) data.budget = optMoney(body.budget, 'Budget');
  if (body.audience !== undefined) data.audience = optStr(body.audience, 1000);
  for (const k of ['sent', 'opened', 'clicked'] as const) {
    if (body[k] !== undefined) {
      const n = Number(body[k]);
      if (!Number.isInteger(n) || n < 0) throw issue('VALIDATION_FAILED', `${k} must be a whole number.`);
      data[k] = n;
    }
  }
  return data;
}

crmModuleRouter.get('/campaigns', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const rows = await prisma.crmCampaign.findMany({ orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }], include: { leads: { select: { id: true, convertedOpportunityId: true } } } });
    const oppIds = rows.flatMap((c) => c.leads.map((l) => l.convertedOpportunityId).filter(Boolean)) as string[];
    const opps = oppIds.length ? await prisma.crmOpportunity.findMany({ where: { id: { in: oppIds } }, select: { id: true, stage: true, estimatedValue: true } }) : [];
    const byId = new Map(opps.map((o) => [o.id, o]));
    res.json({
      campaigns: rows.map((c) => {
        const linked = c.leads.map((l) => (l.convertedOpportunityId ? byId.get(l.convertedOpportunityId) : null)).filter(Boolean) as typeof opps;
        return {
          ...c,
          budget: toNum(c.budget),
          leads: undefined,
          leadCount: c.leads.length,
          pipelineValue: linked.filter((o) => isOpenStage(o.stage)).reduce((a, o) => a + (toNum(o.estimatedValue) ?? 0), 0),
          wonValue: linked.filter((o) => o.stage === 'WON').reduce((a, o) => a + (toNum(o.estimatedValue) ?? 0), 0),
        };
      }),
    });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.post('/campaigns', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const created = await prisma.crmCampaign.create({ data: { ...(campaignData(req.body || {}, false) as { name: string }), createdBy: actorName(actor) } as never });
    res.status(201).json({ campaign: created });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.patch('/campaigns/:id', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const cur = await prisma.crmCampaign.findUnique({ where: { id: req.params.id } });
    if (!cur) throw issue('NOT_FOUND', 'Campaign not found.');
    res.json({ campaign: await prisma.crmCampaign.update({ where: { id: cur.id }, data: campaignData(req.body || {}, true) as never }) });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Quotas & reports ---------------- */

crmModuleRouter.get('/quotas', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const period = qs(req.query.period) || quarterOf(new Date());
    const rows = await prisma.crmQuota.findMany({ where: { period }, orderBy: { ownerName: 'asc' } });
    res.json({ period, quotas: rows.map((q) => ({ ...q, amount: Number(q.amount) })) });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.put('/quotas', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const period = qs(req.body?.period) || quarterOf(new Date());
    if (!/^\d{4}-Q[1-4]$/.test(period)) throw issue('VALIDATION_FAILED', 'Period must look like 2026-Q4.');
    const list = Array.isArray(req.body?.quotas) ? req.body.quotas : [];
    for (const q of list) {
      const ownerName = optStr(q.ownerName, 120);
      const amount = optMoney(q.amount, 'Quota');
      if (!ownerName || amount == null) continue;
      await prisma.crmQuota.upsert({
        where: { ownerName_period: { ownerName, period } },
        create: { ownerName, period, amount, currency: 'USD', updatedBy: actorName(actor) },
        update: { amount, updatedBy: actorName(actor) },
      });
    }
    await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CrmQuota', entityId: period, action: 'UPDATE', newValue: list });
    const rows = await prisma.crmQuota.findMany({ where: { period }, orderBy: { ownerName: 'asc' } });
    res.json({ period, quotas: rows.map((q) => ({ ...q, amount: Number(q.amount) })) });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.get('/reports', async (req, res) => {
  try {
    await requireInternal(req);
    const prisma = requirePrisma();
    const settings = await loadCrmSettings(prisma);
    const period = qs(req.query.period) || quarterOf(new Date());
    const opps = await opportunitiesWithActivity(prisma, {});
    const quotas = await prisma.crmQuota.findMany({ where: { period } });
    const qBy = new Map(quotas.map((q) => [q.ownerName, Number(q.amount)]));
    const forecast = forecastByOwner(opps, period, settings).map((r) => ({ ...r, quota: qBy.get(r.owner) ?? null, attainment: qBy.get(r.owner) ? Math.round((100 * r.forecast) / qBy.get(r.owner)!) : null }));
    for (const q of quotas) if (!forecast.some((f) => f.owner === q.ownerName)) forecast.push({ owner: q.ownerName, won: 0, commit: 0, best: 0, pipeline: 0, forecast: 0, quota: Number(q.amount), attainment: 0 });
    const yearAgo = new Date(Date.now() - 365 * 86_400_000);
    const closed12 = opps.filter((o) => !isOpenStage(o.stage) && o.closedAt && new Date(o.closedAt) >= yearAgo);
    const wonDays = closed12.filter((o) => o.stage === 'WON').map((o) => (new Date(o.closedAt!).getTime() - new Date(o.createdAt).getTime()) / 86_400_000);
    const leads = await prisma.crmLead.groupBy({ by: ['source', 'status'], _count: { _all: true } });
    const sourceRows: Record<string, { leads: number; converted: number }> = {};
    for (const l of leads) {
      sourceRows[l.source] = sourceRows[l.source] || { leads: 0, converted: 0 };
      sourceRows[l.source].leads += l._count._all;
      if (l.status === 'CONVERTED') sourceRows[l.source].converted += l._count._all;
    }
    res.json({
      period,
      forecast,
      winLoss: winLoss(closed12),
      stages: pipelineByStage(opps.filter((o) => isOpenStage(o.stage)), settings),
      cycle: { wonDeals: wonDays.length, averageDaysToWin: wonDays.length ? Math.round(wonDays.reduce((a, b) => a + b, 0) / wonDays.length) : null },
      byPipeline: CRM_PIPELINES.map((p) => {
        const l = opps.filter((o) => (o as unknown as { pipeline: string }).pipeline === p);
        return { pipeline: p, open: l.filter((o) => isOpenStage(o.stage)).reduce((a, o) => a + (o.estimatedValue ?? 0), 0), won12m: l.filter((o) => o.stage === 'WON' && o.closedAt && new Date(o.closedAt) >= yearAgo).reduce((a, o) => a + (o.estimatedValue ?? 0), 0) };
      }),
      leadSources: Object.entries(sourceRows).map(([source, v]) => ({ source, ...v })),
    });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Automation sync (reads commercial records, writes CRM only) ---------------- */

crmModuleRouter.post('/sync', async (req, res) => {
  try {
    const actor = await requireInternal(req);
    const prisma = requirePrisma();
    const settings = await loadCrmSettings(prisma);
    const changes: string[] = [];
    const rank = (s: string) => CRM_OPEN_STAGES.indexOf(s as never);
    if (settings.automation.inquirySubmitted) {
      const linked = await prisma.crmOpportunity.findMany({ where: { inquiryId: { not: null } }, select: { inquiryId: true } });
      const have = new Set(linked.map((l) => l.inquiryId));
      const inquiries = await prisma.commercialInquiry.findMany({
        where: { isCurrent: true, status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'ENGINEERING_REVIEW', 'READY_FOR_COMMERCIAL', 'QUOTED'] }, customerMasterId: { not: null } },
        select: { id: true, inquiryNumber: true, projectName: true, customerMasterId: true, currency: true },
        take: 500,
      });
      for (const inq of inquiries) {
        if (have.has(inq.id) || !inq.customerMasterId) continue;
        const o = await prisma.crmOpportunity.create({
          data: { number: nextOpportunityNumber(), customerId: inq.customerMasterId, name: inq.projectName || `Inquiry ${inq.inquiryNumber}`, stage: 'QUOTING', inquiryId: inq.id, currency: inq.currency || 'USD', source: 'Inquiry', createdBy: 'CRM automation', ownerName: null },
        });
        changes.push(`${o.number} created from ${inq.inquiryNumber}`);
      }
    }
    const open = await prisma.crmOpportunity.findMany({ where: { stage: { in: CRM_OPEN_STAGES }, inquiryId: { not: null } }, select: { id: true, number: true, stage: true, inquiryId: true } });
    for (const o of open) {
      if (settings.automation.salesOrderCreated) {
        const so = await prisma.epcSalesOrder.findFirst({ where: { inquiryId: o.inquiryId! }, select: { salesOrderNumber: true } });
        if (so) {
          await prisma.crmOpportunity.update({ where: { id: o.id }, data: { stage: 'WON', closedAt: new Date() } });
          changes.push(`${o.number} won (${so.salesOrderNumber})`);
          continue;
        }
      }
      if (settings.automation.quotationIssued && rank(o.stage) < rank('NEGOTIATION')) {
        const q = await prisma.commercialQuotation.findFirst({ where: { inquiryId: o.inquiryId!, status: { in: ['OPEN', 'SUBMITTED', 'ACCEPTED'] }, NOT: { quotationNumber: { startsWith: DRAFT_QUOTATION_NUMBER_PREFIX } } }, orderBy: { versionNo: 'desc' }, select: { quotationNumber: true, versionNo: true } });
        if (q) {
          await prisma.crmOpportunity.update({ where: { id: o.id }, data: { stage: 'NEGOTIATION', quotationNumber: q.quotationNumber } });
          changes.push(`${o.number} → Negotiation (${q.quotationNumber} rev ${q.versionNo})`);
        }
      }
    }
    if (changes.length) await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CrmOpportunity', entityId: 'sync', action: 'AUTOMATION', newValue: changes.slice(0, 200) });
    res.json({ changes });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- Finance figures (manual / Excel until D365) ---------------- */

type SnapshotRow = Awaited<ReturnType<Db['customerFinanceSnapshot']['findFirst']>>;

function financeView(s: NonNullable<SnapshotRow>) {
  const v = {
    id: s.id,
    customerId: s.customerId,
    asOfDate: s.asOfDate,
    currency: s.currency,
    creditLimit: toNum(s.creditLimit),
    creditUsed: toNum(s.creditUsed),
    openInvoices: toNum(s.openInvoices),
    overdueAmount: toNum(s.overdueAmount),
    paymentTerms: s.paymentTerms,
    source: s.source,
    note: s.note,
    createdAt: s.createdAt,
    createdBy: s.createdBy,
  };
  return { ...v, credit: creditStatus(v) };
}

crmModuleRouter.get('/finance', async (req, res) => {
  try {
    await requireFinanceReader(req);
    const prisma = requirePrisma();
    const q = qs(req.query.q);
    const customers = await prisma.customer.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] } : {},
      orderBy: { name: 'asc' },
      take: 300,
      select: { id: true, code: true, name: true, status: true, crmFinanceSnapshots: { orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }], take: 1 } },
    });
    res.json({
      customers: customers.map((c) => ({ id: c.id, code: c.code, name: c.name, status: c.status, latest: c.crmFinanceSnapshots[0] ? financeView(c.crmFinanceSnapshots[0]) : null })),
      source: 'Manual entry or Excel upload until D365 F&O is connected.',
    });
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.get('/finance/:customerId', async (req, res) => {
  try {
    await requireFinanceReader(req);
    const prisma = requirePrisma();
    const rows = await prisma.customerFinanceSnapshot.findMany({ where: { customerId: req.params.customerId }, orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }], take: 50 });
    res.json({ history: rows.map(financeView) });
  } catch (err) {
    send(res, err);
  }
});

async function saveFinanceRows(prisma: Db, actor: RequestActor, inputs: Array<Record<string, unknown>>, source: 'MANUAL' | 'EXCEL', dryRun: boolean) {
  const codes = await prisma.customer.findMany({ select: { id: true, code: true, name: true } });
  const byCode = new Map(codes.map((c) => [c.code.toLowerCase(), c]));
  const results: Array<{ line: number; customerCode: string; customerName?: string; ok: boolean; errors: string[] }> = [];
  const toSave: Array<{ customerId: string; row: NonNullable<ReturnType<typeof validateFinanceRow>['row']> }> = [];
  inputs.forEach((input, i) => {
    const v = validateFinanceRow(input);
    const code = v.row?.customerCode || String(input['Customer code'] ?? input.customerCode ?? '');
    const errors = [...v.errors];
    const cust = v.row ? byCode.get(v.row.customerCode.toLowerCase()) : undefined;
    if (v.row && !cust) errors.push(`No customer with code ${v.row.customerCode}.`);
    results.push({ line: i + 2, customerCode: code, customerName: cust?.name, ok: errors.length === 0, errors });
    if (!errors.length && cust && v.row) toSave.push({ customerId: cust.id, row: v.row });
  });
  if (!dryRun && toSave.length) {
    await prisma.$transaction(
      toSave.map(({ customerId, row }) =>
        prisma.customerFinanceSnapshot.create({
          data: {
            customerId,
            asOfDate: row.asOfDate,
            currency: row.currency,
            creditLimit: row.creditLimit,
            creditUsed: row.creditUsed,
            openInvoices: row.openInvoices,
            overdueAmount: row.overdueAmount,
            paymentTerms: row.paymentTerms,
            note: row.note,
            source,
            createdBy: actorName(actor),
          },
        })
      )
    );
    await appendServerAudit({ actorId: actor.id, actorName: actorName(actor), entity: 'CustomerFinanceSnapshot', entityId: source, action: 'IMPORT', newValue: { rows: toSave.length } });
  }
  return { results, saved: dryRun ? 0 : toSave.length, valid: toSave.length, invalid: results.filter((r) => !r.ok).length };
}

crmModuleRouter.post('/finance', async (req, res) => {
  try {
    const actor = await requireFinanceWriter(req);
    const prisma = requirePrisma();
    const out = await saveFinanceRows(prisma, actor, [req.body || {}], 'MANUAL', false);
    if (!out.saved) return res.status(400).json({ error: out.results[0]?.errors.join(' ') || 'Not saved.', code: 'VALIDATION_FAILED', ...out });
    res.status(201).json(out);
  } catch (err) {
    send(res, err);
  }
});

crmModuleRouter.post('/finance/import', async (req, res) => {
  try {
    const actor = await requireFinanceWriter(req);
    const prisma = requirePrisma();
    const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Array<Record<string, unknown>>) : [];
    if (!rows.length) throw issue('VALIDATION_FAILED', 'The file has no data rows.');
    if (rows.length > 5000) throw issue('VALIDATION_FAILED', 'Upload at most 5,000 rows at a time.');
    res.json(await saveFinanceRows(prisma, actor, rows, 'EXCEL', req.body?.dryRun !== false));
  } catch (err) {
    send(res, err);
  }
});

