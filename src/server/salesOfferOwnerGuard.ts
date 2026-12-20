/**
 * B3: the server side of the Sales offer owner rule (src/domain/salesOfferOwnerRule.ts). Create draft, Price (V2 and
 * the legacy price route), Issue and Create Sales Order on a Sales quotation are refused (403) unless the actor is the
 * quotation's Sales owner, a Sales manager or a system administrator. Only Sales quotations are covered (the same
 * scope as the D2 pricing approval): an Eland (VIP) inquiry, a customer's own inquiry that was never sent on the
 * Technical Office path, and the automatic VIP / Standard flows (which call with their own bypass) are unchanged.
 */

import type { Prisma } from '@prisma/client';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import { SALES_OFFER_OWNER_ONLY, salesOfferOwnerExempt, salesOfferOwnerRefusal, type SalesOfferOwnerActor, type SalesOfferOwnerStep } from '../domain/salesOfferOwnerRule';
import { getPrisma } from './db';
import { loadQuotationSalesOwners } from './quotationSalesOwnerRepository';

export class SalesOfferOwnerError extends Error {
  readonly code = 'FORBIDDEN';
  readonly statusCode = 403;
}

/** The inquiry version the rule reads: whether it is a Sales quotation, and the keys of its versions. */
export interface SalesOfferOwnerInquiry {
  id: string;
  inquiryNumber?: string | null;
  inquiryGroupKey?: string | null;
  customerId?: string | null;
  commercialMetadata?: unknown;
}

export interface SalesOfferOwnerView {
  /** False when the rule does not cover this record (an Eland (VIP) or customer inquiry): the screen keeps its steps. */
  applies: boolean;
  canAct: boolean;
  refusedReason: string | null;
}

type Reader = Prisma.TransactionClient;

/** The quotation's Sales owners, read over all its versions of the same customer (as the D2 rule reads them). */
async function ownerUserIdsOf(db: Reader, inquiry: SalesOfferOwnerInquiry): Promise<string[]> {
  const keys =
    inquiry.inquiryNumber && inquiry.customerId
      ? { inquiryNumber: inquiry.inquiryNumber, inquiryGroupKey: inquiry.inquiryGroupKey ?? null, customerId: inquiry.customerId }
      : await db.commercialInquiry.findUnique({
          where: { id: inquiry.id },
          select: { inquiryNumber: true, inquiryGroupKey: true, customerId: true },
        });
  if (!keys) return [];
  const group = keys.inquiryGroupKey || keys.inquiryNumber;
  // Only this customer's rows: another customer's inquiry that shares an old key is not a version.
  const family = await db.commercialInquiry.findMany({
    where: { OR: [{ inquiryGroupKey: group, customerId: keys.customerId }, { id: inquiry.id }] },
    select: { id: true, versionNo: true, salesAssigneeUserId: true, createdBy: true, commercialMetadata: true },
  });
  return (await loadQuotationSalesOwners(db, family)).ownerUserIds;
}

/** Why this actor may not take this step on this inquiry version, or null (also null when the rule does not apply). */
export async function salesOfferOwnerRefusalFor(
  inquiry: SalesOfferOwnerInquiry,
  actor: SalesOfferOwnerActor,
  step: SalesOfferOwnerStep,
  db: Reader | null = getPrisma()
): Promise<string | null> {
  if (!salesPricingApprovalApplies(inquiry)) return null;
  // A Sales manager or an administrator needs no read; anyone else is checked against the owners.
  if (actor.id && salesOfferOwnerExempt(actor)) return null;
  if (!db) return salesOfferOwnerRefusal({ step, actor, ownerUserIds: [] });
  const ownerUserIds = actor.id ? await ownerUserIdsOf(db, inquiry) : [];
  return salesOfferOwnerRefusal({ step, actor, ownerUserIds });
}

/** Refuses (403, code FORBIDDEN) a step the rule does not allow. A no-op for records the rule does not cover. */
export async function assertSalesOfferOwner(
  inquiry: SalesOfferOwnerInquiry,
  actor: SalesOfferOwnerActor,
  step: SalesOfferOwnerStep,
  db?: Reader | null
): Promise<void> {
  const refused = await salesOfferOwnerRefusalFor(inquiry, actor, step, db === undefined ? getPrisma() : db);
  if (refused) throw new SalesOfferOwnerError(refused);
}

/**
 * What the Sales screens show: whether this user may make, price and issue the offer and create its Sales Order
 * (the server checks again on each step). Read with the quotation; the inquiry is named by id or number.
 */
export async function salesOfferOwnerViewFor(inquiryId: string, actor: SalesOfferOwnerActor): Promise<SalesOfferOwnerView> {
  const prisma = getPrisma();
  const notCovered: SalesOfferOwnerView = { applies: false, canAct: true, refusedReason: null };
  if (!prisma) return notCovered;
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true },
  });
  if (!inquiry || !salesPricingApprovalApplies(inquiry)) return notCovered;
  const refused = await salesOfferOwnerRefusalFor(inquiry, actor, 'CREATE_DRAFT', prisma);
  return { applies: true, canAct: refused === null, refusedReason: refused === null ? null : SALES_OFFER_OWNER_ONLY };
}
