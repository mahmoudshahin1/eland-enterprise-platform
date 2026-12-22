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
import { createUserNotification } from '../userNotificationService';
import { enqueueEmail } from '../emailOutboxService';
import { resolveNotificationEmailRecipients } from '../email/notificationRecipients';
import { absolute } from '../../domain/workflowNotificationPlan';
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
  /** Stays told one by one in this scan. */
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

/** Every stay that is late now, with who is told. */
export async function lateStaysNow(opts: Pick<LateScanOptions, 'now' | 'inquiryIds'> = {}): Promise<{ checked: number; stays: LateStay[] }> {
  const now = opts.now ?? new Date();
  const { rows, states } = await readLateCandidates({ now, inquiryIds: opts.inquiryIds });
  const late = rows.filter((r) => states.get(r.inquiryId)?.late);
  const names = await holderNames([...new Set(late.map((r) => r.holderUserId).filter((v): v is string => Boolean(v)))]);
  const salesRows = late.filter((r) => states.get(r.inquiryId)?.department === 'SALES');
  const [owners, managers] = await Promise.all([salesOwnersFor(salesRows), regionManagersFor(salesRows.map((r) => r.inquiry.marketRegion))]);
  const stays: LateStay[] = late.map((r) => {
    const state = states.get(r.inquiryId) as LateState & { department: CounterDepartment; stayKey: string };
    const inquiryKey = r.inquiryGroupKey ?? r.inquiryId;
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
    return { inquiryId: r.inquiryId, inquiryKey, noticeKey: `${inquiryKey}|${state.stayKey}`, department: state.department, facts, plan: planLateNotice(facts) };
  });
  return { checked: rows.length, stays };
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

interface Heard {
  id: string;
  email: string | null;
}

async function resolveRecipients(plan: LateNoticePlan): Promise<Heard[]> {
  return recipientsFor(plan.users.filter(Boolean), plan.roles, '');
}

const EMAIL_PARALLEL = 4;

/** Bell and email for the people given; WhatsApp is not used for this notice (LR7). */
async function deliver(people: Heard[], notice: { title: string; message: string; link: string; entityId: string | null }, off: Set<NotificationChannel>): Promise<void> {
  const prisma = prismaOrThrow();
  if (!off.has('BELL') && people.length) {
    if (people.length === 1) {
      await createUserNotification({
        userAccountId: people[0].id,
        title: notice.title,
        message: notice.message,
        eventCode: QUOTATION_LATE_EVENT,
        entityType: 'CommercialInquiry',
        entityId: notice.entityId ?? undefined,
        link: notice.link,
      });
    } else {
      await prisma.userNotification.createMany({
        data: people.map((p) => ({ userAccountId: p.id, title: notice.title, message: notice.message, eventCode: QUOTATION_LATE_EVENT, entityType: 'CommercialInquiry', entityId: notice.entityId, link: notice.link })),
      });
    }
  }
  if (!off.has('EMAIL')) {
    const addresses = resolveNotificationEmailRecipients(process.env, people.map((p) => p.email).filter((e): e is string => Boolean(e)));
    for (let i = 0; i < addresses.length; i += EMAIL_PARALLEL) {
      await Promise.all(
        addresses.slice(i, i + EMAIL_PARALLEL).map((toAddress) =>
          enqueueEmail({
            toAddress,
            subject: notice.title,
            bodyText: `${notice.message}\n\nOpen in Energya Quotation: ${absolute(notice.link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null)}`,
            eventCode: QUOTATION_LATE_EVENT,
            entityType: 'CommercialInquiry',
            entityId: notice.entityId ?? undefined,
          }).catch((err) => console.warn('[late-notice] email enqueue failed', err))
        )
      );
    }
  }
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

export async function runLateScan(opts: LateScanOptions = {}): Promise<LateScanResult> {
  const prisma = prismaOrThrow();
  const baselineKey = opts.baselineKey ?? LATE_BASELINE_KEY;
  const { checked, stays } = await lateStaysNow(opts);
  const off = await disabledChannelsFor(QUOTATION_LATE_EVENT).catch(() => new Set<NotificationChannel>());
  const baselineExists = (await prisma.quotationLateNotice.findUnique({ where: { stayKey: baselineKey }, select: { id: true } })) !== null;
  if (!baselineExists && (await claimBaseline(stays, baselineKey))) {
    const summaries = await summarize(stays, off);
    return { checked, late: stays.length, noticed: 0, baselineRun: true, summaries };
  }
  let noticed = 0;
  for (const stay of stays) {
    if (!(await claimStay(stay))) continue;
    try {
      await noticeStay(stay, off);
    } catch (error) {
      // The stay stays marked as told: a second notice later would be worse than a missed one, and the page still shows Late.
      console.warn('[late-notice] sending failed for one quotation', error instanceof Error ? error.message : error);
    }
    noticed += 1;
  }
  return { checked, late: stays.length, noticed, baselineRun: false, summaries: 0 };
}
