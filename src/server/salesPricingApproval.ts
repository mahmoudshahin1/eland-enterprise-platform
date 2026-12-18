/**
 * Who may approve the pricing of a Sales quotation (rules in src/domain/salesPricingApproval.ts): the facts are
 * loaded here (the quotation's Sales owners, who priced it), and the Sales managers of the quotation's region hear
 * when a priced offer waits for their approval. Eland (VIP) inquiries are not covered and keep their approval.
 */

import type { QuotationMarketRegion } from '@prisma/client';
import {
  SALES_PRICED_BY_KEY,
  decideSalesPricingApproval,
  readSalesPricedBy,
  salesPricingApprovalApplies,
  type SalesPricedBy,
} from '../domain/salesPricingApproval';
import { REGION_LABEL } from '../domain/quotationFlow';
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
}

const NOT_COVERED: SalesPricingApprovalView = { applies: false, canApprove: true, refusedReason: null };

async function loadInquiry(inquiryId: string) {
  const prisma = getPrisma();
  if (!prisma) return null;
  return prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true },
  });
}

/** Whether this actor may approve the pricing of the quotation on this inquiry version, with the reason if not. */
export async function salesPricingApprovalFor(
  inquiryId: string,
  quotation: { commercialOfferSnapshot?: unknown } | null,
  actor: RequestActor
): Promise<SalesPricingApprovalView> {
  const inquiry = await loadInquiry(inquiryId);
  const prisma = getPrisma();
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
    pricedByUserId: readSalesPricedBy(quotation?.commercialOfferSnapshot)?.userId ?? null,
  });
  return { applies: true, ...decision };
}

/** Refuses (403) an approval the rule does not allow. A no-op for Eland (VIP) inquiries. */
export async function assertCanApproveSalesPricing(
  inquiryId: string,
  quotation: { commercialOfferSnapshot?: unknown } | null,
  actor: RequestActor
): Promise<void> {
  const view = await salesPricingApprovalFor(inquiryId, quotation, actor);
  if (!view.canApprove) throw new SalesPricingApprovalError(view.refusedReason || 'You cannot approve this pricing.');
}

/** The commercialOfferSnapshot with who priced the draft, for a Sales quotation; unchanged otherwise. */
export function withSalesPricedBy(
  inquiry: { id?: string | null; commercialMetadata?: unknown },
  snapshot: unknown,
  actor: RequestActor,
  at = new Date()
): Record<string, unknown> | null {
  if (!salesPricingApprovalApplies(inquiry) || !actor.id) return null;
  const base = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? (snapshot as Record<string, unknown>) : {};
  const pricedBy: SalesPricedBy = { userId: actor.id, name: actor.name || actor.email || null, at: at.toISOString() };
  return { ...base, [SALES_PRICED_BY_KEY]: pricedBy };
}

/**
 * Sales managers who hear that a priced offer waits for approval: those in a Sales team of the quotation's region;
 * when that region has none (or the quotation has no region), every active Sales manager.
 */
export async function salesManagersForRegion(region: QuotationMarketRegion | null): Promise<Array<{ id: string; email: string | null }>> {
  const prisma = getPrisma();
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
