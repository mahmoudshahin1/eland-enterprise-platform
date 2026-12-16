/**
 * The Technical Office view of a quotation version: cables, cutting lengths, drums and the technical
 * offer files, with no prices, cost or commercial terms. Changes go through the same repository
 * functions Sales uses, so the version lock (only the engineer holding it may change it) applies.
 */

import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { flowActorRoles, flowWriteLockedReason, readFlowLockMeta } from '../domain/quotationFlow';
import { LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../domain/inquiryLineAttachments';
import {
  addInquiryLine,
  autoOptimizeInquiryLineDrumSchedule,
  deleteInquiryLine,
  getInquiryAttachmentContent,
  listInquiryAttachments,
  updateInquiryLine,
} from './commercialRepository';
import {
  deleteInquiryLineAttachment,
  getInquiryLineAttachmentContent,
  upsertInquiryLineAttachment,
} from './attachmentRepository';
import { QuotationFlowError } from './quotationFlowService';
import { cableSearchWhere } from './masterDataRepository';
import { cableVisibilityWhere } from '../domain/cableVisibility';
import type { Prisma } from '@prisma/client';
import { lookupAdverseCable, adverseCableSourceEnabled } from './integrations/adverseCableSource';
import type { UpdateInquiryLineInput } from '../domain/commercialDomain';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');
  return prisma;
}

function requireViewer(actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer') throw new QuotationFlowError('Customers cannot open the Technical Office view.', 'FORBIDDEN');
  const roles = flowActorRoles(actor);
  if (!(roles.technicalOffice || roles.procurement || roles.costing || roles.planning || roles.sales)) {
    throw new QuotationFlowError('Your role does not take part in the quotation path.', 'FORBIDDEN');
  }
  return roles;
}

function requireEngineer(actor: RequestActor) {
  const roles = requireViewer(actor);
  if (!roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office changes the technical side of a quotation.', 'FORBIDDEN');
  return roles;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function loadInquiryForTechnical(inquiryId: string) {
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      inquiryNumber: true,
      versionNo: true,
      isCurrent: true,
      customerName: true,
      projectName: true,
      customerReference: true,
      requestedDeliveryDate: true,
      marketRegion: true,
      priority: true,
      commercialMetadata: true,
      lines: {
        orderBy: { lineNumber: 'asc' },
        select: {
          id: true,
          lineNumber: true,
          materialNumber: true,
          itemCode: true,
          customerCode: true,
          cableDescription: true,
          description2: true,
          requestedQuantity: true,
          quantityUom: true,
          requestedLengthMeters: true,
          cuttingLengthMeters: true,
          drumType: true,
          cableTolerancePercent: true,
          drumSchedule: true,
          notes: true,
          attachments: {
            where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER },
            select: { id: true, fileName: true, mimeType: true, byteSize: true, source: true, uploadedBy: true, updatedAt: true },
          },
        },
      },
    },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  return inquiry;
}

/** The technical view: no price, cost, currency, payment or delivery terms. */
export async function getTechnicalOfficeQuotation(inquiryId: string, actor: RequestActor) {
  requireViewer(actor);
  const prisma = prismaOrThrow();
  const inquiry = await loadInquiryForTechnical(inquiryId);
  const materialNumbers = [...new Set(inquiry.lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const cables = materialNumbers.length
    ? await prisma.cableMaster.findMany({
        where: { materialNumber: { in: materialNumbers } },
        select: {
          materialNumber: true,
          itemCode: true,
          description: true,
          voltage: true,
          conductor: true,
          conductorSize: true,
          cores: true,
          coreColour: true,
          sheathColour: true,
          diameter: true,
          weight: true,
        },
      })
    : [];
  const byMaterial = new Map(cables.map((c) => [c.materialNumber, c]));
  const lock = readFlowLockMeta(inquiry.commercialMetadata, inquiry.id);
  const lockedReason = inquiry.isCurrent ? flowWriteLockedReason(lock, actor) : 'This is an earlier version and is read-only.';
  return {
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    versionNo: inquiry.versionNo,
    isCurrent: inquiry.isCurrent,
    customerName: inquiry.customerName,
    projectName: inquiry.projectName,
    customerReference: inquiry.customerReference,
    requestedDeliveryDate: inquiry.requestedDeliveryDate,
    marketRegion: inquiry.marketRegion,
    priority: inquiry.priority,
    canEdit: lockedReason === null,
    lockedReason,
    adverseConnected: adverseCableSourceEnabled(),
    lines: inquiry.lines.map((l) => {
      const cable = l.materialNumber ? byMaterial.get(l.materialNumber) : undefined;
      const engineerFile = l.attachments.find((a) => a.source === 'MANUAL_UPLOAD') ?? null;
      return {
        id: l.id,
        lineNumber: l.lineNumber,
        materialNumber: l.materialNumber,
        itemCode: l.itemCode || cable?.itemCode || null,
        customerCode: l.customerCode,
        description: l.cableDescription,
        description2: l.description2,
        voltage: cable?.voltage ?? null,
        conductorMaterial: cable?.conductor ?? null,
        size: cable?.conductorSize ?? null,
        cores: cable?.cores ?? null,
        colorCoding: [cable?.coreColour, cable?.sheathColour].filter(Boolean).join(' / ') || null,
        diameterMm: num(cable?.diameter),
        weightKgPerKm: num(cable?.weight),
        requestedQuantity: num(l.requestedQuantity),
        quantityUom: l.quantityUom,
        requestedLengthMeters: num(l.requestedLengthMeters),
        cuttingLengthMeters: num(l.cuttingLengthMeters),
        drumType: l.drumType,
        cableTolerancePercent: num(l.cableTolerancePercent),
        drumSchedule: l.drumSchedule,
        notes: l.notes,
        technicalOffer: engineerFile,
      };
    }),
  };
}

async function assertLineOfInquiry(inquiryId: string, lineId: string) {
  const prisma = prismaOrThrow();
  const line = await prisma.commercialInquiryLine.findFirst({
    where: { id: lineId, inquiry: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] } },
    select: { id: true, inquiryId: true, inquiry: { select: { id: true, isCurrent: true, commercialMetadata: true } } },
  });
  if (!line) throw new QuotationFlowError('That cable line is not on this quotation.', 'NOT_FOUND');
  return line;
}

function assertWritable(inquiry: { id: string; isCurrent: boolean; commercialMetadata: unknown }, actor: RequestActor) {
  if (!inquiry.isCurrent) throw new QuotationFlowError('This is an earlier version and is read-only.', 'INVALID_STATE');
  const reason = flowWriteLockedReason(readFlowLockMeta(inquiry.commercialMetadata, inquiry.id), actor);
  if (reason) throw new QuotationFlowError(reason, 'INVALID_STATE');
  if (!readFlowLockMeta(inquiry.commercialMetadata, inquiry.id)) {
    throw new QuotationFlowError('This quotation was not sent to the Technical Office.', 'INVALID_STATE');
  }
}

/** Fields the Technical Office may change on a line. Prices and costing fields are not among them. */
export function technicalLinePatch(body: Record<string, unknown>): { patch: UpdateInquiryLineInput; description2?: string | null } {
  const patch: UpdateInquiryLineInput = {};
  if (body.requestedLengthMeters !== undefined) patch.requestedLengthMeters = Number(body.requestedLengthMeters);
  if (body.requestedQuantity !== undefined) patch.requestedQuantity = Number(body.requestedQuantity);
  if (body.cuttingLengthMeters !== undefined) patch.cuttingLengthMeters = Number(body.cuttingLengthMeters);
  if (body.drumType !== undefined) patch.drumType = String(body.drumType);
  if (body.cableTolerancePercent !== undefined) patch.cableTolerancePercent = body.cableTolerancePercent === null ? null : Number(body.cableTolerancePercent);
  if (body.drumSchedule !== undefined) patch.drumSchedule = (body.drumSchedule ?? null) as UpdateInquiryLineInput['drumSchedule'];
  if (body.notes !== undefined) patch.notes = String(body.notes ?? '');
  for (const [k, v] of Object.entries(patch)) {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new QuotationFlowError(`${k} must be a number.`, 'VALIDATION_FAILED');
  }
  const result: { patch: UpdateInquiryLineInput; description2?: string | null } = { patch };
  if (body.description2 !== undefined) {
    const text = body.description2 === null ? null : String(body.description2).trim().slice(0, 500);
    result.description2 = text || null;
  }
  return result;
}

export async function updateTechnicalOfficeLine(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const { patch, description2 } = technicalLinePatch(body);
  if (Object.keys(patch).length > 0) await updateInquiryLine(line.inquiryId, lineId, patch, actor);
  if (description2 !== undefined) {
    await prismaOrThrow().commercialInquiryLine.update({ where: { id: lineId }, data: { description2 } });
  }
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function addTechnicalOfficeLine(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, isCurrent: true, commercialMetadata: true, customerMasterId: true },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  assertWritable(inquiry, actor);
  const materialNumber = typeof body.materialNumber === 'string' ? body.materialNumber.trim() : '';
  // Only an active cable this quotation's customer may see: shared, or that customer's own.
  const visibility = cableVisibilityWhere(inquiry.customerMasterId ? [inquiry.customerMasterId] : []);
  const cable = materialNumber
    ? await prisma.cableMaster.findFirst({
        where: { AND: [{ materialNumber, status: 'ACTIVE' }, ...(visibility ? [visibility as Prisma.CableMasterWhereInput] : [])] },
        select: { id: true },
      })
    : null;
  if (!cable) throw new QuotationFlowError('Choose a cable from the Cable Master.', 'VALIDATION_FAILED');
  const length = Number(body.requestedLengthMeters ?? 1000);
  if (!Number.isFinite(length) || length <= 0) throw new QuotationFlowError('The required length must be more than zero.', 'VALIDATION_FAILED');
  await addInquiryLine(inquiry.id, { materialNumber, requestedLengthMeters: length, requestedQuantity: 1 }, actor);
  return getTechnicalOfficeQuotation(inquiry.id, actor);
}

export async function deleteTechnicalOfficeLine(inquiryId: string, lineId: string, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await deleteInquiryLine(line.inquiryId, lineId, actor);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

/** Recalculate: works out the drums for the line only when the engineer asks (never on open). */
export async function recalculateTechnicalOfficeLine(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await autoOptimizeInquiryLineDrumSchedule(line.inquiryId, lineId, { totalLengthM: body.totalLengthM, cableTolerancePercent: body.cableTolerancePercent }, actor);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function uploadTechnicalOffer(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await upsertInquiryLineAttachment(
    lineId,
    {
      kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER,
      fileName: String(body.fileName || ''),
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
      contentBase64: String(body.contentBase64 || ''),
      source: 'MANUAL_UPLOAD',
    },
    actor
  );
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function removeTechnicalOffer(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await deleteInquiryLineAttachment(lineId, attachmentId, actor);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function readTechnicalOffer(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  requireViewer(actor);
  await assertLineOfInquiry(inquiryId, lineId);
  return getInquiryLineAttachmentContent(lineId, attachmentId);
}

/** The files Sales attached (the customer's request), read-only for the Technical Office. */
export async function listQuotationFiles(inquiryId: string, actor: RequestActor) {
  requireViewer(actor);
  return listInquiryAttachments(inquiryId, actor);
}

export async function readQuotationFile(inquiryId: string, attachmentId: string, actor: RequestActor) {
  requireViewer(actor);
  return getInquiryAttachmentContent(inquiryId, attachmentId, actor);
}

/** Cable search for Add Cable: technical fields only. */
export async function searchTechnicalCables(search: unknown, actor: RequestActor) {
  requireEngineer(actor);
  const text = typeof search === 'string' ? search.trim() : '';
  if (text.length < 2) return { cables: [], adverse: { status: adverseCableSourceEnabled() ? 'ready' : 'not_connected' } };
  const prisma = prismaOrThrow();
  const rows = await prisma.cableMaster.findMany({
    // The catalog's own filter: active, GLOBAL cables only (no customer's private cables), test cables left out.
    where: cableSearchWhere({ q: text, customerMasterIds: [] }),
    take: 20,
    orderBy: { materialNumber: 'asc' },
    select: { materialNumber: true, itemCode: true, description: true, voltage: true, conductor: true, conductorSize: true, cores: true, diameter: true, weight: true },
  });
  const adverse = await lookupAdverseCable(text);
  return {
    cables: rows.map((r) => ({ ...r, diameter: num(r.diameter), weight: num(r.weight) })),
    adverse: { status: adverse.status === 'not_connected' ? 'not_connected' : adverse.status },
  };
}
