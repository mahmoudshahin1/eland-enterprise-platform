/**
 * R13-14.3: the approved TDS of a line's cable version, on the server.
 *
 * Which TDS covers a line is decided by approvedTdsOfLine (domain). This module reads it for many lines at once and writes it on the
 * lines as their technical offer (source APPROVED_CABLE_TDS, linked to the CableTds, the same stored file, no copy of the bytes).
 * An engineer's own upload is never replaced. The database removes the file when a line moves to another cable or version.
 * It is for Sales quotations and the Technical Office path only: a customer's own (Eland / VIP) inquiry gets its files as before.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { approvedTdsOfLine, approvedTdsOtherVersionNote, type LineCable, type LineTdsChoice } from '../domain/approvedCableTds';
import { ATTACHMENT_SOURCE_APPROVED_CABLE_TDS, ATTACHMENT_SOURCE_MANUAL, LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../domain/inquiryLineAttachments';
import { inquiryWriteLockedReason } from '../domain/inquiryVersioning';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';

type Db = PrismaClient | Prisma.TransactionClient;

export interface ApprovedTdsFile {
  id: string;
  cableMaterialNumber: string;
  cableVersionId: string;
  versionNo: number;
  storedFileId: string;
  fileName: string;
  byteSize: number;
  uploadedByName: string | null;
  approvedByName: string | null;
  approvedAt: Date;
}

const FILE_INCLUDE = { cableVersion: { select: { versionNo: true } }, storedFile: { select: { sizeBytes: true } } } satisfies Prisma.CableTdsInclude;

/** By line id: the approved TDS covering it, or why none does. Two queries whatever the number of lines. */
export async function approvedTdsOfLines(db: Db, lines: ReadonlyArray<LineCable & { id: string }>): Promise<Map<string, LineTdsChoice<ApprovedTdsFile>>> {
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const rows = materials.length ? await db.cableTds.findMany({ where: { cableMaterialNumber: { in: materials }, status: 'CURRENT' }, include: FILE_INCLUDE }) : [];
  // Cables with no approved TDS at all need no version list.
  const approvedMaterials = [...new Set(rows.map((r) => r.cableMaterialNumber))];
  const versions = approvedMaterials.length
    ? await db.cableVersion.findMany({ where: { cableMaterialNumber: { in: approvedMaterials } }, select: { id: true, cableMaterialNumber: true, versionNo: true, validTo: true } })
    : [];
  const current = rows.map(toFile);
  return new Map(lines.map((l) => [l.id, approvedTdsOfLine(l, versions, current)]));
}

/** The TDS approved for the version of this cable in force now, as the Cable Master shows it. Null when there is none. */
export async function approvedTdsOfCable(db: Db, materialNumber: string): Promise<ApprovedTdsFile | null> {
  const row = await db.cableTds.findFirst({ where: { cableMaterialNumber: materialNumber, status: 'CURRENT', cableVersion: { validTo: null } }, include: FILE_INCLUDE });
  return row ? toFile(row) : null;
}

/** "Line 2: Approved TDS is for version 1; this line uses version 2." for each of these lines it applies to; '' when none. */
export async function approvedTdsVersionNotes(inquiryId: string, lineNumbers: readonly number[], db: Db | null = getPrisma()): Promise<string> {
  if (!db || lineNumbers.length === 0) return '';
  const lines = await db.commercialInquiryLine.findMany({
    where: { inquiryId, lineNumber: { in: [...lineNumbers] } },
    orderBy: { lineNumber: 'asc' },
    select: { id: true, lineNumber: true, materialNumber: true, cableVersionId: true },
  });
  const approved = await approvedTdsOfLines(db, lines);
  return lines
    .map((l) => {
      const note = approvedTdsOtherVersionNote(approved.get(l.id)!);
      return note ? ` Line ${l.lineNumber}: ${note}.` : '';
    })
    .join('');
}

function toFile(r: Prisma.CableTdsGetPayload<{ include: typeof FILE_INCLUDE }>): ApprovedTdsFile {
  return {
    id: r.id,
    cableMaterialNumber: r.cableMaterialNumber,
    cableVersionId: r.cableVersionId,
    versionNo: r.cableVersion.versionNo,
    storedFileId: r.storedFileId,
    fileName: r.fileName,
    byteSize: r.storedFile.sizeBytes,
    uploadedByName: r.uploadedByName,
    approvedByName: r.approvedByName,
    approvedAt: r.approvedAt,
  };
}

/**
 * By line id, what the Technical Office sees and opens. Before Release: the TDS approved now. On a released quotation a line that carries
 * an approved TDS shows that file, even when a newer one was approved since; an issued quotation shows only the files its lines carry.
 * A customer's own inquiry takes no approved TDS, so none is shown, opened or said to be for another version there.
 */
export async function shownApprovedTds(db: Db, inquiryId: string, lines: ReadonlyArray<LineCable & { id: string }>): Promise<Map<string, LineTdsChoice<ApprovedTdsFile>>> {
  if (!(await takesApprovedTds(db, inquiryId))) return new Map(lines.map((l) => [l.id, { tds: null, lineVersionNo: null, otherVersionNo: null }]));
  const choices = await approvedTdsOfLines(db, lines);
  const state = await db.commercialInquiry.findUnique({
    where: { id: inquiryId },
    select: { quotationFlow: { select: { toStatus: true } }, quotations: { where: { issuedAt: { not: null } }, select: { id: true }, take: 1 } },
  });
  const issued = (state?.quotations.length ?? 0) > 0;
  if (!issued && state?.quotationFlow?.toStatus !== 'RELEASED') return choices;
  const kept = await db.commercialInquiryLineAttachment.findMany({
    where: { inquiryLineId: { in: lines.map((l) => l.id) }, source: ATTACHMENT_SOURCE_APPROVED_CABLE_TDS },
    select: { inquiryLineId: true, cableTds: { include: FILE_INCLUDE } },
  });
  if (issued) for (const [lineId, choice] of choices) choices.set(lineId, { ...choice, tds: kept.some((k) => k.inquiryLineId === lineId) ? choice.tds : null });
  for (const row of kept) {
    const choice = choices.get(row.inquiryLineId);
    // Only a file of the version the line uses: `tds` is set only for that version.
    if (row.cableTds && choice?.tds?.cableVersionId === row.cableTds.cableVersionId) choices.set(row.inquiryLineId, { ...choice, tds: toFile(row.cableTds) });
  }
  return choices;
}

const LINE_SELECT = {
  id: true,
  materialNumber: true,
  cableVersionId: true,
  attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER }, select: { id: true, source: true, cableTdsId: true } },
} satisfies Prisma.CommercialInquiryLineSelect;

type LineWithOffer = Prisma.CommercialInquiryLineGetPayload<{ select: typeof LINE_SELECT }>;

interface ReplaceRule {
  /** Replace a sheet the system or the Cable Master put on the line. */
  otherSheets: boolean;
  /** Replace an earlier approved TDS of the same version with the current one. */
  superseded: boolean;
}

/** Writes the approved TDS on the covered lines that need it. Returns the lines written. */
async function putApprovedTds(
  db: Db,
  lines: readonly LineWithOffer[],
  approved: Map<string, LineTdsChoice<ApprovedTdsFile>>,
  rule: ReplaceRule
): Promise<LineWithOffer[]> {
  const targets = lines.filter((line) => {
    const tds = approved.get(line.id)?.tds;
    if (!tds) return false;
    const files = line.attachments;
    if (files.some((f) => f.source === ATTACHMENT_SOURCE_MANUAL)) return false;
    if (files.length === 0) return true;
    if (rule.otherSheets && files.some((f) => f.source !== ATTACHMENT_SOURCE_APPROVED_CABLE_TDS)) return true;
    return rule.superseded && files.some((f) => f.source === ATTACHMENT_SOURCE_APPROVED_CABLE_TDS && f.cableTdsId !== tds.id);
  });
  if (targets.length === 0) return [];
  await db.commercialInquiryLineAttachment.deleteMany({
    where: { inquiryLineId: { in: targets.map((l) => l.id) }, kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: { not: ATTACHMENT_SOURCE_MANUAL } },
  });
  await db.commercialInquiryLineAttachment.createMany({
    data: targets.map((line) => {
      const tds = approved.get(line.id)!.tds!;
      return {
        inquiryLineId: line.id,
        kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER,
        fileName: tds.fileName,
        mimeType: 'application/pdf',
        byteSize: tds.byteSize,
        storedFileId: tds.storedFileId,
        source: ATTACHMENT_SOURCE_APPROVED_CABLE_TDS,
        cableTdsId: tds.id,
        uploadedBy: tds.uploadedByName,
      };
    }),
  });
  return targets;
}

/** At Release, inside its transaction: every covered line without an engineer's upload gets the TDS approved now. */
export async function attachApprovedTdsAtRelease(tx: Prisma.TransactionClient, inquiryId: string): Promise<void> {
  const lines = await tx.commercialInquiryLine.findMany({ where: { inquiryId }, select: LINE_SELECT, orderBy: { lineNumber: 'asc' } });
  await putApprovedTds(tx, lines, await approvedTdsOfLines(tx, lines), { otherSheets: true, superseded: true });
}

/** Whether this record takes approved TDS files: a Sales quotation or one on the Technical Office path, never a customer's own inquiry. */
export async function takesApprovedTds(db: Db, inquiryId: string): Promise<boolean> {
  const inquiry = await db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { id: true, commercialMetadata: true } });
  return Boolean(inquiry && salesPricingApprovalApplies(inquiry));
}

/**
 * Outside Release (a line added, pricing approved, Issue): covered lines get the approved TDS instead of a generated sheet. A released
 * quotation keeps the approved file it was released with; an issued one keeps every file it has. Returns the cables written.
 */
export async function attachApprovedLineTds(inquiryId: string, actor: RequestActor, opts: { onlyCustomLines?: boolean } = {}): Promise<string[]> {
  const prisma = getPrisma();
  if (!prisma || !(await takesApprovedTds(prisma, inquiryId))) return [];
  const where = { inquiryId, materialNumber: { not: null }, ...(opts.onlyCustomLines ? { technicalOfficeRequestId: { not: null } } : {}) };
  const lines = await prisma.commercialInquiryLine.findMany({ where, select: LINE_SELECT, orderBy: { lineNumber: 'asc' } });
  const covered = [...(await approvedTdsOfLines(prisma, lines)).values()].some((c) => c.tds);
  if (!covered) return [];
  return prisma.$transaction(
    async (tx) => {
      // The row every step of the path locks: two writers never put the file on a line twice.
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} FOR UPDATE`;
      const version = await tx.commercialInquiry.findUnique({
        where: { id: inquiryId },
        select: {
          id: true,
          versionNo: true,
          isCurrent: true,
          status: true,
          commercialMetadata: true,
          quotationFlow: { select: { toStatus: true } },
          quotations: { where: { issuedAt: { not: null } }, select: { id: true }, take: 1 },
        },
      });
      if (!version || inquiryWriteLockedReason(version)) return [];
      const issued = version.quotations.length > 0;
      const released = version.quotationFlow?.toStatus === 'RELEASED';
      const fresh = await tx.commercialInquiryLine.findMany({ where, select: LINE_SELECT, orderBy: { lineNumber: 'asc' } });
      const written = await putApprovedTds(tx, fresh, await approvedTdsOfLines(tx, fresh), { otherSheets: !issued, superseded: !issued && !released });
      return written.map((l) => l.materialNumber as string);
    },
    { maxWait: 10_000, timeout: 30_000 }
  );
}
