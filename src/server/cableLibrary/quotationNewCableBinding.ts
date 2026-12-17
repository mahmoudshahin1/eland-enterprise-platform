/**
 * Which Cable Master cable a quotation line's new-cable record may name, and taking such a cable out again once
 * nothing names it. Kept apart from the build/approve service so the shared line repository can call it without
 * an import cycle.
 *
 * A cable built on a quotation line carries `sourceBatch` TO-QUOTATION:<inquiry number>:<line id> and the
 * quotation customer as its owner. A line's record is bound to the cable only when:
 *   - the cable is owned by the quotation's customer (Customer Master id), and
 *   - its batch names a line of this quotation (this version, or an earlier version of the same quotation whose
 *     line this one was copied from), and that line's own record names the same cable.
 * Anything else (another customer's cable, a VIP cable, a cable of another quotation) is not this line's.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { QUOTATION_CABLE_BATCH_PREFIX, parseQuotationCableBatch, readLineNewCable } from '../../domain/cableLibrary/lineNewCable';

type Db = PrismaClient | Prisma.TransactionClient;

export interface QuotationOfCable {
  id: string;
  inquiryNumber: string;
  inquiryGroupKey: string | null;
  customerId: string;
  customerMasterId: string | null;
}

export const QUOTATION_OF_CABLE_SELECT = {
  id: true,
  inquiryNumber: true,
  inquiryGroupKey: true,
  customerId: true,
  customerMasterId: true,
} satisfies Prisma.CommercialInquirySelect;

/** Same family as listInquiryVersions: one group key, one customer. */
function sameQuotation(a: QuotationOfCable, b: Pick<QuotationOfCable, 'id' | 'inquiryNumber' | 'inquiryGroupKey' | 'customerId'>): boolean {
  if (a.id === b.id) return true;
  const key = a.inquiryGroupKey || a.inquiryNumber;
  return a.customerId === b.customerId && (b.inquiryGroupKey === key || b.inquiryNumber === key);
}

type CableOfLine = { materialNumber: string; sourceBatch: string | null; ownerCustomerId: string | null };

/**
 * Which of these lines' records are bound to the cable they name. Each entry is a line of `quotation` and the
 * Cable Master row its record names; the lines the cables' batches name are read here in one query. Returns the
 * ids of the bound lines.
 *
 * Bound: the cable is owned by the quotation's customer, its batch names a line of this quotation whose own record
 * names the same cable, and that line is this line (same version) or the line of an earlier version this one was
 * copied from (another version of the same quotation).
 */
export async function quotationBoundLines(db: Db, quotation: QuotationOfCable, entries: Array<{ lineId: string; cable: CableOfLine }>): Promise<Set<string>> {
  const bound = new Set<string>();
  if (!quotation.customerMasterId) return bound;
  const candidates = entries
    .filter((e) => e.cable.ownerCustomerId === quotation.customerMasterId)
    .map((e) => ({ ...e, batch: parseQuotationCableBatch(e.cable.sourceBatch) }))
    .filter((e): e is { lineId: string; cable: CableOfLine; batch: { inquiryNumber: string; lineId: string } } => e.batch !== null);
  if (candidates.length === 0) return bound;
  const lines = await db.commercialInquiryLine.findMany({
    where: { id: { in: [...new Set(candidates.map((c) => c.batch.lineId))] } },
    select: { id: true, configurationPayload: true, inquiry: { select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true } } },
  });
  const byId = new Map(lines.map((l) => [l.id, l]));
  for (const { lineId, cable, batch } of candidates) {
    const builtOn = byId.get(batch.lineId);
    if (!builtOn || builtOn.inquiry.inquiryNumber !== batch.inquiryNumber) continue;
    if (!sameQuotation(quotation, builtOn.inquiry)) continue;
    // In the same version only the line it was built on; another line of the version (a copy) is not it.
    if (builtOn.inquiry.id === quotation.id && builtOn.id !== lineId) continue;
    if (readLineNewCable(builtOn.configurationPayload)?.materialNumber !== cable.materialNumber) continue;
    bound.add(lineId);
  }
  return bound;
}

export async function isQuotationBoundCable(db: Db, quotation: QuotationOfCable, lineId: string, cable: CableOfLine): Promise<boolean> {
  return (await quotationBoundLines(db, quotation, [{ lineId, cable }])).has(lineId);
}

/**
 * Every line (of any quotation or version) that names this cable, as its cable or in its new-cable record.
 *
 * Accepted limit: on version 2 or later, a cable the engineer saves again under a new number, or a line deleted,
 * leaves the earlier cable in the Cable Master (still waiting for approval), because the earlier version's line
 * still names it. Older versions are kept as they were, so this is not cleaned up.
 */
async function linesNamingCable(db: Db, materialNumber: string): Promise<number> {
  return db.commercialInquiryLine.count({
    where: {
      OR: [
        { materialNumber },
        { configurationPayload: { path: ['toNewCable', 'materialNumber'], equals: materialNumber } },
      ],
    },
  });
}

/**
 * Takes a cable built on this quotation out of the Cable Master (with its BOM and engineering mapping) once no
 * line names it any more: the line switched to a catalog cable, was deleted, or the engineer saved the cable
 * again under another number. Only a cable still waiting for approval, built on this quotation (any of its
 * versions), and named by no line of any version or quotation. The cable row is locked first, so an approval
 * at the same moment either goes first (and the cable stays) or finds it gone.
 */
export async function removeOrphanQuotationCable(db: PrismaClient, quotation: QuotationOfCable, materialNumber: string | null | undefined): Promise<boolean> {
  if (!materialNumber || !quotation.customerMasterId) return false;
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ materialNumber: string; approvalStatus: string; sourceBatch: string | null; ownerCustomerId: string | null }>>`
      SELECT "materialNumber", "approvalStatus", "sourceBatch", "ownerCustomerId" FROM "CableMaster" WHERE "materialNumber" = ${materialNumber} FOR UPDATE`;
    const cable = rows[0];
    if (!cable || cable.approvalStatus !== 'PENDING_TO_APPROVAL') return false;
    if (!cable.sourceBatch?.startsWith(QUOTATION_CABLE_BATCH_PREFIX) || cable.ownerCustomerId !== quotation.customerMasterId) return false;
    const batch = parseQuotationCableBatch(cable.sourceBatch);
    if (!batch) return false;
    const builtOn = await tx.commercialInquiry.findUnique({ where: { inquiryNumber: batch.inquiryNumber }, select: QUOTATION_OF_CABLE_SELECT });
    if (!builtOn || !sameQuotation(quotation, builtOn)) return false;
    if ((await linesNamingCable(tx, materialNumber)) > 0) return false;
    await tx.cableBomLine.deleteMany({ where: { cableMaterialNumber: materialNumber } });
    await tx.cableEngineeringMapping.deleteMany({ where: { materialNumber } });
    const removed = await tx.cableMaster.deleteMany({ where: { materialNumber, approvalStatus: 'PENDING_TO_APPROVAL' } });
    return removed.count === 1;
  });
}

/** Best effort after the line's own write: a cable that cannot be taken out (still referenced elsewhere) stays. */
export async function removeOrphanQuotationCableQuietly(db: PrismaClient, quotationId: string, materialNumber: string | null | undefined): Promise<void> {
  if (!materialNumber) return;
  try {
    const quotation = await db.commercialInquiry.findUnique({ where: { id: quotationId }, select: QUOTATION_OF_CABLE_SELECT });
    if (quotation) await removeOrphanQuotationCable(db, quotation, materialNumber);
  } catch (err) {
    console.warn(`[quotation-new-cable] could not take out the unused cable ${materialNumber}:`, err instanceof Error ? err.message : err);
  }
}
