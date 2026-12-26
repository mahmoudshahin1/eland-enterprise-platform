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

type LineOfQuotation = { id: string; materialNumber: string | null; configurationPayload: unknown };

/**
 * The lines of a quotation whose cable is not in the master yet and belongs to this quotation: built on it (this version, or the one this
 * version was copied from), or uploaded on it (the line keeps the import row, and so does its copy).
 */
export async function linesWithOwnPendingCable(db: Db, inquiryId: string, lines: readonly LineOfQuotation[]): Promise<Set<string>> {
  const numbers = [...new Set(lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)))];
  if (numbers.length === 0) return new Set();
  const cables = await db.cableMaster.findMany({ where: { materialNumber: { in: numbers }, approvalStatus: 'PENDING_TO_APPROVAL' }, select: { materialNumber: true, sourceBatch: true, ownerCustomerId: true } });
  if (cables.length === 0) return new Set();
  const byNumber = new Map(cables.map((c) => [c.materialNumber, c]));
  const waiting = lines.filter((l) => l.materialNumber && byNumber.has(l.materialNumber));
  const [quotation, uploaded] = await Promise.all([
    db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: QUOTATION_OF_CABLE_SELECT }),
    db.commercialInquiryLine.findMany({ where: { id: { in: waiting.map((l) => l.id) }, cableImportRowId: { not: null } }, select: { id: true, materialNumber: true, cableImportRow: { select: { materialNumber: true } } } }),
  ]);
  const own = new Set(uploaded.filter((l) => l.cableImportRow?.materialNumber === l.materialNumber).map((l) => l.id));
  if (!quotation) return own;
  const built = waiting.filter((l) => pendingCableOnLine(l)).map((l) => ({ lineId: l.id, cable: byNumber.get(l.materialNumber!)! }));
  for (const id of await quotationBoundLines(db as PrismaClient, quotation, built)) own.add(id);
  return own;
}

/** Those of them the quotation may go on with now: all, unless Administration has quotations wait for the master. */
export async function linesUsingPendingCable(db: Db, inquiryId: string, lines: readonly LineOfQuotation[]): Promise<Set<string>> {
  const own = await linesWithOwnPendingCable(db, inquiryId, lines);
  return own.size && (await quotationWaitsForMaster()) ? new Set() : own;
}

export type LineMasterState = 'NOT_IN_MASTER' | 'NEW_BOM_WAITING' | 'RETURNED';

/** What each line's upload waits for in the Cable Master, for the marks on the screens. A line whose upload was added has none. */
export async function lineMasterStates(db: Db, inquiryId: string): Promise<Map<string, { state: LineMasterState; reason: string | null }>> {
  const lines = await db.commercialInquiryLine.findMany({
    where: { inquiryId, cableImportRow: { status: { in: ['PENDING_APPROVAL', 'REJECTED'] } } },
    select: { id: true, materialNumber: true, cableVersion: { select: { status: true } }, cableImportRow: { select: { materialNumber: true, status: true, decisionReason: true } } },
  });
  // A cable built on the line and returned to its engineer says so in the same way as an upload.
  const built = await db.commercialInquiryLine.findMany({ where: { inquiryId, configurationPayload: { path: ['toNewCable', 'status'], equals: 'PENDING_APPROVAL' } }, select: { id: true, materialNumber: true, configurationPayload: true } });
  const returned = built.flatMap((l): Array<[string, { state: LineMasterState; reason: string | null }]> => {
    const back = pendingCableOnLine(l)?.returned;
    return back ? [[l.id, { state: 'RETURNED', reason: back.reason }]] : [];
  });
  return new Map([...returned, ...lines.flatMap((l): Array<[string, { state: LineMasterState; reason: string | null }]> => {
    const row = l.cableImportRow!;
    if (row.materialNumber !== l.materialNumber) return [];
    const proposed = l.cableVersion?.status === 'PROPOSED';
    if (row.status === 'REJECTED') return [[l.id, { state: 'RETURNED', reason: row.decisionReason }]];
    return [[l.id, { state: proposed ? 'NEW_BOM_WAITING' : 'NOT_IN_MASTER', reason: null }]];
  })]);
}
