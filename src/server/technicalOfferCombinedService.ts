/**
 * R13-5: one combined Technical Offer PDF for several cables.
 *
 * The Technical Office (or Costing, for an approved Urgent request) uploads one PDF (by its magic bytes, at most 25 MB).
 * It is stored once and linked as the TECHNICAL_OFFER of each chosen cable with that cable's pages (default two pages
 * per cable in line order, editable before saving). A per-line upload still replaces one cable's file. Release and
 * Issue read the links through the same coverage function as any other technical offer.
 */

import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { QuotationFlowError } from './quotationFlowService';
import { assertWritable, getTechnicalOfficeQuotation, recordTechnicalActivity, requireContentViewer } from './quotationFlowTechnicalRepository';
import { precheckTechnicalOfferRole, requireTechnicalOfferWriter } from './technicalOfferAccess';
import { decodeAttachmentContent } from './attachmentRepository';
import { writeStoredFile } from './fileStorage';
import { LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, ATTACHMENT_SOURCE_APPROVED_CABLE_TDS, ATTACHMENT_SOURCE_MANUAL } from '../domain/inquiryLineAttachments';
import { COMBINED_OFFER_MAX_BYTES, defaultPageRanges, isPdf, pdfPageCount, rangeViolation, type PageRange } from '../domain/urgentRequest';

export interface CombinedOfferLineChoice {
  lineId: string;
  from?: number;
  to?: number;
}

export interface CombinedOfferPlan {
  pageCount: number | null;
  ranges: PageRange[];
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

function fail(message: string, code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'NOT_FOUND' = 'VALIDATION_FAILED'): never {
  throw new QuotationFlowError(message, code);
}

async function loadTarget(inquiryId: string) {
  const inquiry = await prismaOrThrow().commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      inquiryNumber: true,
      isCurrent: true,
      status: true,
      commercialMetadata: true,
      lines: { orderBy: { lineNumber: 'asc' }, select: { id: true, lineNumber: true, materialNumber: true, technicalOfficeRequestId: true } },
    },
  });
  if (!inquiry) fail('The quotation was not found.', 'NOT_FOUND');
  return inquiry;
}

/** The PDF itself: bytes, magic check, size. Nothing is stored here. */
function readPdf(body: Record<string, unknown>): { fileName: string; content: Buffer } {
  const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
  if (!fileName) fail('Choose the PDF file.');
  let content: Buffer;
  try {
    content = decodeAttachmentContent(String(body.contentBase64 || ''), COMBINED_OFFER_MAX_BYTES);
  } catch (err) {
    fail(err instanceof Error && /exceeds/.test(err.message) ? 'The PDF is larger than 25 MB.' : 'The PDF is empty.');
  }
  // By content, not by name or declared type.
  if (!isPdf(content)) fail('Only a PDF file can be used for the combined technical offer.');
  return { fileName, content };
}

/** The cables a combined offer can cover: every line except a custom cable still waiting for the Technical Office. */
function coverable(lines: Array<{ id: string; lineNumber: number; materialNumber: string | null; technicalOfficeRequestId: string | null }>) {
  return lines.filter((l) => !(l.technicalOfficeRequestId && !l.materialNumber));
}

function planRanges(
  lines: Array<{ id: string; lineNumber: number }>,
  choices: CombinedOfferLineChoice[] | undefined,
  pageCount: number
): PageRange[] {
  const chosen: CombinedOfferLineChoice[] = choices && choices.length > 0 ? choices : lines.map((l) => ({ lineId: l.id }));
  const known = new Map(lines.map((l) => [l.id, l]));
  for (const c of chosen) if (!known.has(c.lineId)) fail('A chosen cable is not on this quotation.');
  const defaults = defaultPageRanges(chosen.map((c) => ({ lineId: c.lineId, lineNumber: known.get(c.lineId)!.lineNumber })), pageCount);
  return defaults.map((d) => {
    const choice = chosen.find((c) => c.lineId === d.lineId)!;
    const edited = choice.from !== undefined && choice.to !== undefined;
    return edited ? { ...d, from: Number(choice.from), to: Number(choice.to) } : d;
  });
}

/** What the screen proposes before saving: the PDF's page count and the default ranges; nothing is stored. */
export async function previewCombinedTechnicalOffer(inquiryId: string, body: Record<string, unknown>, actor: RequestActor): Promise<CombinedOfferPlan> {
  precheckTechnicalOfferRole(actor);
  const inquiry = await loadTarget(inquiryId);
  await requireTechnicalOfferWriter(actor, inquiry.id);
  assertWritable(inquiry, actor);
  const { content } = readPdf(body);
  const pageCount = pdfPageCount(content);
  return { pageCount: pageCount > 0 ? pageCount : null, ranges: planRanges(coverable(inquiry.lines), undefined, pageCount) };
}

export async function uploadCombinedTechnicalOffer(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  precheckTechnicalOfferRole(actor);
  const inquiry = await loadTarget(inquiryId);
  const writer = await requireTechnicalOfferWriter(actor, inquiry.id);
  assertWritable(inquiry, actor);
  const { fileName, content } = readPdf(body);
  const lines = coverable(inquiry.lines);
  if (lines.length === 0) fail('This quotation has no cables to attach the technical offer to.');
  const choices = Array.isArray(body.lines) ? (body.lines as CombinedOfferLineChoice[]) : undefined;
  const pageCount = pdfPageCount(content);
  const ranges = planRanges(lines, choices, pageCount);
  const violation = rangeViolation(ranges, pageCount);
  if (violation) fail(violation);

  const prisma = prismaOrThrow();
  // Stored once; every chosen cable points at it.
  const stored = await writeStoredFile(actor, { fileName, mimeType: 'application/pdf', content });
  const by = actor.name || actor.email || actor.id || null;
  await prisma.$transaction(async (tx) => {
    for (const r of ranges) {
      const data = {
        fileName,
        mimeType: 'application/pdf',
        byteSize: content.length,
        content: null,
        storedFileId: stored.id,
        source: ATTACHMENT_SOURCE_MANUAL,
        uploadedBy: by,
        pageFrom: r.from,
        pageTo: r.to,
        cableTdsId: null,
      };
      // The upload wins over an approved TDS already on the line.
      await tx.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLineId: r.lineId, kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: ATTACHMENT_SOURCE_APPROVED_CABLE_TDS } });
      const existing = await tx.commercialInquiryLineAttachment.findFirst({ where: { inquiryLineId: r.lineId, kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } });
      if (existing) await tx.commercialInquiryLineAttachment.update({ where: { id: existing.id }, data });
      else await tx.commercialInquiryLineAttachment.create({ data: { inquiryLineId: r.lineId, kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, ...data } });
    }
  });
  await recordTechnicalActivity(
    inquiry.id,
    actor,
    'TDS_UPLOADED',
    `Combined technical offer ${fileName} linked to line ${ranges.map((r) => `${r.lineNumber} (pages ${r.from}-${r.to})`).join(', ')}${writer === 'COSTING_FOR_URGENT' ? ' by Costing (Urgent)' : ''}.`
  );
  return getTechnicalOfficeQuotation(inquiry.id, actor);
}

export interface CombinedOfferInfo {
  fileName: string;
  byteSize: number;
  uploadedBy: string | null;
  createdAt: string;
  lines: Array<{ lineNumber: number; pageFrom: number | null; pageTo: number | null }>;
  /** Any one of the links: the download reads the stored file through it. */
  attachmentId: string;
  lineId: string;
}

/**
 * The combined technical offer of a version: the stored file linked to more than one cable. Null when there is none.
 * Read by the Technical Office, Costing and Sales pages (who already read the technical offers of the lines).
 */
export async function findCombinedTechnicalOffer(inquiryId: string): Promise<CombinedOfferInfo | null> {
  const rows = await prismaOrThrow().commercialInquiryLineAttachment.findMany({
    // Uploads only: lines of one cable share its approved TDS file, which is not a combined offer.
    where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: ATTACHMENT_SOURCE_MANUAL, storedFileId: { not: null }, inquiryLine: { inquiryId } },
    orderBy: { inquiryLine: { lineNumber: 'asc' } },
    include: { inquiryLine: { select: { lineNumber: true } } },
  });
  const byFile = new Map<string, typeof rows>();
  for (const r of rows) byFile.set(r.storedFileId!, [...(byFile.get(r.storedFileId!) ?? []), r]);
  const shared = [...byFile.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length)[0];
  if (!shared) return null;
  const first = shared[0];
  return {
    fileName: first.fileName,
    byteSize: first.byteSize,
    uploadedBy: first.uploadedBy,
    createdAt: first.createdAt.toISOString(),
    lines: shared.map((r) => ({ lineNumber: r.inquiryLine.lineNumber, pageFrom: r.pageFrom, pageTo: r.pageTo })),
    attachmentId: first.id,
    lineId: first.inquiryLineId,
  };
}


/** The combined offer of the quotation (null when there is none), for the pages that already read its technical offers. */
export async function getCombinedTechnicalOffer(inquiryId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  const inquiry = await loadTarget(inquiryId);
  return { combined: await findCombinedTechnicalOffer(inquiry.id) };
}
