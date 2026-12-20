/**
 * Who may approve the pricing of a Sales quotation (rules in src/domain/salesPricingApproval.ts): the facts are
 * loaded here (the quotation's Sales owners, who priced it, its region), and the Sales managers of the quotation's
 * region hear when a priced offer waits for their approval. B4: the same Sales managers, and no others, approve it
 * (salesManagersForRegion is the one rule for both). Eland (VIP) inquiries are not covered and keep their approval.
 */

import type { QuotationMarketRegion } from '@prisma/client';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  SALES_PRICED_BY_KEY,
  decideSalesPricingApproval,
  quotationIsPriced,
  readSalesPricedBy,
  salesIssueWriteRefusal,
  salesPriceWriteRefusal,
  salesPricingApprovalApplies,
  salesPricingRegionApplies,
  salesPricingRegionRefusal,
  type SalesIssueRow,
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
export interface SalesPricingQuotationFacts {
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
  const decision = decideSalesPricingApproval({
    actor,
    ownerUserIds: owners.ownerUserIds,
    pricedByUserId: await resolveSalesPricedByUserId(quotation, prisma),
    priced: quotationIsPriced(quotation),
  });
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
  const regionApproverIds = known ? (await salesManagersForRegion(known, db)).map((u) => u.id) : [];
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
 */
export function withSalesPricedBy(
  inquiry: { id?: string | null; commercialMetadata?: unknown },
  snapshot: unknown,
  actor: RequestActor,
  at = new Date()
): Record<string, unknown> | null {
  if (!salesPricingApprovalApplies(inquiry)) return null;
  const base = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? { ...(snapshot as Record<string, unknown>) } : {};
  if (!actor.id) {
    delete base[SALES_PRICED_BY_KEY];
    return base;
  }
  const pricedBy: SalesPricedBy = { userId: actor.id, name: actor.name || actor.email || null, at: at.toISOString() };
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
    include: { lines: { include: { pricingSnapshot: true } } },
  });
}

/**
 * The write phase of a Sales Price (V2 and legacy): locks the quotation row and refuses (409) when an approval, a
 * commercial approval or an Issue committed since the Price read `read`. Eland (VIP) Prices do not call it.
 */
export async function lockQuotationForSalesPrice(tx: Prisma.TransactionClient, read: SalesPriceRow & { id: string }) {
  const locked = await lockQuotationForApproval(tx, read.id);
  const refusal = salesPriceWriteRefusal(read, locked);
  if (refusal || !locked) {
    const r = refusal ?? { code: 'NOT_FOUND', message: 'Quotation not found.' };
    throw Object.assign(new Error(r.message), { code: r.code });
  }
  return locked;
}

/**
 * The write phase of an Issue of a Sales quotation: locks the quotation row and refuses (409) when a Price, an
 * approval or another Issue committed since the Issue read `read`. Eland (VIP) issues do not call it.
 */
export async function lockQuotationForSalesIssue(tx: Prisma.TransactionClient, read: SalesIssueRow & { id: string }) {
  const locked = await lockQuotationForApproval(tx, read.id);
  const refusal = salesIssueWriteRefusal(read, locked);
  if (refusal || !locked) {
    const r = refusal ?? { code: 'NOT_FOUND', message: 'Quotation not found.' };
    throw Object.assign(new Error(r.message), { code: r.code });
  }
  return locked;
}

/** The selling price compared as text (Prisma Decimal, number or null). */
export function sameSellingPrice(a: unknown, b: unknown): boolean {
  const text = (v: unknown) => (v == null ? '' : String(v));
  return text(a) === text(b);
}

/** The one table salesManagersForRegion reads; an approval passes its transaction, a test passes a fake. */
export type SalesManagerReader = { userAccount: Pick<PrismaClient['userAccount'], 'findMany'> };

/**
 * Sales managers who hear that a priced offer waits for approval: those in a Sales team of the quotation's region;
 * when that region has none (or the quotation has no region), every active Sales manager. B4: for a quotation with a
 * region, these are also the only Sales managers who approve its pricing (salesPricingRegionRefusalFor).
 */
export async function salesManagersForRegion(
  region: QuotationMarketRegion | null,
  db: SalesManagerReader | null = getPrisma()
): Promise<Array<{ id: string; email: string | null }>> {
  const prisma = db;
  if (!prisma) return [];
  const base = { isActive: true, isLocked: false, roles: { some: { role: { code: 'SALES_MANAGER' } } } };
  if (region) {
    const inRegion = await prisma.userAccount.findMany({
      where: {
        ...base,
        orgTeamMemberships: { some: { isActive: true, team: { isActive: true, marketRegion: region, department: { code: 'SALES' } } } },
      },
      select: { id: true, email: true },
    });
    if (inRegion.length) return inRegion;
  }
  return prisma.userAccount.findMany({ where: base, select: { id: true, email: true } });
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
    const message = `${input.actor.name || input.actor.email || 'Sales'} priced ${input.label} for ${input.customerName}${region}. A Sales manager approves the pricing before the offer is issued.`;
    const eventCode = 'SALES_PRICING_APPROVAL_WAITING';
    for (const u of managers) {
      await createUserNotification({ userAccountId: u.id, title, message, eventCode, entityType: 'CommercialInquiry', entityId: inquiry.id, link });
    }
    const emails = managers.map((u) => u.email).filter((e): e is string => Boolean(e));
    for (const toAddress of resolveNotificationEmailRecipients(process.env, emails)) {
      await enqueueEmail({
        toAddress,
        subject: title,
        bodyText: `${message}\n\nOpen in Energya Quotation: ${absolute(link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null)}`,
        eventCode,
        entityType: 'CommercialInquiry',
        entityId: inquiry.id,
      }).catch((err) => console.warn('[sales-pricing] email enqueue failed (pricing kept)', err));
    }
  } catch (err) {
    console.warn('[sales-pricing] notification failed (pricing kept)', err);
  }
}
