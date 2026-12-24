/**
 * R13 step 6L (LR7 to LR10): the late scan. Finds the quotations that are late now (lateState, the one rule), and tells
 * the right people once per stay.
 *
 * Once per stay: the notice row (unique on the stay) is inserted first and people are told only by the scan whose
 * insert succeeded, so two scans, two workers or a restart never tell a stay twice. A return to a department is a new
 * stay, so it can be told again.
 *
 * First run after deploy (LR10): quotations that are already late get their notice rows written in one transaction
 * together with a BASELINE row, and each person gets ONE summary ("5 quotations are late at Technical Office") instead
 * of a notice per quotation. Every scan after that tells one notice per new stay.
 *
 * Read-only on quotations: the scan writes only QuotationLateNotice, the bell and the mail outbox.
 */

import type { Prisma, QuotationMarketRegion } from '@prisma/client';
import { getPrisma } from '../db';
import { deliverQuotationNotice, type NoticePerson } from '../quotationNoticeDelivery';
import { isMarketRegion, type CounterDepartment, type LateState } from '../../domain/quotationFlow';
import {
  QUOTATION_LATE_EVENT,
  lateNoticeLink,
  planLateNotice,
  summarizeLateItems,
  type LateNoticeFacts,
  type LateNoticePlan,
  type LateSummaryItem,
} from '../../domain/quotationLateNotice';
import { disabledChannelsFor, type NotificationChannel } from '../notificationEventChannels';
import { recipientsFor } from '../quotationFlowNotifications';
import { loadSalesOwnersOfFamilies } from '../quotationSalesOwnerRepository';
import { salesManagersInRegion } from '../salesPricingApproval';
import { readLateCandidates, type LateCandidate } from './lateReader';

export const LATE_BASELINE_KEY = 'BASELINE';

export interface LateScanOptions {
  now?: Date;
  /** Look only at these versions (used by tests so a scan never touches other data). */
  inquiryIds?: string[];
  /** The marker row of the first run; one per deployment. */
  baselineKey?: string;
}

export interface LateScanResult {
  checked: number;
  late: number;
  /** Stays told one by one in this scan (a send that failed is not counted: that stay stays marked and is not told again). */
  noticed: number;
  /** True when this scan was the first run and told summaries instead. */
  baselineRun: boolean;
  /** People who got a summary. */
  summaries: number;
}

interface LateStay {
  inquiryId: string;
  inquiryKey: string;
  noticeKey: string;
  department: CounterDepartment;
  facts: LateNoticeFacts;
  plan: LateNoticePlan;
}

const prismaOrThrow = () => {
  const prisma = getPrisma();
  if (!prisma) throw new Error('The database is not available.');
  return prisma;
};

async function holderNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await prismaOrThrow().userAccount.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

/** Sales owners of the late Sales stays (the same rules as the Sales list), one read per quotation family. */
async function salesOwnersFor(rows: LateCandidate[]): Promise<Map<string, string[]>> {
  const prisma = prismaOrThrow();
  const out = new Map<string, string[]>();
  if (!rows.length) return out;
  const families = await Promise.all(
    rows.map((r) =>
      prisma.commercialInquiry.findMany({
        where: { OR: [...(r.inquiryGroupKey ? [{ inquiryGroupKey: r.inquiryGroupKey, customerId: r.inquiry.customerId }] : []), { id: r.inquiryId }] },
        select: { id: true, versionNo: true, salesAssigneeUserId: true, createdBy: true, commercialMetadata: true },
      })
    )
  );
  const owners = await loadSalesOwnersOfFamilies(prisma, families);
  rows.forEach((r, i) => out.set(r.inquiryId, owners[i].ownerUserIds));
  return out;
}

async function regionManagersFor(regions: Array<QuotationMarketRegion | null>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const region of new Set(regions)) {
    if (!region || !isMarketRegion(region)) continue;
    out.set(region, (await salesManagersInRegion(region)).map((m) => m.id));
  }
  return out;
}

/** Who a late stay needs to look up: injected so a test can prove a stay that was told already costs no lookup. */
export interface LateScanDeps {
  holderNames: typeof holderNames;
  salesOwnersFor: typeof salesOwnersFor;
  regionManagersFor: typeof regionManagersFor;
}

export const DEFAULT_LATE_SCAN_DEPS: LateScanDeps = { holderNames, salesOwnersFor, regionManagersFor };
const DEFAULT_DEPS = DEFAULT_LATE_SCAN_DEPS;

interface StayRef {
  row: LateCandidate;
  state: LateState & { department: CounterDepartment; stayKey: string };
  inquiryKey: string;
  noticeKey: string;
}

/** The stays that are late now: only the rule, no lookups of people (cheap). */
async function lateStayRefs(opts: Pick<LateScanOptions, 'now' | 'inquiryIds'>): Promise<{ checked: number; refs: StayRef[] }> {
  const now = opts.now ?? new Date();
  const { rows, states } = await readLateCandidates({ now, inquiryIds: opts.inquiryIds });
  const refs: StayRef[] = [];
  for (const row of rows) {
    const state = states.get(row.inquiryId);
    if (!state?.late) continue;
    const inquiryKey = row.inquiryGroupKey ?? row.inquiryId;
    refs.push({ row, state: state as StayRef['state'], inquiryKey, noticeKey: `${inquiryKey}|${(state as StayRef['state']).stayKey}` });
  }
  return { checked: rows.length, refs };
}

/** Who is told for each of these stays (the lookups of owners, managers and the holder's name run only for them). */
async function resolveStays(refs: StayRef[], deps: LateScanDeps): Promise<LateStay[]> {
  if (!refs.length) return [];
  const late = refs.map((r) => r.row);
  const names = await deps.holderNames([...new Set(late.map((r) => r.holderUserId).filter((v): v is string => Boolean(v)))]);
  const salesRows = refs.filter((r) => r.state.department === 'SALES').map((r) => r.row);
  const [owners, managers] = await Promise.all([deps.salesOwnersFor(salesRows), deps.regionManagersFor(salesRows.map((r) => r.inquiry.marketRegion))]);
  return refs.map(({ row: r, state, inquiryKey, noticeKey }) => {
    const facts: LateNoticeFacts = {
      inquiryNumber: r.inquiry.inquiryNumber,
      versionNo: r.inquiry.versionNo,
      department: state.department,
      // The flow keeps a person only for the Technical Office (the engineer). At Procurement and Costing the holder field is
      // still the engineer who sent it there, not someone of that department, so those notices go to the department's
      // manager and users, and the engineer is not told they are late.
      holderUserId: state.department === 'TECHNICAL_OFFICE' ? r.holderUserId : null,
      holderName: state.department === 'TECHNICAL_OFFICE' && r.holderUserId ? names.get(r.holderUserId) ?? null : null,
      salesOwnerUserIds: owners.get(r.inquiryId) ?? [],
      regionSalesManagerIds: r.inquiry.marketRegion ? managers.get(r.inquiry.marketRegion) ?? [] : [],
    };
    return { inquiryId: r.inquiryId, inquiryKey, noticeKey, department: state.department, facts, plan: planLateNotice(facts) };
  });
}

/** Every stay that is late now, with who is told. */
export async function lateStaysNow(opts: Pick<LateScanOptions, 'now' | 'inquiryIds'> = {}, deps: LateScanDeps = DEFAULT_DEPS): Promise<{ checked: number; stays: LateStay[] }> {
  const { checked, refs } = await lateStayRefs(opts);
  return { checked, stays: await resolveStays(refs, deps) };
}

/** Which of these stays were already told (one read). */
async function toldStayKeys(keys: string[]): Promise<Set<string>> {
  const told = new Set<string>();
  for (let i = 0; i < keys.length; i += 500) {
    const found = await prismaOrThrow().quotationLateNotice.findMany({ where: { stayKey: { in: keys.slice(i, i + 500) } }, select: { stayKey: true } });
    for (const f of found) told.add(f.stayKey);
  }
  return told;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

/** Insert first: true only for the scan that wrote the row, which is the one that tells people. */
async function claimStay(stay: LateStay): Promise<boolean> {
  try {
    await prismaOrThrow().quotationLateNotice.create({ data: { stayKey: stay.noticeKey, inquiryKey: stay.inquiryKey, department: stay.department } });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/** The first run: the BASELINE row and the notice rows of the stays already late, in one transaction. */
async function claimBaseline(stays: LateStay[], baselineKey: string): Promise<boolean> {
  const prisma = prismaOrThrow();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.quotationLateNotice.create({ data: { stayKey: baselineKey, inquiryKey: baselineKey, department: 'ALL', kind: 'BASELINE' } });
      if (stays.length) {
        await tx.quotationLateNotice.createMany({
          data: stays.map((s) => ({ stayKey: s.noticeKey, inquiryKey: s.inquiryKey, department: s.department })),
          skipDuplicates: true,
        });
      }
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

type Heard = NoticePerson;

async function resolveRecipients(plan: LateNoticePlan): Promise<Heard[]> {
  return recipientsFor(plan.users.filter(Boolean), plan.roles, '');
}

/** Bell and email for the people given (WhatsApp is not used for this notice, LR7), through the one delivery the flow notices use. */
async function deliver(people: Heard[], notice: { title: string; message: string; link: string; entityId: string | null }, off: Set<NotificationChannel>): Promise<void> {
  await deliverQuotationNotice(people, { ...notice, eventCode: QUOTATION_LATE_EVENT }, off, { email: true, emailFailure: '[late-notice] email enqueue failed' });
}

async function noticeStay(stay: LateStay, off: Set<NotificationChannel>): Promise<void> {
  const people = await resolveRecipients(stay.plan);
  await deliver(people, { title: stay.plan.title, message: stay.plan.message, link: lateNoticeLink(stay.plan.page, stay.inquiryId), entityId: stay.inquiryId }, off);
}

/** One summary notice per person, over every stay that person would have been told about. Returns how many people. */
async function summarize(stays: LateStay[], off: Set<NotificationChannel>): Promise<number> {
  const perPerson = new Map<string, { person: Heard; items: LateSummaryItem[] }>();
  for (const stay of stays) {
    const item: LateSummaryItem = { inquiryNumber: stay.facts.inquiryNumber, versionNo: stay.facts.versionNo, department: stay.department, page: stay.plan.page };
    for (const person of await resolveRecipients(stay.plan)) {
      const entry = perPerson.get(person.id) ?? { person, items: [] };
      entry.items.push(item);
      perPerson.set(person.id, entry);
    }
  }
  let told = 0;
  for (const { person, items } of perPerson.values()) {
    const summary = summarizeLateItems(items);
    if (!summary) continue;
    await deliver([person], { title: summary.title, message: summary.message, link: lateNoticeLink(summary.page, null), entityId: null }, off);
    told += 1;
  }
  return told;
}

export async function runLateScan(opts: LateScanOptions = {}, deps: LateScanDeps = DEFAULT_DEPS): Promise<LateScanResult> {
  const prisma = prismaOrThrow();
  const baselineKey = opts.baselineKey ?? LATE_BASELINE_KEY;
  const { checked, refs } = await lateStayRefs(opts);
  const off = await disabledChannelsFor(QUOTATION_LATE_EVENT).catch(() => new Set<NotificationChannel>());
  const baselineExists = (await prisma.quotationLateNotice.findUnique({ where: { stayKey: baselineKey }, select: { id: true } })) !== null;
  if (!baselineExists) {
    // The first run (LR10): every late stay is written with the BASELINE row, and each person gets one summary.
    const stays = await resolveStays(refs, deps);
    if (await claimBaseline(stays, baselineKey)) {
      const summaries = await summarize(stays, off);
      return { checked, late: refs.length, noticed: 0, baselineRun: true, summaries };
    }
  }
  // Every later scan: only the stays nobody was told about yet are looked up (owners, managers, names) and claimed.
  const told = await toldStayKeys(refs.map((r) => r.noticeKey));
  const stays = await resolveStays(refs.filter((r) => !told.has(r.noticeKey)), deps);
  let noticed = 0;
  for (const stay of stays) {
    if (!(await claimStay(stay))) continue;
    try {
      await noticeStay(stay, off);
      noticed += 1;
    } catch (error) {
      // The stay stays marked as told: a second notice later would be worse than a missed one, and the page still shows Late.
      console.warn('[late-notice] sending failed for one quotation', error instanceof Error ? error.message : error);
    }
  }
  return { checked, late: refs.length, noticed, baselineRun: false, summaries: 0 };
}
