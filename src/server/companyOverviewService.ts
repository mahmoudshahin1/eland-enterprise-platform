/**
 * The read-only company overview at /internal (item 30), one section per department, counts only (no prices, no
 * names of customers). R13-1: the whole-company view (every department's numbers) is for management only
 * (`getCompanyOverview`); every other internal user reads only its own department's own section
 * (`getMyDepartmentOverview`) — same counts, computed the same way, but every other department's numbers never
 * leave the server for that reader.
 */
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import { VIP_TO_STATES } from '../domain/technicalOfficeAssign';
import type { SalesWhereNow } from '../domain/salesDashboard';
import { FINISH_ACTIONS, cairoYmd } from '../domain/technicalOfficeMetrics';
import { LIVE_INQUIRY, cairoStartOfToday, salesListWhere, type SalesListFilter } from './quotationFlowService';
import { lateCountsByDepartment } from './quotationLate/lateReader';
import { canViewCompanyOverview } from '../domain/internalNavPolicy';
import { homePlanFor } from '../domain/homePage';

const CACHE_MS = 15_000;
let cache: { at: number; value: Awaited<ReturnType<typeof buildOverview>> } | null = null;

export function resetCompanyOverviewCache() {
  cache = null;
}

function actorRoles(actor: RequestActor): string[] {
  return [...(actor.roles || []), actor.role || ''].filter(Boolean);
}

function assertSignedInInternal(actor: RequestActor, message: string) {
  if (!actor.id && !actor.email) throw issue('UNAUTHORIZED', 'Sign in is required to view the overview.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', message);
}

/** The whole-company view: the system administrator, the Auditor and the Report viewer only (R13-1). */
export function assertCanViewCompanyOverview(actor: RequestActor) {
  assertSignedInInternal(actor, 'Customer users cannot view the internal overview.');
  if (!canViewCompanyOverview(actorRoles(actor))) {
    throw issue('UNAUTHORIZED', 'Your role is not authorized to view the whole-company overview.');
  }
}

/** Any signed-in internal user, reading only its own department's section; customers never. */
export function assertCanViewOwnDepartmentOverview(actor: RequestActor) {
  assertSignedInInternal(actor, 'Customer users cannot view department counts.');
}

function count(groups: Array<{ stage: string; toStatus: string; _count: { _all: number } }>, match: (g: { stage: string; toStatus: string }) => boolean) {
  return groups.filter(match).reduce((n, g) => n + g._count._all, 0);
}

async function buildOverview(now: Date) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'PostgreSQL is not configured or not reachable.');
  const since = cairoStartOfToday(now);
  // Sales numbers count with the Sales list's own condition (whole team), so the list a card opens shows them.
  const salesCount = (f: SalesListFilter) => prisma.commercialInquiry.count({ where: salesListWhere(f, null) });
  const groups: SalesWhereNow[] = ['DRAFT', 'RETURNED', 'PRICED', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING'];
  const [paths, salesGroups, sentToday, finishedToday, todaySteps, lateByDepartment, vip, releases, bomConflicts, unpriced, customers] = await Promise.all([
    prisma.quotationFlow.groupBy({ by: ['stage', 'toStatus'], where: { inquiry: LIVE_INQUIRY }, _count: { _all: true } }),
    Promise.all(groups.map((g) => salesCount({ whereNow: g }))),
    salesCount({ sentFrom: cairoYmd(now) }),
    // Versions the office finished today (released, returned or rejected): the Assign screen's "Done today".
    prisma.quotationFlowEvent
      .findMany({ where: { createdAt: { gte: since }, action: { in: [...FINISH_ACTIONS] } }, distinct: ['inquiryId'], select: { inquiryId: true } })
      .then((rows) => rows.length),
    prisma.quotationFlowEvent.groupBy({ by: ['action'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    // R13 step 6L: late now in each department, from the same rule (lateState) every list and notice uses.
    lateCountsByDepartment(now),
    // VIP requests with the office, one per inquiry (the Assign screen lists them that way).
    prisma.technicalOfficeRequest.findMany({ where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null }, select: { id: true, inquiryId: true, assignedToUserId: true } }),
    prisma.salesOrderRelease.groupBy({ by: ['stage'], _count: { _all: true } }),
    prisma.bomDuplicateObservation.count({ where: { investigationStatus: { not: 'RESOLVED' } } }),
    prisma.rawMaterial.count({ where: { priceStatus: 'PRICE_NOT_CONFIGURED' } }),
    prisma.customer.count({ where: { status: 'ACTIVE' } }),
  ]);
  const step = (action: string) => todaySteps.find((s) => s.action === action)?._count._all ?? 0;
  const where = (g: SalesWhereNow) => salesGroups[groups.indexOf(g)];
  const drafts = where('DRAFT');
  const release = (stage: string) => releases.find((r) => r.stage === stage)?._count._all ?? 0;
  // One number: the Technical Office late card is the same count as every list and notice (late in the Technical Office, now).
  const lateCount = lateByDepartment.TECHNICAL_OFFICE;
  const vipRow = (r: { id: string; inquiryId: string | null }) => r.inquiryId ?? `request:${r.id}`;
  const vipOpen = new Set(vip.map(vipRow)).size;
  // A VIP row waits for an engineer while one of its requests has none (the Assign screen's rule).
  const vipUnassigned = new Set(vip.filter((r) => !r.assignedToUserId).map(vipRow)).size;
  const returned = where('RETURNED');
  return {
    generatedAt: now.toISOString(),
    sections: [
      {
        key: 'sales',
        label: 'Sales',
        cards: [
          { key: 'drafts', label: 'Drafts not sent', value: drafts },
          { key: 'returned', label: 'Returned to Sales', value: returned },
          { key: 'priced', label: 'Priced, ready for the customer', value: where('PRICED') },
          { key: 'sentToday', label: 'Sent to the office today', value: sentToday },
        ],
      },
      {
        key: 'technicalOffice',
        label: 'Technical Office',
        cards: [
          { key: 'inBox', label: 'In the box', value: count(paths, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_BOX') },
          { key: 'inProgress', label: 'In progress', value: count(paths, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_PROGRESS') },
          { key: 'late', label: 'Late (over 3 working days)', value: lateCount, tone: lateCount > 0 ? 'critical' : undefined },
          { key: 'vip', label: 'VIP requests', value: vipOpen },
          { key: 'finishedToday', label: 'Finished today', value: finishedToday },
        ],
      },
      {
        key: 'procurement',
        label: 'Procurement',
        cards: [
          { key: 'atProcurement', label: 'Waiting for an answer', value: count(paths, (g) => g.stage === 'PROCUREMENT') },
          { key: 'late', label: 'Late (over 3 working days)', value: lateByDepartment.PROCUREMENT, tone: lateByDepartment.PROCUREMENT > 0 ? 'critical' : undefined },
          { key: 'answeredToday', label: 'Answered today', value: step('procurement_reply') },
        ],
      },
      {
        key: 'costing',
        label: 'Costing',
        cards: [
          { key: 'toPrice', label: 'To price', value: count(paths, (g) => g.stage === 'COSTING') },
          { key: 'questions', label: 'Questions from Sales', value: count(paths, (g) => g.stage === 'COSTING_QUESTION') },
          { key: 'late', label: 'Late (over 3 working days)', value: lateByDepartment.COSTING, tone: lateByDepartment.COSTING > 0 ? 'critical' : undefined },
          { key: 'pricedToday', label: 'Priced today', value: step('costing_complete') },
        ],
      },
      {
        key: 'orders',
        label: 'Orders',
        cards: [
          { key: 'poValidation', label: 'PO validation', value: release('PO_VALIDATION') },
          { key: 'financialRelease', label: 'Financial release', value: release('FINANCIAL_RELEASE') },
          { key: 'technicalRelease', label: 'Technical release', value: release('TECHNICAL_RELEASE') },
          { key: 'released', label: 'Released to production', value: release('RELEASED') },
        ],
      },
      {
        key: 'masterData',
        label: 'Master data',
        cards: [
          { key: 'customers', label: 'Active customers', value: customers },
          { key: 'bomConflicts', label: 'BOM conflicts open', value: bomConflicts },
          { key: 'unpriced', label: 'Materials without a price', value: unpriced },
        ],
      },
    ],
    /**
     * Needs attention across the company (item 36): each item names the overview card whose list it
     * opens (`section`, `card`), so the reader's access decides the link the same way.
     */
    attention: [
      { key: 'officeLate', label: 'Late at the Technical Office', detail: 'Over 3 working days', count: lateCount, tone: 'critical' as const, section: 'technicalOffice', card: 'late' },
      { key: 'vipUnassigned', label: 'VIP requests without an engineer', detail: 'Assign an engineer', count: vipUnassigned, tone: 'warning' as const, section: 'technicalOffice', card: 'vipUnassigned' },
      { key: 'waitingOnSales', label: 'Waiting on Sales', detail: 'Returned for changes', count: returned, tone: 'info' as const, section: 'sales', card: 'returned' },
    ].filter((a) => a.count > 0),
    /**
     * Where the quotations on the path are now: one bar per department, counted like the Sales list's
     * "where now" groups (`groups`), so a bar opens the list of exactly those quotations.
     */
    flow: [
      { key: 'sales', label: 'Sales', value: drafts + returned, groups: ['DRAFT', 'RETURNED'] as SalesWhereNow[] },
      { key: 'technicalOffice', label: 'Technical Office', value: where('TECHNICAL_OFFICE'), groups: ['TECHNICAL_OFFICE'] as SalesWhereNow[] },
      { key: 'procurement', label: 'Procurement', value: where('PROCUREMENT'), groups: ['PROCUREMENT'] as SalesWhereNow[] },
      { key: 'costing', label: 'Costing', value: where('COSTING'), groups: ['COSTING'] as SalesWhereNow[] },
    ],
  };
}

async function cachedOverview(now: Date) {
  if (cache && now.getTime() - cache.at < CACHE_MS) return cache.value;
  const value = await buildOverview(now);
  cache = { at: now.getTime(), value };
  return value;
}

export async function getCompanyOverview(actor: RequestActor, now = new Date()) {
  assertCanViewCompanyOverview(actor);
  return cachedOverview(now);
}

/**
 * R13-1: one caller, its own department's section only — the same numbers `getCompanyOverview` computes, but every
 * other department's section and every attention item that is not its own are stripped on the server before the
 * response leaves, not only hidden by the client. A role with no overview section (e.g. a Sales Rep, who reads the
 * Sales dashboard instead, or Planning, whose home is its box) gets `section: null` and no attention items.
 */
export async function getMyDepartmentOverview(actor: RequestActor, now = new Date()) {
  assertCanViewOwnDepartmentOverview(actor);
  const sectionKey = homePlanFor(actorRoles(actor)).overviewSection;
  const full = await cachedOverview(now);
  return {
    generatedAt: full.generatedAt,
    section: sectionKey ? (full.sections.find((s) => s.key === sectionKey) ?? null) : null,
    attention: sectionKey ? full.attention.filter((a) => a.section === sectionKey) : [],
  };
}
