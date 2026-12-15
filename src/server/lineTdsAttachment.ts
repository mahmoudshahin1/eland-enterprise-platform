import type { RequestActor } from './auth';
import { inquiryWriteLockedReason } from '../domain/inquiryVersioning';

/**
 * rc7: the Cable Master TDS of a released cable IS the technical offer of its inquiry line.
 * Every line with a Cable Master material number and no TECHNICAL_OFFER attachment gets the generated TDS PDF
 * attached (source SYSTEM_TDS). Never replaces a manual upload; a cable whose TDS cannot be built is skipped.
 * Called before quotation readiness checks (approve / issue / revise) and after a line gets a material number, so
 * the Cable Lines column never shows "Missing Offer" for a cable whose TDS exists.
 */
export async function attachMissingLineTds(
  inquiryId: string,
  actor: RequestActor,
  opts: { onlyCustomLines?: boolean } = {}
): Promise<string[]> {
  const { getPrisma } = await import('./db');
  const prisma = getPrisma();
  if (!prisma) return [];
  // Item 8: an approved, earlier or cancelled version is read-only, so nothing is attached to it.
  const version = await prisma.commercialInquiry.findUnique({
    where: { id: inquiryId },
    select: { id: true, versionNo: true, isCurrent: true, status: true, commercialMetadata: true },
  });
  if (version && inquiryWriteLockedReason(version)) return [];
  const lines = await prisma.commercialInquiryLine.findMany({
    where: {
      inquiryId,
      materialNumber: { not: null },
      ...(opts.onlyCustomLines ? { technicalOfficeRequestId: { not: null } } : {}),
    },
    select: { id: true, materialNumber: true, attachments: { where: { kind: 'TECHNICAL_OFFER' }, select: { id: true } } },
  });
  const todo = lines.filter((l) => l.materialNumber && String(l.materialNumber).trim() && l.attachments.length === 0);
  if (!todo.length) return [];
  const { loadTdsSheetForActor } = await import('./tds/tdsService');
  const { prismaTdsServiceDeps } = await import('./tds/tdsServiceDeps');
  const { renderTdsPdfFile, tdsPdfFileName } = await import('./tds/tdsPdfDocument');
  const attached: string[] = [];
  for (const line of todo) {
    try {
      const sheet = await loadTdsSheetForActor({ ...actor, userType: 'internal' } as RequestActor, line.materialNumber as string, prismaTdsServiceDeps);
      const { buffer } = await renderTdsPdfFile(sheet);
      await prisma.commercialInquiryLineAttachment.create({
        data: {
          inquiryLineId: line.id,
          kind: 'TECHNICAL_OFFER',
          fileName: tdsPdfFileName(sheet.materialNumber),
          mimeType: 'application/pdf',
          byteSize: buffer.length,
          content: buffer,
          source: 'SYSTEM_TDS',
          uploadedBy: actor.name || actor.email || actor.id || 'system',
        },
      });
      attached.push(line.materialNumber as string);
    } catch (err) {
      console.warn(`[tds] technical offer not attached for ${line.materialNumber}:`, err instanceof Error ? err.message : err);
    }
  }
  return attached;
}

/** Fire-and-forget variant for request handlers: never fails the caller. */
export function attachMissingLineTdsInBackground(inquiryId: string, actor: RequestActor): void {
  void attachMissingLineTds(inquiryId, actor).catch((err) => console.warn('[tds] automatic attachment skipped', err));
}
