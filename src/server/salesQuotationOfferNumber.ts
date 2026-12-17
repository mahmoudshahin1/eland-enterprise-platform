import type { Prisma } from '@prisma/client';
import {
  SALES_QUOTATION_PREFIX,
  SALES_QUOTATION_SEQUENCE_CODE,
  isSalesQuotationRecord,
  parseStandardNumber,
  splitVersionedNumber,
} from '../domain/salesQuotationNumber';

/**
 * Item 6 (default, owner to confirm): the commercial offer (customer PDF) of a Sales quotation carries the
 * quotation's own number. QUO26-00019 is offered as QUO26-00019, not as another number from the shared
 * QUO counter. The shared counter already handed QUO26-00019 to the quotation, so no other offer can get it.
 *
 * Offers are unique by (quotationNumber, versionNo). The offer takes the inquiry version's number (V3 → V3)
 * when that pair is free, otherwise the next version after the highest one already used under the number,
 * so an offer revision (V1 → V2) and a re-priced quotation version (inquiry V2) never collide.
 *
 * Returns null for a customer (Eland / VIP) inquiry, and for a Sales quotation still numbered INQ… (not yet
 * renumbered): those keep the existing offer numbering. To switch the rule off, return null here.
 */

type Reader = Pick<Prisma.TransactionClient, 'commercialQuotation' | 'numberSequence'>;

export interface SalesOfferIdentity {
  quotationNumber: string;
  versionNo: number;
}

/** The quotation's first number ("QUO26-00019" for any of its versions), or null when it is not a QUO number. */
export function salesQuotationFirstNumber(
  inquiry: { inquiryNumber: string; commercialMetadata: unknown },
  quotationPrefix = SALES_QUOTATION_PREFIX
): string | null {
  if (!isSalesQuotationRecord(inquiry.commercialMetadata)) return null;
  const meta = inquiry.commercialMetadata as Record<string, unknown>;
  const display = typeof meta.displayInquiryNumber === 'string' && meta.displayInquiryNumber.trim() ? meta.displayInquiryNumber.trim() : inquiry.inquiryNumber;
  const first = splitVersionedNumber(display).first;
  const parsed = parseStandardNumber(first);
  if (!parsed || parsed.prefix !== quotationPrefix.toUpperCase()) return null;
  return first.toUpperCase();
}

/** The next free offer version under a number: the preferred one when free, else one past the highest used. */
export function nextOfferVersionNo(preferred: number | null | undefined, takenVersionNos: number[]): number {
  const wanted = preferred && preferred > 0 ? Math.trunc(preferred) : 1;
  const taken = new Set(takenVersionNos.map((n) => Math.trunc(Number(n))));
  if (!taken.has(wanted)) return wanted;
  return Math.max(wanted, ...taken) + 1;
}

/**
 * Holds the offer versions of one quotation number until the caller's transaction ends, so two offers made
 * at the same time (two versions priced at once, or an offer and an offer revision) never pick the same
 * (number, version) pair. Call it before reading the versions already taken.
 */
export async function lockSalesOfferNumberTx(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, quotationNumber: string): Promise<void> {
  const key = `sales-offer:${quotationNumber.toUpperCase()}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/**
 * The offer number and version for a Sales quotation. Pass `lockIn` (the transaction that creates the offer)
 * to hold the number while the free version is read and taken (lockSalesOfferNumberTx).
 */
export async function salesQuotationOfferIdentity(
  db: Reader,
  inquiry: { inquiryNumber: string; versionNo?: number | null; commercialMetadata: unknown },
  options: { lockIn?: Pick<Prisma.TransactionClient, '$executeRaw'> } = {}
): Promise<SalesOfferIdentity | null> {
  if (!isSalesQuotationRecord(inquiry.commercialMetadata)) return null;
  const sequence = await db.numberSequence.findUnique({ where: { code: SALES_QUOTATION_SEQUENCE_CODE }, select: { prefix: true } });
  const quotationNumber = salesQuotationFirstNumber(inquiry, sequence?.prefix || SALES_QUOTATION_PREFIX);
  if (!quotationNumber) return null;
  if (options.lockIn) await lockSalesOfferNumberTx(options.lockIn, quotationNumber);
  const taken = await db.commercialQuotation.findMany({ where: { quotationNumber }, select: { versionNo: true } });
  return { quotationNumber, versionNo: nextOfferVersionNo(inquiry.versionNo, taken.map((row) => row.versionNo)) };
}
