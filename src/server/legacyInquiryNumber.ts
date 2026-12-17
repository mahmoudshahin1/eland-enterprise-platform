import type { Prisma } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { getPrisma } from './db';
import {
  LEGACY_INQUIRY_NUMBERS_META_KEY,
  legacyInquiryNumbers,
  looksLikeRecordNumber,
} from '../domain/salesQuotationNumber';

/**
 * Item 6: a Sales quotation renumbered from INQ… to QUO… keeps its old numbers on every version under
 * commercialMetadata.legacyInquiryNumbers (its own old number first). These helpers let a search or an old
 * link with the INQ number still reach the quotation.
 */

type InquiryReader = Pick<Prisma.TransactionClient, 'commercialInquiry'>;

/** A where clause matching rows that were known by this old number, or null when the text is no number. */
export function legacyNumberWhere(text: unknown): Prisma.CommercialInquiryWhereInput | null {
  const value = typeof text === 'string' ? text.trim().toUpperCase() : '';
  if (!value || !looksLikeRecordNumber(value)) return null;
  return { commercialMetadata: { path: [LEGACY_INQUIRY_NUMBERS_META_KEY], array_contains: [value] } };
}

/**
 * The row an old number points to: the version that carried that exact number, otherwise the current
 * version of the quotation it belonged to. Null when no row was ever known by it.
 */
export async function findInquiryIdByLegacyNumber(db: InquiryReader, key: string): Promise<string | null> {
  const where = legacyNumberWhere(key);
  if (!where) return null;
  const rows = await db.commercialInquiry.findMany({
    where,
    select: { id: true, isCurrent: true, versionNo: true, commercialMetadata: true },
    take: 50,
  });
  if (rows.length === 0) return null;
  const wanted = key.trim().toUpperCase();
  const own = rows.find((row) => legacyInquiryNumbers(row.commercialMetadata)[0]?.toUpperCase() === wanted);
  if (own) return own.id;
  const current = rows.find((row) => row.isCurrent);
  if (current) return current.id;
  return rows.reduce((a, b) => ((b.versionNo ?? 1) > (a.versionNo ?? 1) ? b : a)).id;
}

/**
 * Express param handler for inquiry / quotation ids: a value that looks like a number and matches no row
 * by id or number, but was a renumbered quotation's old number, is replaced by that row's id. Anything
 * else passes through unchanged, so routes keep their own not-found handling.
 */
export async function resolveLegacyInquiryParam(req: Request, _res: Response, next: NextFunction, value: string, name: string = 'id') {
  try {
    if (!looksLikeRecordNumber(value)) return next();
    const prisma = getPrisma();
    if (!prisma) return next();
    const direct = await prisma.commercialInquiry.findFirst({
      where: { OR: [{ id: value }, { inquiryNumber: value }] },
      select: { id: true },
    });
    if (direct) return next();
    const id = await findInquiryIdByLegacyNumber(prisma, value);
    if (id) req.params[name] = id;
    return next();
  } catch {
    return next();
  }
}
