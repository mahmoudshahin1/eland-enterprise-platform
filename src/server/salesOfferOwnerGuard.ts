/**
 * B3: the server side of the Sales offer owner rule (src/domain/salesOfferOwnerRule.ts). Create draft, Price (V2 and
 * the legacy price route), Issue and Create Sales Order on a Sales quotation are refused (403) unless the actor is the
 * quotation's Sales owner, a Sales manager or a system administrator. Only Sales quotations are covered (the same
 * scope as the D2 pricing approval, salesPricingApprovalApplies): an Eland (VIP) inquiry, a customer's own inquiry that
 * was never sent on the Technical Office path, and the automatic VIP / Standard flows (which call with their own
 * bypass) are unchanged. The owners are read as D2 reads them (loadQuotationSalesOwners over every version).
 */

import type { Prisma } from '@prisma/client';
import { DomainError } from '../platform/errors/domainError';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import {
  SALES_OFFER_OWNER_NOT_COVERED,
  SALES_OFFER_OWNER_ONLY,
  salesOfferOwnerExempt,
  salesOfferOwnerRefusal,
  type SalesOfferOwnerActor,
  type SalesOfferOwnerStep,
  type SalesOfferOwnerView,
} from '../domain/salesOfferOwnerRule';
import { getPrisma } from './db';
import { loadQuotationSalesOwners } from './quotationSalesOwnerRepository';

/** A refusal the V2, legacy price, legacy create and workbench routes answer with 403 (code FORBIDDEN). */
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

/** Reads the quotation's Sales owner ids (a test passes a fake; the server reads the database). */
export type SalesOwnerIdsLoader = (inquiry: SalesOfferOwnerInquiry) => Promise<readonly string[]>;

type Reader = Prisma.TransactionClient;

/** The quotation's Sales owners, read over all its versions of the same customer (as the D2 rule reads them). */
async function familyOwnerIds(db: Reader, inquiry: SalesOfferOwnerInquiry): Promise<string[]> {
  const keys =
    inquiry.inquiryNumber && inquiry.customerId !== undefined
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

/** The database loader. Without a database nobody is an owner, so only the exceptions may act (never fails open). */
export const prismaSalesOwnerIds: SalesOwnerIdsLoader = async (inquiry) => {
  const prisma = getPrisma();
  return prisma ? familyOwnerIds(prisma, inquiry) : [];
};

/** Why this actor may not take this step on this inquiry version, or null (also null when the rule does not apply). */
export async function salesOfferOwnerRefusalFor(
  inquiry: SalesOfferOwnerInquiry,
  actor: SalesOfferOwnerActor,
  step: SalesOfferOwnerStep,
  loadOwners: SalesOwnerIdsLoader = prismaSalesOwnerIds
): Promise<string | null> {
  if (!salesPricingApprovalApplies(inquiry)) return null;
  // Nobody to name, or a Sales manager / administrator: no owners need reading.
  if (!actor.id || salesOfferOwnerExempt(actor)) return salesOfferOwnerRefusal({ step, actor, ownerUserIds: [] });
  return salesOfferOwnerRefusal({ step, actor, ownerUserIds: await loadOwners(inquiry) });
}

/** Refuses (SalesOfferOwnerError: 403, code FORBIDDEN) a step the rule does not allow. A no-op where it does not apply. */
export async function assertSalesOfferOwner(
  inquiry: SalesOfferOwnerInquiry,
  actor: SalesOfferOwnerActor,
  step: SalesOfferOwnerStep,
  loadOwners?: SalesOwnerIdsLoader
): Promise<void> {
  const refused = await salesOfferOwnerRefusalFor(inquiry, actor, step, loadOwners);
  if (refused) throw new SalesOfferOwnerError(refused);
}

/**
 * The same refusal for the services whose routes map a DomainError (the Sales Order routes and the legacy
 * commitment / agreement routes): UNAUTHORIZED, which every one of them answers with 403.
 */
export async function assertSalesOfferOwnerDomain(
  inquiry: SalesOfferOwnerInquiry,
  actor: SalesOfferOwnerActor,
  step: SalesOfferOwnerStep,
  loadOwners?: SalesOwnerIdsLoader
): Promise<void> {
  const refused = await salesOfferOwnerRefusalFor(inquiry, actor, step, loadOwners);
  if (refused) throw new DomainError('UNAUTHORIZED', refused, { reason: 'NOT_SALES_OWNER' });
}

/**
 * Create Sales Order's check (SalesOrderCreationDeps.assertCanActOnQuotation, both Sales Order routes): the target
 * names the inquiry version and carries its commercialMetadata.
 */
export function salesOrderOwnerCheck(loadOwners?: SalesOwnerIdsLoader) {
  return (actor: SalesOfferOwnerActor, target: { inquiryId: string; metadata: unknown }): Promise<void> =>
    assertSalesOfferOwnerDomain({ id: target.inquiryId, commercialMetadata: target.metadata }, actor, 'CREATE_SALES_ORDER', loadOwners);
}

/** As assertSalesOfferOwnerDomain, for a service that holds only the inquiry id (read here; unknown: nothing to check). */
export async function assertSalesOfferOwnerOfInquiryDomain(inquiryId: string, actor: SalesOfferOwnerActor, step: SalesOfferOwnerStep): Promise<void> {
  const prisma = getPrisma();
  const inquiry = prisma
    ? await prisma.commercialInquiry.findUnique({
        where: { id: inquiryId },
        select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true },
      })
    : null;
  // Without a database the service cannot write either; an unknown inquiry is answered by the service (404).
  if (inquiry) await assertSalesOfferOwnerDomain(inquiry, actor, step);
}

/**
 * What the Sales screens show for one inquiry version: whether this user may make, price and issue the offer and
 * create its Sales Order (the server checks again on each step). Not covered: an Eland (VIP) or customer inquiry.
 */
export async function salesOfferOwnerView(
  inquiry: SalesOfferOwnerInquiry | null,
  actor: SalesOfferOwnerActor,
  loadOwners: SalesOwnerIdsLoader = prismaSalesOwnerIds
): Promise<SalesOfferOwnerView> {
  if (!inquiry || !salesPricingApprovalApplies(inquiry)) return SALES_OFFER_OWNER_NOT_COVERED;
  const refused = await salesOfferOwnerRefusalFor(inquiry, actor, 'CREATE_DRAFT', loadOwners);
  if (refused === null) return { applies: true, canAct: true, refusedReason: null };
  // One line for every step; a person the server cannot name is told to sign in again.
  return { applies: true, canAct: false, refusedReason: actor.id ? SALES_OFFER_OWNER_ONLY : refused };
}

/** salesOfferOwnerView for the inquiry named by id or number (the V2 quotation read). */
export async function salesOfferOwnerViewFor(inquiryId: string, actor: SalesOfferOwnerActor): Promise<SalesOfferOwnerView> {
  const prisma = getPrisma();
  if (!prisma) return SALES_OFFER_OWNER_NOT_COVERED;
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true },
  });
  return salesOfferOwnerView(inquiry, actor);
}
