import type { RequestActor } from './auth';
import { inquiryWriteLockedReason } from '../domain/inquiryVersioning';
import { approvedTdsOfLines, attachApprovedLineTds, takesApprovedTds } from './approvedLineTds';

/**
 * rc7: the Cable Master TDS of a released cable IS the technical offer of its inquiry line.
 * Every line with a Cable Master material number and no TECHNICAL_OFFER attachment gets the generated TDS PDF
 * attached (source SYSTEM_TDS). Never replaces a manual upload; a cable whose TDS cannot be built is skipped.
 * R13-14.3: on a Sales quotation a line whose cable version has an approved TDS gets that file instead (approvedLineTds.ts), never the
 * generated one. A customer's own (Eland / VIP) inquiry is as before.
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
  const attached: string[] = await attachApprovedLineTds(inquiryId, actor, opts);
  const lines = await prisma.commercialInquiryLine.findMany({
    where: {
      inquiryId,
      materialNumber: { not: null },
      ...(opts.onlyCustomLines ? { technicalOfficeRequestId: { not: null } } : {}),
    },
    select: { id: true, materialNumber: true, cableVersionId: true, attachments: { where: { kind: 'TECHNICAL_OFFER' }, select: { id: true } } },
  });
  const bare = lines.filter((l) => l.materialNumber && String(l.materialNumber).trim() && l.attachments.length === 0);
  const approved = (await takesApprovedTds(prisma, inquiryId)) ? await approvedTdsOfLines(prisma, bare) : null;
  const todo = bare.filter((l) => !approved?.get(l.id)?.tds);
  if (!todo.length) return attached;
  const { loadTdsSheetForActor } = await import('./tds/tdsService');
  const { prismaTdsServiceDeps } = await import('./tds/tdsServiceDeps');
  const { renderTdsPdfFile, tdsPdfFileName } = await import('./tds/tdsPdfDocument');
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
