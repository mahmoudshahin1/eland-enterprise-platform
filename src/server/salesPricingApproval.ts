/**
 * Who may approve the pricing of a Sales quotation (rules in src/domain/salesPricingApproval.ts): the facts are
 * loaded here (the quotation's Sales owners, who priced it, its region), and the Sales managers of the quotation's
 * region hear when a priced offer waits for their approval. B4: only the Sales managers of the quotation's region
 * (salesManagersInRegion) approve it; the bell builds on the same query and, when the region has none, tells every
 * Sales manager (who are then refused). Eland (VIP) inquiries are not covered and keep their approval.
 */

import type { QuotationMarketRegion } from '@prisma/client';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  SALES_PRICED_BY_KEY,
  decideSalesPricingApproval,
  quotationIsPriced,
  readSalesPricedBy,
  salesIssueWriteRefusal,
  salesPriceNeedsManager,
  salesPriceWriteRefusal,
  salesPricingApprovalApplies,
  salesPricingRegionApplies,
  salesPricingRegionRefusal,
  type SalesIssueRow,
  type SalesPriceLimitFacts,
  type SalesPriceRow,
  type SalesPricedBy,
  type SalesPricingRefusal,
} from '../domain/salesPricingApproval';
import { REGION_LABEL, isMarketRegion } from '../domain/quotationFlow';
import { notificationPaths } from '../domain/notificationTargets';
import { absolute } from '../domain/workflowNotificationPlan';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { createUserNotification } from './userNotificationService';
import { enqueueEmail } from './emailOutboxService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { loadQuotationSalesOwners } from './quotationSalesOwnerRepository';
import { assertSalesOfferOwnerInTx, prismaSalesOwnerIds, type SalesOfferOwnerTxCheck } from './salesOfferOwnerGuard';

export class SalesPricingApprovalError extends Error {
  readonly code = 'FORBIDDEN';
  readonly statusCode = 403;
}

export interface SalesPricingApprovalView {
  /** False for an Eland (VIP) inquiry: the rule does not apply and the screen keeps its button. */
  applies: boolean;
  canApprove: boolean;
  refusedReason: string | null;
  refusedCode?: SalesPricingRefusal | null;
  /** Sent only when no Sales manager is needed: a Sales quotation whose price is within the limits. */
  managerNeeded?: false;
}

const NOT_COVERED: SalesPricingApprovalView = { applies: false, canApprove: true, refusedReason: null, refusedCode: null };

/** Where the rule reads: the global client, or an approval's transaction so it reads what that transaction locked. */
type RuleReader = Prisma.TransactionClient;

async function loadInquiry(inquiryId: string, db: RuleReader | null) {
  if (!db) return null;
  return db.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true, marketRegion: true },
  });
}

/** The quotation fields the rule reads: who priced it, and whether it carries a price. */
export interface SalesPricingQuotationFacts extends SalesPriceLimitFacts {
  id?: string;
  quotationNumber?: string | null;
  versionNo?: number | null;
  sellingPrice?: unknown;
  commercialPricingStatus?: string | null;
  commercialOfferSnapshot?: unknown;
}

/** The one table the audit fallback reads; a test passes a fake. */
export type PricedByAuditReader = { auditEvent: Pick<PrismaClient['auditEvent'], 'findFirst'> };

/**
 * Who priced the draft: the salesPricedBy the Price step records, else (a draft priced before it was recorded) the
 * actor of the latest Price entry in the audit log for this quotation; null when neither knows. The latest Price
 * entry counts whoever made it: one without an actor gives null (priced again first), never an older pricer.
 */
export async function resolveSalesPricedByUserId(
  quotation: SalesPricingQuotationFacts | null,
  db: PricedByAuditReader | null = getPrisma()
): Promise<string | null> {
  const recorded = readSalesPricedBy(quotation?.commercialOfferSnapshot)?.userId;
  if (recorded) return recorded;
  if (!db || !quotation?.id) return null;
  // The V2 Price step audits the quotation as NUMBER-V{version}, or by its row id while the draft has no number.
  const entityIds = [quotation.id];
  if (quotation.quotationNumber && quotation.versionNo != null) entityIds.push(`${quotation.quotationNumber}-V${quotation.versionNo}`);
  const last = await db.auditEvent.findFirst({
    where: { entity: 'CommercialQuotation', action: 'PRICE', entityId: { in: entityIds } },
    orderBy: { at: 'desc' },
    select: { actorId: true },
  });
  return last?.actorId || null;
}

/**
 * Whether this actor may approve the pricing of the quotation on this inquiry version, with the reason if not.
 * `db`: an approval's transaction, so the re-check inside it reads through it; the global client otherwise.
 */
export async function salesPricingApprovalFor(
  inquiryId: string,
  quotation: SalesPricingQuotationFacts | null,
  actor: RequestActor,
  db?: RuleReader
): Promise<SalesPricingApprovalView> {
  const prisma: RuleReader | null = db ?? getPrisma();
  const inquiry = await loadInquiry(inquiryId, prisma);
  if (!inquiry || !prisma || !salesPricingApprovalApplies(inquiry)) return NOT_COVERED;
  const group = inquiry.inquiryGroupKey || inquiry.inquiryNumber;
  // Only this customer's rows: another customer's inquiry that shares an old key is not a version.
  const family = await prisma.commercialInquiry.findMany({
    where: { OR: [{ inquiryGroupKey: group, customerId: inquiry.customerId }, { id: inquiry.id }] },
    select: { id: true, versionNo: true, salesAssigneeUserId: true, createdBy: true, commercialMetadata: true },
  });
  const owners = await loadQuotationSalesOwners(prisma, family);
  const managerNeeded = salesPriceNeedsManager(quotation);
  const decision = decideSalesPricingApproval({
    actor,
    ownerUserIds: owners.ownerUserIds,
    pricedByUserId: await resolveSalesPricedByUserId(quotation, prisma),
    priced: quotationIsPriced(quotation),
    managerNeeded,
    returned: quotation?.commercialOfferStatus === 'RETURNED',
  });
  if (!managerNeeded) return { applies: true, managerNeeded: false, ...decision };
  if (!decision.canApprove) return { applies: true, ...decision };
  // B4: then the quotation's region (read through `db` too, so the re-check inside an approval sees the same rows).
  const region = await salesPricingRegionRefusalFor(actor, inquiry.marketRegion, prisma);
  return region ? { applies: true, canApprove: false, ...region } : { applies: true, ...decision };
}

/**
 * B4: why this Sales manager may not approve the pricing of a quotation of this region, or null (also null for
 * anyone the region rule does not limit: an administrator, or someone D2 already refuses as not a Sales manager).
 */
export async function salesPricingRegionRefusalFor(
  actor: RequestActor,
  region: QuotationMarketRegion | string | null | undefined,
  db: SalesManagerReader | null = getPrisma()
): Promise<ReturnType<typeof salesPricingRegionRefusal>> {
  if (!salesPricingRegionApplies(actor)) return null;
  const known = isMarketRegion(region) ? region : null;
  // Only the region's own Sales managers: no fallback to every Sales manager (that is the bell's, not the approval's).
  const regionApproverIds = known ? (await salesManagersInRegion(known, db)).map((u) => u.id) : [];
  return salesPricingRegionRefusal({ actor, region: known, regionApproverIds });
}

/**
 * Refuses (403) an approval the rule does not allow. A no-op for Eland (VIP) inquiries (the view says applies:
 * false, so the caller skips the re-check inside its transaction). `db` as in salesPricingApprovalFor.
 */
export async function assertCanApproveSalesPricing(
  inquiryId: string,
  quotation: SalesPricingQuotationFacts | null,
  actor: RequestActor,
  db?: RuleReader
): Promise<SalesPricingApprovalView> {
  const view = await salesPricingApprovalFor(inquiryId, quotation, actor, db);
  if (!view.canApprove) throw new SalesPricingApprovalError(view.refusedReason || 'You cannot approve this pricing.');
  return view;
}

/**
 * The commercialOfferSnapshot with who priced the draft, for a Sales quotation; null (leave it unchanged) for an
 * Eland (VIP) inquiry. An actor without an id clears the previous pricer, so the approval waits for a known pricer.
 * `withinLimits`: this price needs no Sales manager (left out: it does).
 */
export function withSalesPricedBy(
  inquiry: { id?: string | null; commercialMetadata?: unknown },
  snapshot: unknown,
  actor: RequestActor,
  at = new Date(),
  withinLimits = false
): Record<string, unknown> | null {
  if (!salesPricingApprovalApplies(inquiry)) return null;
  const base = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? { ...(snapshot as Record<string, unknown>) } : {};
  if (!actor.id) {
    delete base[SALES_PRICED_BY_KEY];
    return base;
  }
  const pricedBy: SalesPricedBy = { userId: actor.id, name: actor.name || actor.email || null, at: at.toISOString(), ...(withinLimits ? { withinLimits } : {}) };
  return { ...base, [SALES_PRICED_BY_KEY]: pricedBy };
}

/**
 * Locks the quotation row inside an approval's transaction and reads it again, so the pricing rule is checked on
 * the same row the approval writes (a Price between the check and the write waits, or is seen).
 */
export async function lockQuotationForApproval(tx: Prisma.TransactionClient, quotationId: string) {
  await tx.$queryRaw`SELECT id FROM "CommercialQuotation" WHERE id = ${quotationId} FOR UPDATE`;
  return tx.commercialQuotation.findUnique({
    where: { id: quotationId },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
  });
}

/**
 * The write phase of a Sales Price (V2 and legacy): locks the quotation row and refuses (409) when an approval, a
 * commercial approval or an Issue committed since the Price read `read`. B3: then re-checks the Sales owner through
 * the transaction (`owner`, 403 when a Change owner removed the actor meanwhile; null only where the step is not
 * owner-limited). Eland (VIP) Prices do not call it.
 */
export async function lockQuotationForSalesPrice(
  tx: Prisma.TransactionClient,
  read: SalesPriceRow & { id: string },
  owner: Omit<SalesOfferOwnerTxCheck, 'step'> | null
) {
  const locked = await lockQuotationForApproval(tx, read.id);
  const refusal = salesPriceWriteRefusal(read, locked);
  if (refusal || !locked) {
    const r = refusal ?? { code: 'NOT_FOUND', message: 'Quotation not found.' };
    throw Object.assign(new Error(r.message), { code: r.code });
  }
  if (owner) await assertSalesOfferOwnerInTx(tx, { ...owner, step: 'PRICE' });
  return locked;
}

/**
 * The write phase of an Issue of a Sales quotation: locks the quotation row and refuses (409) when a Price, an
 * approval or another Issue committed since the Issue read `read`. B3: then re-checks the Sales owner through the
 * transaction (`owner`, as lockQuotationForSalesPrice). Eland (VIP) issues do not call it.
 */
export async function lockQuotationForSalesIssue(
  tx: Prisma.TransactionClient,
  read: SalesIssueRow & { id: string },
  owner: Omit<SalesOfferOwnerTxCheck, 'step'> | null
) {
  const locked = await lockQuotationForApproval(tx, read.id);
  const refusal = salesIssueWriteRefusal(read, locked);
  if (refusal || !locked) {
    const r = refusal ?? { code: 'NOT_FOUND', message: 'Quotation not found.' };
    throw Object.assign(new Error(r.message), { code: r.code });
  }
  if (owner) await assertSalesOfferOwnerInTx(tx, { ...owner, step: 'ISSUE' });
  return locked;
}

/** The selling price compared as text (Prisma Decimal, number or null). */
export function sameSellingPrice(a: unknown, b: unknown): boolean {
  const text = (v: unknown) => (v == null ? '' : String(v));
  return text(a) === text(b);
}

/** The one table salesManagersInRegion / salesManagersForRegion read; an approval passes its transaction, a test a fake. */
export type SalesManagerReader = { userAccount: Pick<PrismaClient['userAccount'], 'findMany'> };

const ACTIVE_SALES_MANAGER = { isActive: true, isLocked: false, roles: { some: { role: { code: 'SALES_MANAGER' } } } };

/**
 * The active, unlocked Sales managers in an active Sales team of this region, and no others. B4: the only Sales
 * managers who approve the pricing of a quotation of this region (salesPricingRegionRefusalFor); none, and every
 * Sales manager is refused (REGION_NO_MANAGER), so an administrator approves.
 */
export async function salesManagersInRegion(
  region: QuotationMarketRegion,
  db: SalesManagerReader | null = getPrisma()
): Promise<Array<{ id: string; email: string | null }>> {
  if (!db) return [];
  return db.userAccount.findMany({
    where: {
      ...ACTIVE_SALES_MANAGER,
      orgTeamMemberships: { some: { isActive: true, team: { isActive: true, marketRegion: region, department: { code: 'SALES' } } } },
    },
    select: { id: true, email: true },
  });
}

/**
 * Sales managers who hear that a priced offer waits for approval (the bell; also Take ownership's notice): those of
 * the quotation's region (salesManagersInRegion); when that region has none, or the quotation has no region, every
 * active Sales manager. The approval does not use this fallback: it asks salesManagersInRegion only.
 */
export async function salesManagersForRegion(
  region: QuotationMarketRegion | null,
  db: SalesManagerReader | null = getPrisma()
): Promise<Array<{ id: string; email: string | null }>> {
  if (!db) return [];
  if (region) {
    const inRegion = await salesManagersInRegion(region, db);
    if (inRegion.length) return inRegion;
  }
  return db.userAccount.findMany({ where: ACTIVE_SALES_MANAGER, select: { id: true, email: true } });
}

/**
 * Tells the region's Sales managers (never the one who priced it) that a Sales quotation was priced and waits for
 * their approval: a bell and an email. A failure never undoes the pricing.
 */
export async function notifySalesPricingWaiting(input: {
  inquiryId: string;
  label: string;
  customerName: string;
  actor: RequestActor;
}): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    const inquiry = await prisma.commercialInquiry.findUnique({
      where: { id: input.inquiryId },
      select: { id: true, marketRegion: true, commercialMetadata: true },
    });
    if (!inquiry || !salesPricingApprovalApplies(inquiry)) return;
    const managers = (await salesManagersForRegion(inquiry.marketRegion)).filter((u) => u.id !== input.actor.id);
    const link = notificationPaths.salesQuotation(inquiry.id);
    const region = inquiry.marketRegion ? ` (${REGION_LABEL[inquiry.marketRegion]})` : '';
    const title = `Pricing waits for your approval: ${input.label}`;
    const message = `${input.actor.name || input.actor.email || 'Sales'} priced ${input.label} for ${input.customerName}${region}. A Sales manager approves this price before the offer is issued.`;
    await sendPricingNotice(managers, { title, message, link, eventCode: 'SALES_PRICING_APPROVAL_WAITING', inquiryId: inquiry.id });
  } catch (err) {
    console.warn('[sales-pricing] notification failed (pricing kept)', err);
  }
}

/** Tells the quotation's Sales owners (never the approver) that the pricing is approved, so they issue the offer. */
export async function notifySalesPricingApproved(input: { inquiryId: string; label: string; customerName: string; actor: RequestActor }): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    const ownerUserIds = await prismaSalesOwnerIds({ id: input.inquiryId });
    const owners = await prisma.userAccount.findMany({ where: { id: { in: ownerUserIds.filter((id) => id !== input.actor.id) }, isActive: true }, select: { id: true, email: true } });
    await sendPricingNotice(owners, {
      title: `Pricing approved: ${input.label}`,
      message: `${input.actor.name || input.actor.email || 'A Sales manager'} approved the pricing of ${input.label} for ${input.customerName}. You can issue the offer now.`,
      link: notificationPaths.salesQuotation(input.inquiryId),
      eventCode: 'SALES_PRICING_APPROVED',
      inquiryId: input.inquiryId,
    });
  } catch (err) {
    console.warn('[sales-pricing] approval notice failed (approval kept)', err);
  }
}

/** One bell per person and one email per address (through the outbox). A mail that cannot be queued never stops the rest. */
async function sendPricingNotice(
  people: Array<{ id: string; email: string | null }>,
  notice: { title: string; message: string; link: string; eventCode: string; inquiryId: string }
): Promise<void> {
  const { title, message, link, eventCode, inquiryId } = notice;
  for (const u of people) {
    await createUserNotification({ userAccountId: u.id, title, message, eventCode, entityType: 'CommercialInquiry', entityId: inquiryId, link });
  }
  const emails = people.map((u) => u.email).filter((e): e is string => Boolean(e));
  for (const toAddress of resolveNotificationEmailRecipients(process.env, emails)) {
    await enqueueEmail({
      toAddress,
      subject: title,
      bodyText: `${message}\n\nOpen in Energya Quotation: ${absolute(link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null)}`,
      eventCode,
      entityType: 'CommercialInquiry',
      entityId: inquiryId,
    }).catch((err) => console.warn('[sales-pricing] email enqueue failed (pricing kept)', err));
  }
}
