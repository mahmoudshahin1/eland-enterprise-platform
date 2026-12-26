/**
 * A cable built on a quotation is used on that quotation before it is in the Cable Master (owner decision, 26 Dec 2026): Release, Costing,
 * the offer and the Sales Order go on, and only its entry in the master waits. It stays unusable anywhere else.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { pendingCableOnLine } from '../../domain/cableLibrary/lineNewCable';
import { getAdminSetting } from '../platform/settingsRegistry';
import { QUOTATION_OF_CABLE_SELECT, quotationBoundLines } from './quotationNewCableBinding';

type Db = Pick<PrismaClient | Prisma.TransactionClient, 'commercialInquiry' | 'commercialInquiryLine' | 'cableMaster'>;

export const quotationWaitsForMaster = () => getAdminSetting<boolean>('cables.quotationWaitsForMaster');

/**
 * The lines of a quotation whose cable is not in the master yet and may still be used here: it was built on this quotation (this version, or
 * the one this version was copied from). Empty when Administration has quotations wait for the master.
 */
export async function linesUsingPendingCable(db: Db, inquiryId: string, lines: ReadonlyArray<{ id: string; materialNumber: string | null; configurationPayload: unknown }>): Promise<Set<string>> {
  const named = lines.flatMap((l) => {
    const pending = pendingCableOnLine(l);
    return pending ? [{ lineId: l.id, materialNumber: pending.materialNumber }] : [];
  });
  if (named.length === 0 || (await quotationWaitsForMaster())) return new Set();
  const [quotation, cables] = await Promise.all([
    db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: QUOTATION_OF_CABLE_SELECT }),
    db.cableMaster.findMany({ where: { materialNumber: { in: named.map((n) => n.materialNumber) }, approvalStatus: 'PENDING_TO_APPROVAL' }, select: { materialNumber: true, sourceBatch: true, ownerCustomerId: true } }),
  ]);
  if (!quotation) return new Set();
  const byNumber = new Map(cables.map((c) => [c.materialNumber, c]));
  return quotationBoundLines(db as PrismaClient, quotation, named.flatMap((n) => (byNumber.has(n.materialNumber) ? [{ lineId: n.lineId, cable: byNumber.get(n.materialNumber)! }] : [])));
}
