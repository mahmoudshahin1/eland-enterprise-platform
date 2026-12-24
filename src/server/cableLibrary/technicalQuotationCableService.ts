/**
 * The cable library on a Technical Office quotation: Rematch all / Rematch one cable, the cable history,
 * the specs of a custom cable, "Use this" from a rematch, and adding many cables at once from an uploaded file.
 * The version lock and the roles are the quotation page's own (only the engineer holding it changes it).
 */
import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { updateInquiryLine } from '../commercialRepository';
import {
  addTechnicalOfficeLineTo,
  assertLineOfInquiry,
  assertWritable,
  getTechnicalOfficeQuotation,
  loadWritableInquiry,
  recordTechnicalActivity,
  requireEngineer,
  type StoredDesignFileRef,
} from '../quotationFlowTechnicalRepository';
import { storeInquiryLineFile } from '../attachmentRepository';
import { cleanCableParams, describeCableParams, readCableParameters, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { readLineCableSpec, writeLineCableSpec } from '../../domain/cableLibrary/lineCableSpec';
import { CABLE_SOURCE_LABEL, type CableLibrarySourceKind } from '../../domain/cableLibrary/cableRematch';
import { CABLE_MASTER_SELECT, cableMasterParams, loadCableLibrary, type CableLibraryContext } from './cableLibraryRepository';
import { matchAgainst, type CableMatchResult } from './cableRematchService';
import { recomputeCableMatch } from './matchRecompute';
import { assertCanUseCableLibrary } from './cableLibraryAccess';
import { CABLE_DOCUMENT_MAX_FILES } from './cableDocumentReader';
import { CABLE_UPLOAD_MAX_CABLES, tooManyCablesMessage } from '../../domain/cableLibrary/cableDocumentSplit';
import { removedTdsWords, removeTdsOfPreviousCable } from '../lineTdsOnCableChange';

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

/**
 * The quotation's customer (for its own cables) and every version of it (left out of its own history).
 * `approvedCableMasterOnly` for the Technical Office quotation's own actions (rematch, Use this, Add cable): a
 * Cable Master cable waiting for approval or rejected is not offered there. The VIP build page, which reads
 * the library for a VIP inquiry, leaves it off.
 */
export async function quotationLibraryContext(
  inquiryId: string,
  opts: { approvedCableMasterOnly?: boolean } = {}
): Promise<CableLibraryContext & { inquiryId: string }> {
  const inquiry = await db().commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, inquiryGroupKey: true, customerMasterId: true },
  });
  if (!inquiry) throw issue('NOT_FOUND', `Quotation ${inquiryId} was not found.`);
  const versions = inquiry.inquiryGroupKey
    ? await db().commercialInquiry.findMany({ where: { inquiryGroupKey: inquiry.inquiryGroupKey }, select: { id: true } })
    : [{ id: inquiry.id }];
  return {
    inquiryId: inquiry.id,
    customerMasterIds: inquiry.customerMasterId ? [inquiry.customerMasterId] : [],
    excludeInquiryIds: versions.map((v) => v.id),
    ...(opts.approvedCableMasterOnly ? { approvedCableMasterOnly: true } : {}),
  };
}

export interface QuotationLineMatch extends CableMatchResult {
  lineId: string;
  lineNumber: number;
  description: string;
  materialNumber: string | null;
  params: CableParams;
}

/**
 * Rematch all cables of the quotation, or one cable (`lineId`). Reading only, but the history names other
 * customers, quotations and requests, so only the Technical Office may look.
 */
export async function rematchQuotationCables(inquiryId: string, lineId: string | null, actor: RequestActor): Promise<{ lines: QuotationLineMatch[] }> {
  assertCanUseCableLibrary(actor);
  const ctx = await quotationLibraryContext(inquiryId, { approvedCableMasterOnly: true });
  const lines = await db().commercialInquiryLine.findMany({
    where: { inquiryId: ctx.inquiryId, ...(lineId ? { id: lineId } : {}) },
    orderBy: { lineNumber: 'asc' },
    select: { id: true, lineNumber: true, materialNumber: true, cableDescription: true, configurationPayload: true },
  });
  if (lineId && lines.length === 0) throw issue('NOT_FOUND', 'That cable line is not on this quotation.');
  const materials = lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m));
  const masters = materials.length
    ? await db().cableMaster.findMany({
        where: { materialNumber: { in: materials } },
        select: CABLE_MASTER_SELECT,
      })
    : [];
  const masterParams = new Map(masters.map((m) => [m.materialNumber, cableMasterParams(m)]));
  const library = await loadCableLibrary(ctx);
  return {
    lines: lines.map((l) => {
      const params = cleanCableParams({
        ...readCableParameters(l.cableDescription),
        ...(l.materialNumber ? masterParams.get(l.materialNumber) ?? {} : {}),
        ...(readLineCableSpec(l.configurationPayload)?.params ?? {}),
      });
      // A Cable Master cable is not offered back to itself.
      const others = l.materialNumber ? library.filter((c) => !(c.source === 'CABLE_MASTER' && c.materialNumber === l.materialNumber)) : library;
      return {
        lineId: l.id,
        lineNumber: l.lineNumber,
        description: l.cableDescription,
        materialNumber: l.materialNumber,
        params,
        ...matchAgainst({ materialNumber: l.materialNumber, params }, others),
      };
    }),
  };
}

/**
 * The engineer edits a custom cable's specs; diameter and weight then feed the drum suggestion. A Cable Master
 * line keeps the Cable Master's construction: only its colour coding is kept from what is sent.
 */
export async function saveQuotationLineSpec(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const sent = cleanCableParams(body.params);
  const params = line.materialNumber ? cleanCableParams({ colour: sent.colour }) : sent;
  const payload = writeSpecParams(line.configurationPayload, params, actor);
  const patch: { configurationPayload: Prisma.InputJsonValue; cableTolerancePercent?: number | null } = { configurationPayload: payload as Prisma.InputJsonValue };
  if (body.tolerancePercent !== undefined) {
    const n = body.tolerancePercent === null || body.tolerancePercent === '' ? null : Number(body.tolerancePercent);
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 100)) throw issue('VALIDATION_FAILED', 'The tolerance must be a number from 0 to 100 %.');
    patch.cableTolerancePercent = n;
  }
  await updateInquiryLine(line.inquiryId, lineId, patch as never, actor);
  await recordTechnicalActivity(line.inquiryId, actor, 'LINE_CHANGED', `Line ${line.lineNumber}: cable specs saved (${describeCableParams(params) || params.colour || 'cleared'}).`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

/** The line's spec with new parameters; where the specs came from (file, match) is kept. */
function writeSpecParams(configurationPayload: unknown, params: CableParams, actor: RequestActor) {
  const current = readLineCableSpec(configurationPayload);
  return writeLineCableSpec(configurationPayload, {
    params,
    origin: current?.origin === 'DESIGN_FILE' || current?.origin === 'MATCH' ? current.origin : 'MANUAL',
    fileName: current?.fileName ?? null,
    matchedFrom: current?.matchedFrom ?? null,
    updatedBy: actor.name || actor.email || null,
  });
}

/**
 * The colour coding of one line (item 11), for a Cable Master cable or a custom one: kept in the line's spec,
 * every other spec value unchanged. An empty value clears it, and a Cable Master line shows the Cable
 * Master's colours again. Only the engineer holding the quotation, while the version is writable.
 */
export async function saveQuotationLineColour(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const colour = typeof body.colour === 'string' ? body.colour.replace(/\s+/g, ' ').trim() : '';
  if (colour.length > 60) throw issue('VALIDATION_FAILED', 'Keep the colour coding under 60 characters.');
  const current = readLineCableSpec(line.configurationPayload);
  const params: CableParams = { ...(current?.params ?? {}) };
  delete params.colour;
  if (colour) params.colour = colour;
  const payload = writeSpecParams(line.configurationPayload, params, actor);
  await updateInquiryLine(line.inquiryId, lineId, { configurationPayload: payload as never }, actor);
  await recordTechnicalActivity(line.inquiryId, actor, 'LINE_CHANGED', `Line ${line.lineNumber}: colour coding ${colour ? `set to ${colour}` : 'cleared'}.`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

/**
 * "Use this" from a rematch. A Cable Master cable replaces the line's cable (its length, drums tolerance and
 * files stay); any other cable (C2 library, an earlier quotation or VIP request) gives its specs to the line.
 */
export async function useCableMatchOnLine(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const source = String(body.source || '') as CableLibrarySourceKind;
  const id = String(body.id || '');
  if (!CABLE_SOURCE_LABEL[source] || !id) throw issue('VALIDATION_FAILED', 'Choose a cable from the rematch result.');
  const ctx = await quotationLibraryContext(inquiryId, { approvedCableMasterOnly: true });
  // The cable is looked up with the quotation's rules and the match is worked out here again: the browser's numbers are not used.
  const requested = { ...readCableParameters(line.cableDescription), ...(readLineCableSpec(line.configurationPayload)?.params ?? {}) };
  const { cable: picked, view } = await recomputeCableMatch({ source, id }, { text: line.cableDescription, materialNumber: line.materialNumber }, ctx, requested);
  const materialNumber = source === 'CABLE_MASTER' ? picked.materialNumber : null;
  if (materialNumber) {
    await updateInquiryLine(line.inquiryId, lineId, { materialNumber, cableDescription: picked.description }, actor);
    await db().commercialInquiryLine.update({ where: { id: lineId }, data: { cableAuthorityStatus: 'EXISTING_CABLE', status: 'CABLE_VALIDATED' } });
    await recordTechnicalActivity(line.inquiryId, actor, 'CABLE_MATCHED', `Line ${line.lineNumber}: Cable Master cable ${materialNumber} used (rematch).`);
  } else {
    const payload = writeLineCableSpec(line.configurationPayload, {
      params: picked.params,
      origin: 'MATCH',
      matchedFrom: { source, id, reference: picked.reference ?? null, matchPercent: view.matchPercent },
      updatedBy: actor.name || actor.email || null,
    });
    await updateInquiryLine(line.inquiryId, lineId, { configurationPayload: payload as never }, actor);
    // A line without a Cable Master number is the cable its text and specs describe: other specs are another cable (the colour coding is not).
    const cableOf = (params: CableParams | undefined) => ({ ...params, colour: undefined });
    const sameSpecs = [requested, readLineCableSpec(line.configurationPayload)?.params].some((now) => isDeepStrictEqual(cableOf(now), cableOf(picked.params)));
    const removedTds = line.materialNumber || sameSpecs ? [] : await db().$transaction((tx) => removeTdsOfPreviousCable(tx, lineId));
    const words = `Line ${line.lineNumber}: specs taken from ${CABLE_SOURCE_LABEL[source].toLowerCase()} ${picked.reference ?? ''}.`.replace(' .', '.');
    await recordTechnicalActivity(line.inquiryId, actor, 'CABLE_MATCHED', `${words}${removedTdsWords(removedTds)}`);
  }
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

interface BulkCable {
  description?: unknown;
  lengthMeters?: unknown;
  tolerancePercent?: unknown;
  params?: unknown;
  /** Set when the engineer took a match: a Cable Master cable becomes a Cable Master line. */
  use?: { source?: unknown; id?: unknown; materialNumber?: unknown; reference?: unknown; matchPercent?: unknown } | null;
  /** Which uploaded file the cable came from (its design file on the line, shared by every cable of that file). */
  fileIndex?: unknown;
}

export interface BulkAddResult {
  added: number;
  failed: Array<{ position: number; description: string; reason: string }>;
}

/**
 * Each cable of an uploaded file becomes a line: a matched Cable Master cable, or a custom cable with its specs
 * and its file. A file is stored once, however many cables it holds; every cable split from it points at that
 * one stored file as its design file. The quotation is checked once and its view built once, at the end.
 */
export async function addQuotationCablesInBulk(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const cables: BulkCable[] = Array.isArray(body.cables) ? (body.cables as BulkCable[]) : [];
  const files = Array.isArray(body.files) ? (body.files as Array<Record<string, unknown>>).slice(0, CABLE_DOCUMENT_MAX_FILES) : [];
  if (cables.length === 0) throw issue('VALIDATION_FAILED', 'Choose at least one cable to add.');
  // The reader's own limit: more cables than that are refused whole, never cut without a word.
  if (cables.length > CABLE_UPLOAD_MAX_CABLES) throw issue('VALIDATION_FAILED', tooManyCablesMessage(cables.length));
  const ctx = await quotationLibraryContext(inquiry.id, { approvedCableMasterOnly: true });
  const result: BulkAddResult = { added: 0, failed: [] };
  const stored = new Map<number, Promise<StoredDesignFileRef>>();
  const storedFile = (index: number) => {
    let ref = stored.get(index);
    if (!ref) {
      const file = files[index];
      ref = storeInquiryLineFile({ fileName: String(file.fileName || ''), mimeType: typeof file.mimeType === 'string' ? file.mimeType : undefined, contentBase64: String(file.contentBase64 || '') }, actor);
      stored.set(index, ref);
    }
    return ref;
  };
  for (const [i, cable] of cables.entries()) {
    const params = cleanCableParams(cable.params);
    const description = String(cable.description ?? '').trim() || describeCableParams(params);
    const length = Number(cable.lengthMeters) > 0 ? Number(cable.lengthMeters) : 1000;
    const use = cable.use && typeof cable.use === 'object' ? cable.use : null;
    const useMaterial = use && use.source === 'CABLE_MASTER' && typeof use.materialNumber === 'string' ? use.materialNumber : null;
    const fileIndex = typeof cable.fileIndex === 'number' && Number.isInteger(cable.fileIndex) ? cable.fileIndex : null;
    try {
      if (fileIndex !== null && !files[fileIndex]) throw issue('VALIDATION_FAILED', 'Its file was not sent with the cables. Upload the file again.');
      // A chosen cable is looked up and its match worked out here: the browser's percent and reference are not used.
      const chosen = use ? await recomputeCableMatch({ source: use.source, id: useMaterial ?? use.id }, { text: description }, ctx, params) : null;
      if (useMaterial) {
        await addTechnicalOfficeLineTo(inquiry, { materialNumber: useMaterial, requestedLengthMeters: length, tolerancePercent: cable.tolerancePercent }, actor);
      } else {
        const designFileRef = fileIndex !== null ? await storedFile(fileIndex) : null;
        await addTechnicalOfficeLineTo(
          inquiry,
          {
            custom: true,
            description,
            requestedLengthMeters: length,
            source: designFileRef ? 'DESIGN_FILE' : 'PARAMETERS',
            notes: chosen ? `Specs from ${String(chosen.cable.reference ?? '')}`.trim() : '',
            designFileRef,
            spec: params,
            specOrigin: use ? 'MATCH' : undefined,
            matchedFrom: chosen ? { source: chosen.cable.source, id: chosen.cable.id, reference: chosen.cable.reference ?? null, matchPercent: chosen.view.matchPercent } : undefined,
            tolerancePercent: cable.tolerancePercent,
          },
          actor
        );
      }
      result.added += 1;
    } catch (err) {
      // A file that could not be stored fails every cable split from it, each with the reason.
      result.failed.push({ position: i + 1, description, reason: err instanceof Error ? err.message : 'The cable was not added.' });
    }
  }
  return { ...result, technical: await getTechnicalOfficeQuotation(inquiry.id, actor) };
}
