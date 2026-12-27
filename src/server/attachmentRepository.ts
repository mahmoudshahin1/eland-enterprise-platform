import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { RequestActor } from './auth';
import { assertCanProcessTechnicalOffice } from './rbac';
import { assertInquiryVersionWritable } from './inquiryVersionGuard';
import { readStoredFile, writeStoredFile } from './fileStorage';
import {
  ATTACHMENT_SOURCE_APPROVED_CABLE_TDS,
  ATTACHMENT_SOURCE_CABLE_MASTER,
  ATTACHMENT_SOURCE_MANUAL,
  LINE_ATTACHMENT_KIND_TECHNICAL_OFFER,
} from '../domain/inquiryLineAttachments';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

const storageReader = { userType: 'internal', name: 'attachment-reader' } as RequestActor;

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export function attachmentSummary(row: {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  source: string;
  uploadedBy: string | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    kind: row.kind,
    fileName: row.fileName,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    source: row.source,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export function decodeAttachmentContent(contentBase64: string, maxBytes: number = MAX_ATTACHMENT_BYTES): Buffer {
  const raw = (contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
  const content = Buffer.from(raw, 'base64');
  if (!content.length) {
    const err = new Error('Attachment content is empty.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  if (content.length > maxBytes) {
    const err = new Error(`Attachment exceeds ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  return content;
}

export async function listCableMasterAttachments(materialNumber: string) {
  const prisma = requirePrisma();
  const rows = await prisma.cableMasterAttachment.findMany({
    where: { materialNumber },
    orderBy: { kind: 'asc' },
    select: {
      id: true,
      kind: true,
      fileName: true,
      mimeType: true,
      byteSize: true,
      source: true,
      uploadedBy: true,
      createdAt: true,
    },
  });
  return rows.map(attachmentSummary);
}

export async function upsertCableMasterAttachment(
  materialNumber: string,
  input: { kind: string; fileName: string; mimeType?: string; contentBase64: string; source?: string },
  actor: RequestActor
) {
  assertCanProcessTechnicalOffice(actor);
  const prisma = requirePrisma();
  const cable = await prisma.cableMaster.findUnique({ where: { materialNumber } });
  if (!cable) {
    const err = new Error(`Cable ${materialNumber} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  const kind = (input.kind || LINE_ATTACHMENT_KIND_TECHNICAL_OFFER).trim();
  const fileName = (input.fileName || '').trim();
  if (!fileName) {
    const err = new Error('fileName is required.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  const content = decodeAttachmentContent(input.contentBase64);
  const stored = await writeStoredFile(actor, { fileName, mimeType: input.mimeType?.trim() || 'application/octet-stream', content });
  const row = await prisma.cableMasterAttachment.upsert({
    where: { materialNumber_kind: { materialNumber, kind } },
    create: {
      materialNumber,
      kind,
      fileName,
      mimeType: input.mimeType?.trim() || 'application/octet-stream',
      byteSize: content.length,
      content: null,
      storedFileId: stored.id,
      source: input.source?.trim() || ATTACHMENT_SOURCE_MANUAL,
      uploadedBy: actor.name || actor.email || actor.id,
    },
    update: {
      fileName,
      mimeType: input.mimeType?.trim() || 'application/octet-stream',
      byteSize: content.length,
      content: null,
      storedFileId: stored.id,
      source: input.source?.trim() || ATTACHMENT_SOURCE_MANUAL,
      uploadedBy: actor.name || actor.email || actor.id,
    },
  });
  return attachmentSummary(row);
}

export async function getCableMasterAttachmentContent(materialNumber: string, attachmentId: string) {
  const prisma = requirePrisma();
  const row = await prisma.cableMasterAttachment.findFirst({
    where: { id: attachmentId, materialNumber },
  });
  if (!row) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  if (row.storedFileId) return { ...row, content: (await readStoredFile(storageReader, row.storedFileId)).content };
  return row;
}

export async function deleteCableMasterAttachment(
  materialNumber: string,
  attachmentId: string,
  actor: RequestActor
) {
  assertCanProcessTechnicalOffice(actor);
  const prisma = requirePrisma();
  const existing = await prisma.cableMasterAttachment.findFirst({
    where: { id: attachmentId, materialNumber },
  });
  if (!existing) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  await prisma.cableMasterAttachment.delete({ where: { id: attachmentId } });
  return { deleted: true, id: attachmentId };
}

export async function copyCableMasterAttachmentsToLine(
  inquiryLineId: string,
  materialNumber: string,
  actor: { name?: string; email?: string; id?: string }
) {
  const prisma = requirePrisma();
  const defaults = await prisma.cableMasterAttachment.findMany({
    where: { materialNumber },
  });
  if (!defaults.length) return [];

  const created = [];
  for (const master of defaults) {
    const row = await prisma.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId,
        kind: master.kind,
        fileName: master.fileName,
        mimeType: master.mimeType,
        byteSize: master.byteSize,
        content: master.content,
        storedFileId: master.storedFileId,
        source: ATTACHMENT_SOURCE_CABLE_MASTER,
        cableMasterAttachmentId: master.id,
        uploadedBy: actor.name || actor.email || actor.id,
      },
    });
    created.push(attachmentSummary(row));
  }
  return created;
}

export async function copyLineAttachmentsToLine(
  sourceLineId: string,
  targetLineId: string,
  actor: { name?: string; email?: string; id?: string }
) {
  const prisma = requirePrisma();
  const sourceRows = await prisma.commercialInquiryLineAttachment.findMany({
    where: { inquiryLineId: sourceLineId },
    include: { cableTds: { select: { cableVersionId: true, cableMaterialNumber: true } } },
  });
  const target = await prisma.commercialInquiryLine.findUnique({ where: { id: targetLineId }, select: { materialNumber: true, cableVersionId: true } });
  const created = [];
  for (const src of sourceRows) {
    // R13-14.3: an approved TDS goes with the copy only when the copy uses the same cable version.
    if (src.cableTds && (src.cableTds.cableVersionId !== target?.cableVersionId || src.cableTds.cableMaterialNumber !== target?.materialNumber)) continue;
    const row = await prisma.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId: targetLineId,
        kind: src.kind,
        fileName: src.fileName,
        mimeType: src.mimeType,
        byteSize: src.byteSize,
        content: src.content,
        storedFileId: src.storedFileId,
        source: src.source,
        cableMasterAttachmentId: src.cableMasterAttachmentId,
        cableTdsId: src.cableTdsId,
        pageFrom: src.pageFrom,
        pageTo: src.pageTo,
        uploadedBy: actor.name || actor.email || actor.id,
      },
    });
    created.push(attachmentSummary(row));
  }
  return created;
}

export async function listInquiryLineAttachments(inquiryLineId: string) {
  const prisma = requirePrisma();
  const rows = await prisma.commercialInquiryLineAttachment.findMany({
    where: { inquiryLineId },
    orderBy: { kind: 'asc' },
    select: {
      id: true,
      kind: true,
      fileName: true,
      mimeType: true,
      byteSize: true,
      source: true,
      uploadedBy: true,
      createdAt: true,
    },
  });
  return rows.map(attachmentSummary);
}

/** Item 8: a technical-offer file cannot be added to or removed from an approved, earlier or cancelled version. */
async function assertLineVersionWritable(inquiryLineId: string, actor?: RequestActor) {
  const prisma = requirePrisma();
  const line = await prisma.commercialInquiryLine.findUnique({
    where: { id: inquiryLineId },
    select: { inquiry: { select: { id: true, versionNo: true, isCurrent: true, status: true, commercialMetadata: true } } },
  });
  if (line?.inquiry) assertInquiryVersionWritable(line.inquiry, actor);
}

/** `roleChecked`: the caller already decided this actor may write (Costing for an approved Urgent request); the ownership lock below still applies. */
export interface AttachmentWriteOptions {
  roleChecked?: boolean;
}

export async function upsertInquiryLineAttachment(
  inquiryLineId: string,
  input: { kind: string; fileName: string; mimeType?: string; contentBase64: string; source?: string },
  actor: RequestActor,
  options: AttachmentWriteOptions = {}
) {
  if (!options.roleChecked) assertCanProcessTechnicalOffice(actor);
  await assertLineVersionWritable(inquiryLineId, actor);
  const prisma = requirePrisma();
  const kind = (input.kind || LINE_ATTACHMENT_KIND_TECHNICAL_OFFER).trim();
  const fileName = (input.fileName || '').trim();
  if (!fileName) {
    const err = new Error('fileName is required.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  assertSourceMayBeGiven(input.source);
  const content = decodeAttachmentContent(input.contentBase64);
  const stored = await writeStoredFile(actor, { fileName, mimeType: input.mimeType?.trim() || 'application/octet-stream', content });
  const existing = await prisma.commercialInquiryLineAttachment.findFirst({
    where: { inquiryLineId, kind },
  });
  const row = existing
    ? await prisma.commercialInquiryLineAttachment.update({
        where: { id: existing.id },
        data: {
          fileName,
          mimeType: input.mimeType?.trim() || 'application/octet-stream',
          byteSize: content.length,
          content: null,
          storedFileId: stored.id,
          source: input.source?.trim() || ATTACHMENT_SOURCE_MANUAL,
          uploadedBy: actor.name || actor.email || actor.id,
          cableTdsId: null,
        },
      })
    : await prisma.commercialInquiryLineAttachment.create({
        data: {
          inquiryLineId,
          kind,
          fileName,
          mimeType: input.mimeType?.trim() || 'application/octet-stream',
          byteSize: content.length,
          content: null,
          storedFileId: stored.id,
          source: input.source?.trim() || ATTACHMENT_SOURCE_MANUAL,
          uploadedBy: actor.name || actor.email || actor.id,
        },
      });
  await dropApprovedTdsBeside(row);
  return attachmentSummary(row);
}

function assertSourceMayBeGiven(source: string | undefined) {
  if (source?.trim() !== ATTACHMENT_SOURCE_APPROVED_CABLE_TDS) return;
  const err = new Error('That source is kept for the approved TDS of a cable.');
  (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
  throw err;
}

/** R13-14.3: an engineer's upload wins, so no approved TDS stays beside it on the line. */
async function dropApprovedTdsBeside(row: { id: string; inquiryLineId: string; kind: string; source: string }) {
  if (row.kind !== LINE_ATTACHMENT_KIND_TECHNICAL_OFFER || row.source !== ATTACHMENT_SOURCE_MANUAL) return;
  await requirePrisma().commercialInquiryLineAttachment.deleteMany({
    where: { inquiryLineId: row.inquiryLineId, kind: row.kind, source: ATTACHMENT_SOURCE_APPROVED_CABLE_TDS, id: { not: row.id } },
  });
}

/**
 * Stores an uploaded file once and returns a reference several lines can point at (one customer file that
 * holds many cables), so its bytes are not copied onto every line.
 */
export async function storeInquiryLineFile(
  input: { fileName: string; mimeType?: string; contentBase64: string },
  actor: RequestActor,
  options: AttachmentWriteOptions & { maxBytes?: number } = {}
) {
  if (!options.roleChecked) assertCanProcessTechnicalOffice(actor);
  const fileName = (input.fileName || '').trim();
  if (!fileName) {
    const err = new Error('fileName is required.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  const mimeType = input.mimeType?.trim() || 'application/octet-stream';
  const content = decodeAttachmentContent(input.contentBase64, options.maxBytes);
  const stored = await writeStoredFile(actor, { fileName, mimeType, content });
  return { storedFileId: stored.id, fileName, mimeType, byteSize: content.length };
}

/** A line attachment that points at a file already stored (see storeInquiryLineFile); replaces the line's file of that kind. */
export async function attachStoredFileToInquiryLine(
  inquiryLineId: string,
  input: { kind: string; storedFileId: string; fileName: string; mimeType: string; byteSize: number; source?: string },
  actor: RequestActor,
  options: AttachmentWriteOptions = {}
) {
  if (!options.roleChecked) assertCanProcessTechnicalOffice(actor);
  assertSourceMayBeGiven(input.source);
  await assertLineVersionWritable(inquiryLineId, actor);
  const prisma = requirePrisma();
  const data = {
    fileName: input.fileName,
    mimeType: input.mimeType,
    byteSize: input.byteSize,
    content: null,
    storedFileId: input.storedFileId,
    source: input.source?.trim() || ATTACHMENT_SOURCE_MANUAL,
    uploadedBy: actor.name || actor.email || actor.id,
    cableTdsId: null,
  };
  const existing = await prisma.commercialInquiryLineAttachment.findFirst({ where: { inquiryLineId, kind: input.kind } });
  const row = existing
    ? await prisma.commercialInquiryLineAttachment.update({ where: { id: existing.id }, data })
    : await prisma.commercialInquiryLineAttachment.create({ data: { inquiryLineId, kind: input.kind, ...data } });
  await dropApprovedTdsBeside(row);
  return attachmentSummary(row);
}

/**
 * `kindFilter.only`, when given, confines the read to that exact attachment kind (the Costing Technical Sheet
 * route's own file, say); `kindFilter.exclude` instead refuses one named kind and allows every other (the Technical
 * Offer / design-file routes, which must never read a Costing Technical Sheet). Either way, a row that fails the
 * filter reads as not found (404), the same as one that does not exist at all.
 */
export async function getInquiryLineAttachmentContent(
  inquiryLineId: string,
  attachmentId: string,
  kindFilter?: { only?: string; exclude?: string }
) {
  const prisma = requirePrisma();
  const row = await prisma.commercialInquiryLineAttachment.findFirst({
    where: { id: attachmentId, inquiryLineId, ...(kindFilter?.only ? { kind: kindFilter.only } : {}) },
  });
  if (!row || (kindFilter?.exclude && row.kind === kindFilter.exclude)) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  if (row.storedFileId) return { ...row, content: (await readStoredFile(storageReader, row.storedFileId)).content };
  return row;
}

/** `expectedKind`, when given, confines the write to that exact attachment kind (see getInquiryLineAttachmentContent). */
export async function deleteInquiryLineAttachment(
  inquiryLineId: string,
  attachmentId: string,
  actor: RequestActor,
  expectedKind?: string,
  options: AttachmentWriteOptions = {}
) {
  if (!options.roleChecked) assertCanProcessTechnicalOffice(actor);
  await assertLineVersionWritable(inquiryLineId, actor);
  const prisma = requirePrisma();
  const existing = await prisma.commercialInquiryLineAttachment.findFirst({
    where: { id: attachmentId, inquiryLineId, ...(expectedKind ? { kind: expectedKind } : {}) },
  });
  if (!existing) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  await prisma.commercialInquiryLineAttachment.delete({ where: { id: attachmentId } });
  return { deleted: true, id: attachmentId };
}

export async function linesMissingTechnicalOffer(inquiryId: string): Promise<number[]> {
  const prisma = requirePrisma();
  const lines = await prisma.commercialInquiryLine.findMany({
    where: { inquiryId },
    include: { attachments: { select: { kind: true } } },
    orderBy: { lineNumber: 'asc' },
  });
  return lines
    .filter(
      (line) =>
        // A custom cable still waiting for the Technical Office has no cable (and so no technical offer) yet;
        // it must not hold back the catalog lines of a mixed inquiry.
        !(line.technicalOfficeRequestId && !line.materialNumber) &&
        !line.attachments.some((a) => a.kind === LINE_ATTACHMENT_KIND_TECHNICAL_OFFER)
    )
    .map((l) => l.lineNumber);
}
