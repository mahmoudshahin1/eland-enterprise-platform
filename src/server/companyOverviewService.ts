/**
 * The read-only company overview at /internal (item 30): one section per department, counts only (no
 * prices, no names of customers), readable by every signed-in internal user. Each department's own
 * dashboard stays with that department; a card here opens that department's list for those who may.
 */
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import { VIP_TO_STATES } from '../domain/technicalOfficeAssign';
import { LIVE_INQUIRY, SALES_NEVER_SENT, cairoStartOfToday, openRoundCounters } from './quotationFlowService';

const CACHE_MS = 15_000;
let cache: { at: number; value: Awaited<ReturnType<typeof buildOverview>> } | null = null;

export function resetCompanyOverviewCache() {
  cache = null;
}

/** Any signed-in internal user; customers never. */
export function assertCanViewCompanyOverview(actor: RequestActor) {
  if (!actor.id && !actor.email) throw issue('UNAUTHORIZED', 'Sign in is required to view the overview.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'Customer users cannot view the internal overview.');
}

function count(groups: Array<{ stage: string; toStatus: string; _count: { _all: number } }>, match: (g: { stage: string; toStatus: string }) => boolean) {
  return groups.filter(match).reduce((n, g) => n + g._count._all, 0);
}

async function buildOverview(now: Date) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'PostgreSQL is not configured or not reachable.');
  const since = cairoStartOfToday(now);
  const [paths, drafts, todaySteps, late, vip, releases, bomConflicts, unpriced, customers] = await Promise.all([
    prisma.quotationFlow.groupBy({ by: ['stage', 'toStatus'], where: { inquiry: LIVE_INQUIRY }, _count: { _all: true } }),
    prisma.commercialInquiry.count({ where: { AND: [{ isCurrent: true }, SALES_NEVER_SENT] } }),
    prisma.quotationFlowEvent.groupBy({ by: ['action'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    openRoundCounters(now),
    prisma.technicalOfficeRequest.groupBy({ by: ['customCableState'], where: { customCableState: { in: [...VIP_TO_STATES] }, cancelledAt: null }, _count: { _all: true } }),
    prisma.salesOrderRelease.groupBy({ by: ['stage'], _count: { _all: true } }),
    prisma.bomDuplicateObservation.count({ where: { investigationStatus: { not: 'RESOLVED' } } }),
    prisma.rawMaterial.count({ where: { priceStatus: 'PRICE_NOT_CONFIGURED' } }),
    prisma.customer.count({ where: { status: 'ACTIVE' } }),
  ]);
  const step = (action: string) => todaySteps.find((s) => s.action === action)?._count._all ?? 0;
  const release = (stage: string) => releases.find((r) => r.stage === stage)?._count._all ?? 0;
  const lateCount = late.rows.filter((r) => late.counters.get(r.id)?.late).length;
  const vipOpen = vip.reduce((n, g) => n + g._count._all, 0);
  const atTo = count(paths, (g) => g.stage === 'TECHNICAL_OFFICE');
  return {
    generatedAt: now.toISOString(),
    sections: [
      {
        key: 'sales',
        label: 'Sales',
        cards: [
          { key: 'drafts', label: 'Drafts not sent', value: drafts },
          { key: 'returned', label: 'Returned to Sales', value: count(paths, (g) => g.stage === 'SALES' && g.toStatus === 'RETURNED_TO_SALES') },
          { key: 'priced', label: 'Priced, ready for the customer', value: count(paths, (g) => g.stage === 'SALES' && g.toStatus === 'RELEASED') },
          { key: 'sentToday', label: 'Sent to the office today', value: step('send_to_technical_office') },
        ],
      },
      {
        key: 'technicalOffice',
        label: 'Technical Office',
        cards: [
          { key: 'inBox', label: 'In the box', value: count(paths, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_BOX') },
          { key: 'inProgress', label: 'In progress', value: count(paths, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_PROGRESS') },
          { key: 'late', label: 'Late (over 3 working days)', value: lateCount, tone: lateCount > 0 ? 'critical' : undefined },
          { key: 'vip', label: 'VIP cable requests', value: vipOpen },
          { key: 'releasedToday', label: 'Released today', value: step('release') },
        ],
      },
      {
        key: 'procurement',
        label: 'Procurement',
        cards: [
          { key: 'atProcurement', label: 'Waiting for an answer', value: count(paths, (g) => g.stage === 'PROCUREMENT') },
          { key: 'answeredToday', label: 'Answered today', value: step('procurement_reply') },
        ],
      },
      {
        key: 'costing',
        label: 'Costing',
        cards: [
          { key: 'toPrice', label: 'To price', value: count(paths, (g) => g.stage === 'COSTING') },
          { key: 'questions', label: 'Questions from Sales', value: count(paths, (g) => g.stage === 'COSTING_QUESTION') },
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
    /** Where the quotations on the path are now: one bar per department. */
    flow: [
      { key: 'sales', label: 'Sales', value: drafts + count(paths, (g) => g.stage === 'SALES' && g.toStatus === 'RETURNED_TO_SALES') },
      { key: 'technicalOffice', label: 'Technical Office', value: atTo },
      { key: 'procurement', label: 'Procurement', value: count(paths, (g) => g.stage === 'PROCUREMENT') },
      { key: 'costing', label: 'Costing', value: count(paths, (g) => g.stage === 'COSTING' || g.stage === 'COSTING_QUESTION') },
    ],
  };
}

export async function getCompanyOverview(actor: RequestActor, now = new Date()) {
  assertCanViewCompanyOverview(actor);
  if (cache && now.getTime() - cache.at < CACHE_MS) return cache.value;
  const value = await buildOverview(now);
  cache = { at: now.getTime(), value };
  return value;
}
