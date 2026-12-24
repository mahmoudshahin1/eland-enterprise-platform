import type { Prisma } from '@prisma/client';
import { ATTACHMENT_SOURCE_APPROVED_CABLE_TDS, LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../domain/inquiryLineAttachments';

/**
 * Owner decision, 24 Dec 2026 (3F question 2): when the cable of a line changes, the TDS of the cable before does not stay on the line and
 * does not count at Release; the engineer uploads the new one. Called where someone gives the line another cable, or another version of it.
 * Not where a custom cable is approved or its draft is saved again: that is the same cable under its number, and its file stays.
 *
 * The approved TDS of a cable version is left to the database (trigger r13_line_drop_stale_approved_tds). Returns the names of what was removed.
 */
export async function removeTdsOfPreviousCable(tx: Prisma.TransactionClient, inquiryLineId: string): Promise<string[]> {
  const files = await tx.commercialInquiryLineAttachment.findMany({
    where: { inquiryLineId, kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: { not: ATTACHMENT_SOURCE_APPROVED_CABLE_TDS } },
    select: { id: true, fileName: true },
  });
  if (files.length > 0) await tx.commercialInquiryLineAttachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
  return files.map((f) => f.fileName);
}

/** What the engineer reads in the activity of the quotation, after the change itself. Empty when nothing was removed. */
export function removedTdsWords(fileNames: string[]): string {
  return fileNames.length === 0 ? '' : ` The TDS of the cable before was removed (${fileNames.join(', ')}). Upload the TDS of the new one.`;
}
