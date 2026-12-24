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
  OWNER_ONLY_STEPS,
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
  const ownerOnly = OWNER_ONLY_STEPS.has(step);
  if (!ownerOnly && !salesPricingApprovalApplies(inquiry)) return null;
  // Nobody to name, or a Sales manager / administrator (not for an owner-only step): no owners need reading.
  if (!actor.id || (!ownerOnly && salesOfferOwnerExempt(actor))) return salesOfferOwnerRefusal({ step, actor, ownerUserIds: [] });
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

/** Who takes the step, on which inquiry version: what a write transaction re-checks (B3, inside the locked write). */
export interface SalesOfferOwnerTxCheck {
  inquiry: SalesOfferOwnerInquiry;
  actor: SalesOfferOwnerActor;
  step: SalesOfferOwnerStep;
}

/**
 * B3 inside a step's write transaction: locks the quotation's versions (the rows Change owner and Take ownership lock,
 * in the same order: by id, FOR UPDATE) and reads the owners again through the transaction. A Change owner that
 * committed after the first check is seen here, and one that comes later waits until this step has committed, so an
 * owner who was replaced in between never completes the step. Call it after the step's quotation-row lock (the
 * order Price, Issue and Create Sales Order all keep: quotation, then versions). Null where the rule does not apply
 * (Eland (VIP), a customer inquiry) or the actor is a Sales manager / administrator (nothing locked or read).
 */
export async function salesOfferOwnerRefusalInTx(tx: Reader, check: SalesOfferOwnerTxCheck): Promise<string | null> {
  const { inquiry, actor, step } = check;
  const ownerOnly = OWNER_ONLY_STEPS.has(step);
  if (!ownerOnly && !salesPricingApprovalApplies(inquiry)) return null;
  if (!actor.id || (!ownerOnly && salesOfferOwnerExempt(actor))) return salesOfferOwnerRefusal({ step, actor, ownerUserIds: [] });
  const keys = await tx.commercialInquiry.findUnique({
    where: { id: inquiry.id },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true },
  });
  // The version is gone: nobody can be named its owner (fail closed).
  if (!keys) return salesOfferOwnerRefusal({ step, actor, ownerUserIds: [] });
  const group = keys.inquiryGroupKey || keys.inquiryNumber;
  await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${keys.id} OR ("inquiryGroupKey" = ${group} AND "customerId" = ${keys.customerId}) ORDER BY id FOR UPDATE`;
  return salesOfferOwnerRefusal({ step, actor, ownerUserIds: await familyOwnerIds(tx, { ...inquiry, ...keys }) });
}

/** salesOfferOwnerRefusalInTx as a 403 (SalesOfferOwnerError, code FORBIDDEN): the V2 and legacy Price, and Issue. */
export async function assertSalesOfferOwnerInTx(tx: Reader, check: SalesOfferOwnerTxCheck): Promise<void> {
  const refused = await salesOfferOwnerRefusalInTx(tx, check);
  if (refused) throw new SalesOfferOwnerError(refused);
}

/** salesOfferOwnerRefusalInTx as a DomainError UNAUTHORIZED (403 on the Sales Order routes): Create Sales Order. */
export async function assertSalesOfferOwnerDomainInTx(tx: Reader, check: SalesOfferOwnerTxCheck): Promise<void> {
  const refused = await salesOfferOwnerRefusalInTx(tx, check);
  if (refused) throw new DomainError('UNAUTHORIZED', refused, { reason: 'NOT_SALES_OWNER' });
}

/**
 * assertSalesOfferOwnerDomainInTx for a service that holds only the inquiry id (the legacy Sales Order paths:
 * createSalesOrderFromCommitment, which approve-and-release as a direct order and the Sales Order from an approved
 * quotation go through, and createAgreementRelease). The inquiry is read through the transaction; an unknown one is
 * answered by the service, as assertSalesOfferOwnerOfInquiryDomain.
 */
export async function assertSalesOfferOwnerOfInquiryDomainInTx(
  tx: Reader,
  inquiryId: string,
  actor: SalesOfferOwnerActor,
  step: SalesOfferOwnerStep
): Promise<void> {
  const inquiry = await tx.commercialInquiry.findUnique({
    where: { id: inquiryId },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true },
  });
  if (inquiry) await assertSalesOfferOwnerDomainInTx(tx, { inquiry, actor, step });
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

/** The one table salesOfferOwnerViewFor reads to name the inquiry version; a test passes a fake. */
export type SalesOfferInquiryReader = { commercialInquiry: Pick<Prisma.TransactionClient['commercialInquiry'], 'findUnique' | 'findFirst'> };

const VIEW_INQUIRY_SELECT = { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true } as const;

/**
 * The inquiry version named by id or number: the exact id first; else the newest version with that number (versions
 * share an inquiry number), never an arbitrary one.
 */
export async function findSalesOfferInquiry(db: SalesOfferInquiryReader, inquiryIdOrNumber: string): Promise<SalesOfferOwnerInquiry | null> {
  const exact = await db.commercialInquiry.findUnique({ where: { id: inquiryIdOrNumber }, select: VIEW_INQUIRY_SELECT });
  if (exact) return exact;
  return db.commercialInquiry.findFirst({
    where: { inquiryNumber: inquiryIdOrNumber },
    orderBy: { versionNo: 'desc' },
    select: VIEW_INQUIRY_SELECT,
  });
}

/** salesOfferOwnerView for the inquiry named by id or number (the V2 quotation read). */
export async function salesOfferOwnerViewFor(
  inquiryId: string,
  actor: SalesOfferOwnerActor,
  db: SalesOfferInquiryReader | null = getPrisma(),
  loadOwners: SalesOwnerIdsLoader = prismaSalesOwnerIds
): Promise<SalesOfferOwnerView> {
  if (!db) return SALES_OFFER_OWNER_NOT_COVERED;
  return salesOfferOwnerView(await findSalesOfferInquiry(db, inquiryId), actor, loadOwners);
}
