/**
 * A cable that comes back (a C2 file, a number of the master, an item of an attached list) and is on a line of the quotation already. The
 * review says what differs, the engineer chooses the line or a new one, and the line is updated here: it keeps its id, history, notes and
 * files, and nothing is written when it changed after the engineer looked.
 *
 *   linesOfCables      the lines that have these cables, with the design each is made with
 *   lockLineToUpdate   under the quotation's lock: the line as the engineer saw it, or a refusal that asks to read again
 *   updateLineInTx     writes the new length, tolerance and design. When the length or the size changes, the saved Cutting & Drums go, as they
 *                      do when a line gets another cable: Release then asks for them again, and the saved container plan reads as out of date.
 *   withdrawReplaced   the upload the line used before leaves the approval queue, so a cable waits there once
 */
import { outOfDateCosting } from '../../domain/costingOutOfDate';
import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../../domain/inquiryLineAttachments';
import { inquiryDrumScheduleTotalLengthM, parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { effectiveLineTolerance, scheduleWithLineTolerance } from '../../domain/technicalOfficeLine';
import { alreadyOnLineMessage, type CableDesign } from '../../domain/cableLibrary/cableUploadReview';
import { removedTdsWords, removeTdsOfPreviousCable } from '../lineTdsOnCableChange';
import { currentBomLinesOf } from './cableImportLive';
import { rejectRowTds } from './cableImportTdsApproval';
import { IMPORT_BATCH_PREFIX } from './cableImportApply';
import { isQuotationBoundCable, QUOTATION_OF_CABLE_SELECT } from './quotationNewCableBinding';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaClient;

/** The cable of this line waits for the master and nothing else uses it, so a later file may still change it. */
export type OwnWaitingCable = 'UPLOADED' | 'BUILT';

export interface LineOfCable {
  lineId: string;
  lineNumber: number;
  materialNumber: string;
  description: string;
  lengthMeters: number;
  tolerancePercent: number | null;
  tdsFileName: string | null;
  /** It has saved Cutting & Drums. */
  hasDrums: boolean;
  /** What the line was when it was read: sent back with the choice, and compared again before anything is written. */
  stamp: string;
  design: CableDesign;
  own: OwnWaitingCable | null;
  importRow: { id: string; batchId: string; status: string } | null;
}

/** What a screen reads of it. */
export type LineOfCableView = Pick<LineOfCable, 'lineId' | 'lineNumber' | 'description' | 'lengthMeters' | 'tolerancePercent' | 'tdsFileName' | 'hasDrums' | 'stamp'>;
export const lineOfCableView = ({ lineId, lineNumber, description, lengthMeters, tolerancePercent, tdsFileName, hasDrums, stamp }: LineOfCable): LineOfCableView => ({ lineId, lineNumber, description, lengthMeters, tolerancePercent, tdsFileName, hasDrums, stamp });

const figureOf = (v: unknown): number | null => (Number(v) > 0 ? Number(v) : null);

/** The lines of the quotation that have these cables, in line order, each with the design it is made with. */
export async function linesOfCables(db: Db, inquiryId: string, numbers: readonly string[]): Promise<LineOfCable[]> {
  if (numbers.length === 0) return [];
  const lines = await db.commercialInquiryLine.findMany({
    where: { inquiryId, materialNumber: { in: [...new Set(numbers)] } },
    orderBy: { lineNumber: 'asc' },
    select: {
      id: true, lineNumber: true, materialNumber: true, cableDescription: true, requestedLengthMeters: true, cableTolerancePercent: true, drumSchedule: true, configurationPayload: true, updatedAt: true, cableVersionId: true,
      cableVersion: { select: { snapshot: true, validTo: true, bomVersion: { select: { versionNo: true } } } },
      cableImportRow: { select: { id: true, batchId: true, status: true, existingMaterial: true, materialNumber: true } },
      attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER }, select: { id: true, fileName: true }, orderBy: { createdAt: 'desc' } },
    },
  });
  if (lines.length === 0) return [];
  const onLines = [...new Set(lines.map((l) => l.materialNumber!))];
  const cables = new Map((await db.cableMaster.findMany({ where: { materialNumber: { in: onLines } }, select: { materialNumber: true, weight: true, diameter: true, approvalStatus: true, sourceBatch: true, ownerCustomerId: true, updatedAt: true } })).map((c) => [c.materialNumber, c]));
  const inForce = await currentBomLinesOf(db as Tx, onLines);
  // A line made with an earlier or a proposed version reads the BOM of that version.
  const pinned = lines.filter((l) => l.cableVersion?.validTo && l.cableVersion.bomVersion);
  const pinnedBom = pinned.length
    ? await db.cableBomLine.findMany({ where: { status: 'ACTIVE', OR: pinned.map((l) => ({ cableMaterialNumber: l.materialNumber!, bomVersion: l.cableVersion!.bomVersion!.versionNo })) }, select: { cableMaterialNumber: true, bomVersion: true, rawMaterialCode: true, consumption: true, uom: true } })
    : [];
  const quotation = await db.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: QUOTATION_OF_CABLE_SELECT });
  const out: LineOfCable[] = [];
  for (const l of lines) {
    const materialNumber = l.materialNumber!;
    const cable = cables.get(materialNumber);
    const old = l.cableVersion?.validTo ? l.cableVersion : null;
    const snapshot = (old?.snapshot ?? {}) as Record<string, unknown>;
    const bom = old?.bomVersion
      ? pinnedBom.filter((b) => b.cableMaterialNumber === materialNumber && b.bomVersion === old.bomVersion!.versionNo).map((b) => ({ code: b.rawMaterialCode, quantity: Number(b.consumption), uom: b.uom }))
      : (inForce.get(materialNumber.toUpperCase()) ?? []).map((b) => ({ code: b.rawMaterialCode, quantity: b.consumption, uom: b.uom }));
    const row = l.cableImportRow?.materialNumber === materialNumber ? l.cableImportRow : null;
    let own: OwnWaitingCable | null = null;
    if (cable?.approvalStatus === 'PENDING_TO_APPROVAL') {
      const uploadedHere = Boolean(row && !row.existingMaterial && cable.sourceBatch === `${IMPORT_BATCH_PREFIX}${row.batchId}`);
      const builtHere = !uploadedHere && (await isQuotationBoundCable(db, quotation, l.id, cable));
      if (uploadedHere || builtHere) {
        const [otherLines, offers] = await Promise.all([db.commercialInquiryLine.count({ where: { materialNumber, id: { not: l.id } } }), db.commercialQuotationLine.count({ where: { materialNumber } })]);
        if (otherLines + offers === 0) own = uploadedHere ? 'UPLOADED' : 'BUILT';
      }
    }
    out.push({
      lineId: l.id, lineNumber: l.lineNumber, materialNumber, description: l.cableDescription, lengthMeters: Number(l.requestedLengthMeters), tolerancePercent: l.cableTolerancePercent === null ? null : Number(l.cableTolerancePercent),
      tdsFileName: l.attachments[0]?.fileName ?? null, hasDrums: Boolean(parseInquiryDrumSchedule(l.drumSchedule)?.rows.length), own,
      design: { bom, weightKgKm: figureOf(old ? snapshot.weight : cable?.weight), diameterMm: figureOf(old ? snapshot.diameter : cable?.diameter) },
      importRow: row ? { id: row.id, batchId: row.batchId, status: row.status } : null,
      stamp: createHash('sha256').update(JSON.stringify([l.id, l.updatedAt, l.lineNumber, l.cableVersionId, row?.status ?? null, l.attachments.map((a) => a.id), cable?.updatedAt ?? null, cable?.approvalStatus ?? null])).digest('hex'),
    });
  }
  return out;
}

/** What the engineer chose for a cable that is on the quotation: the line to update as they saw it, or a line of its own. */
export interface LineChoice {
  updateLine: { lineId: string; stamp: string } | null;
  addAsNew: boolean;
}

export function readLineChoice(value: Record<string, unknown>): LineChoice {
  const u = (value.updateLine && typeof value.updateLine === 'object' ? value.updateLine : null) as Record<string, unknown> | null;
  return { updateLine: typeof u?.lineId === 'string' && u.lineId ? { lineId: u.lineId, stamp: String(u.stamp ?? '') } : null, addAsNew: value.addAsNew === true };
}

/**
 * The line this cable updates, or null for a line of its own. A cable that is on the quotation needs the engineer's choice; a line that is not
 * what they saw any more is refused.
 */
export function chosenLine(materialNumber: string, choice: LineChoice, lines: readonly LineOfCable[]): LineOfCable | null {
  const having = lines.filter((l) => l.materialNumber === materialNumber);
  if (!choice.updateLine) {
    if (having.length > 0 && !choice.addAsNew) throw issue('VALIDATION_FAILED', alreadyOnLineMessage(materialNumber, having.map((l) => l.lineNumber)));
    return null;
  }
  const line = having.find((l) => l.lineId === choice.updateLine!.lineId);
  if (!line || line.stamp !== choice.updateLine.stamp) throw issue('CONFLICT', `${line ? `Line ${line.lineNumber}` : `The line of cable ${materialNumber}`} changed after you looked. Nothing was saved. Read it again and compare once more.`);
  return line;
}

export interface LineUpdate {
  lengthMeters: number;
  /** Undefined: the line keeps its own (also a − different from the +). */
  tolerancePercent?: number | null;
  description?: string;
  /** Another design: the version the line reads now, and the upload it waits with (null: none). `sizeChanged`: its diameter or weight. */
  design?: { cableVersionId: string; cableImportRowId: string | null; sizeChanged: boolean };
  itemId?: string | null;
}

export interface UpdatedLine {
  materialNumber: string;
  lineId: string;
  lineNumber: number;
  /** What changed, in words, for the Activity tab and the notice. Empty: the line was the same already. */
  changes: string[];
  /** The saved Cutting & Drums were taken off: they are to be done again. */
  drumsToRedo: boolean;
  tdsRemoved: string[];
}

const metres = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n)} m`;

/** Writes the update of one line. The caller holds the quotation's lock and has compared the line. */
export async function updateLineInTx(tx: Tx, line: LineOfCable, update: LineUpdate): Promise<UpdatedLine> {
  const stored = await tx.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.lineId }, select: { drumSchedule: true, configurationPayload: true, cableTolerancePercent: true, costingCalculationId: true, costingRunId: true, materialCost: true } });
  const changes: string[] = [];
  const data: Prisma.CommercialInquiryLineUncheckedUpdateInput = {};
  const lengthChanged = Math.abs(update.lengthMeters - line.lengthMeters) > 1e-6;
  if (lengthChanged) {
    data.requestedLengthMeters = update.lengthMeters;
    changes.push(`required length ${metres(line.lengthMeters)} to ${metres(update.lengthMeters)}`);
  }
  if (update.description && update.description !== line.description) {
    data.cableDescription = update.description;
    changes.push('description');
  }
  if (update.design) {
    data.cableVersionId = update.design.cableVersionId;
    data.cableImportRowId = update.design.cableImportRowId;
    changes.push(update.design.sizeChanged ? 'the cable design, with its size' : 'the cable design');
  }
  const toleranceChanged = update.tolerancePercent !== undefined && update.tolerancePercent !== line.tolerancePercent;
  let schedule = parseInquiryDrumSchedule(stored.drumSchedule) ? (stored.drumSchedule as Record<string, unknown>) : null;
  if (toleranceChanged) {
    const { cableToleranceNegativePercent: _minus, ...payload } = (stored.configurationPayload && typeof stored.configurationPayload === 'object' && !Array.isArray(stored.configurationPayload) ? stored.configurationPayload : {}) as Record<string, unknown>;
    data.cableTolerancePercent = update.tolerancePercent;
    data.configurationPayload = payload as Prisma.InputJsonValue;
    if (schedule) data.drumSchedule = scheduleWithLineTolerance(schedule, effectiveLineTolerance({ cableTolerancePercent: update.tolerancePercent })) as Prisma.InputJsonValue;
    changes.push(update.tolerancePercent === null ? 'tolerance cleared' : `tolerance ±${update.tolerancePercent} %`);
  }
  const drumsToRedo = Boolean(schedule) && (lengthChanged || Boolean(update.design?.sizeChanged));
  if (drumsToRedo) {
    const saved = parseInquiryDrumSchedule(schedule)!;
    const drums = saved.rows.reduce((n, r) => n + Number(r.noOfDrums), 0);
    // The quantity and the cutting length came from the drums, so they go with them.
    Object.assign(data, { drumSchedule: Prisma.JsonNull, drumType: null, cuttingLengthMeters: null, requestedQuantity: 1, v2CurrentCuttingPlanId: null, v2CurrentDrumPlanId: null });
    changes.push(`Cutting & Drums to be done again (they were ${drums} drum${drums === 1 ? '' : 's'}, ${metres(inquiryDrumScheduleTotalLengthM(saved))})`);
    schedule = null;
  }
  // What the line was costed with is out of date now.
  if (lengthChanged || toleranceChanged || update.design) Object.assign(data, outOfDateCosting(stored));
  if (Object.keys(data).length > 0) await tx.commercialInquiryLine.update({ where: { id: line.lineId }, data });
  // Another design: the TDS of the one before does not stay (owner decision, 24 Dec 2026).
  const tdsRemoved = update.design ? await removeTdsOfPreviousCable(tx, line.lineId) : [];
  return { materialNumber: line.materialNumber, lineId: line.lineId, lineNumber: line.lineNumber, changes, drumsToRedo, tdsRemoved };
}

export const updatedLineWords = (u: UpdatedLine, from: string): string =>
  `Line ${u.lineNumber} updated from ${from}: ${u.changes.length ? u.changes.join('; ') : 'nothing differs'}.${removedTdsWords(u.tdsRemoved)}`.slice(0, 900);

/** The upload a line used before, once no line of a quotation that is still open uses it: it leaves the queue, with the reason. */
export async function withdrawReplaced(tx: Tx, lines: readonly LineOfCable[], quotation: string, actor: RequestActor): Promise<void> {
  for (const line of lines) {
    const row = line.importRow;
    if (!row || row.status !== 'PENDING_APPROVAL') continue;
    const now = await tx.cableImportRow.findUnique({ where: { id: row.id }, select: { status: true, existingMaterial: true, materialNumber: true } });
    if (now?.status !== 'PENDING_APPROVAL') continue;
    if ((await tx.commercialInquiryLine.count({ where: { cableImportRowId: row.id, inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } } } })) > 0) continue;
    // The cable itself still waits with this very upload: another line or offer reads it.
    if (!now.existingMaterial && (await tx.cableMaster.count({ where: { materialNumber: now.materialNumber, approvalStatus: 'PENDING_TO_APPROVAL', sourceBatch: `${IMPORT_BATCH_PREFIX}${row.batchId}` } })) > 0) continue;
    const stamp = { decidedByUserId: actor.id ?? null, decidedByName: actor.name || actor.email || null, decidedAt: new Date(), decisionReason: `Replaced by a later upload on quotation ${quotation}.` };
    await tx.cableImportRow.update({ where: { id: row.id }, data: { status: 'REJECTED', ...stamp } });
    await rejectRowTds(tx, [row.id], stamp);
    const left = await tx.cableImportRow.groupBy({ by: ['status'], where: { batchId: row.batchId } });
    if (left.some((s) => s.status === 'PENDING_APPROVAL')) continue;
    await tx.cableImportBatch.update({ where: { id: row.batchId }, data: { status: left.some((s) => s.status !== 'REJECTED') ? 'APPROVED' : 'REJECTED', ...stamp } });
  }
}

/** The uploads these lines wait with, held before their cables as a decision does, so the two never wait for each other. */
export async function lockUploadsOf(tx: Tx, lines: readonly LineOfCable[]): Promise<void> {
  const ids = [...new Set(lines.flatMap((l) => (l.importRow ? [l.importRow.batchId] : [])))].sort();
  if (ids.length) await tx.$queryRaw`SELECT id FROM "CableImportBatch" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}
