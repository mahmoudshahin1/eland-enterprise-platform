/**
 * R13-10A: reading cable versions (the history of one cable, one version, the difference of two) and the small helpers the costing and the
 * line screens use. Versions are written only by the database triggers; nothing here changes a version.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { diffCableSnapshots, readCableSnapshot, type CableSnapshot, type CableVersionDifference } from '../../domain/cableVersions/cableVersionDiff';

type Db = PrismaClient | Prisma.TransactionClient;

function db(): PrismaClient {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export interface CableVersionView {
  id: string;
  materialNumber: string;
  versionNo: number;
  /** PROPOSED: a quotation uses it, the Cable Master does not. */
  status: 'CURRENT' | 'SUPERSEDED' | 'PROPOSED';
  validFrom: string;
  validTo: string | null;
  reason: string;
  createdBy: string | null;
  sourceBatch: string | null;
  bomVersionNo: number | null;
  snapshot: CableSnapshot;
  /** Inquiry lines and quotation lines made with this version (what stays priced with it). */
  usedByInquiryLines: number;
  usedByQuotationLines: number;
}

const VERSION_INCLUDE = {
  bomVersion: { select: { versionNo: true } },
  _count: { select: { lines: true, quotationLines: true } },
} satisfies Prisma.CableVersionInclude;

type VersionRow = Prisma.CableVersionGetPayload<{ include: typeof VERSION_INCLUDE }>;

export function toCableVersionView(row: VersionRow): CableVersionView {
  return {
    id: row.id,
    materialNumber: row.cableMaterialNumber,
    versionNo: row.versionNo,
    status: row.status === 'PROPOSED' ? 'PROPOSED' : row.validTo === null ? 'CURRENT' : 'SUPERSEDED',
    validFrom: row.validFrom.toISOString(),
    validTo: row.validTo ? row.validTo.toISOString() : null,
    reason: row.reason,
    createdBy: row.createdBy,
    sourceBatch: row.sourceBatch,
    bomVersionNo: row.bomVersion?.versionNo ?? null,
    snapshot: readCableSnapshot(row.snapshot),
    usedByInquiryLines: row._count.lines,
    usedByQuotationLines: row._count.quotationLines,
  };
}

/** Every version of one cable, newest first. */
export async function listCableVersions(materialNumber: string, client: Db = db()): Promise<CableVersionView[]> {
  const cable = await client.cableMaster.findUnique({ where: { materialNumber }, select: { materialNumber: true } });
  if (!cable) throw issue('NOT_FOUND', `Cable ${materialNumber} was not found.`);
  const rows = await client.cableVersion.findMany({ where: { cableMaterialNumber: materialNumber }, include: VERSION_INCLUDE, orderBy: { versionNo: 'desc' } });
  return rows.map(toCableVersionView);
}

export async function currentCableVersion(materialNumber: string, client: Db = db()): Promise<CableVersionView | null> {
  const row = await client.cableVersion.findFirst({ where: { cableMaterialNumber: materialNumber, validTo: null }, include: VERSION_INCLUDE });
  return row ? toCableVersionView(row) : null;
}

export async function cableVersionById(id: string, client: Db = db()): Promise<CableVersionView | null> {
  const row = await client.cableVersion.findUnique({ where: { id }, include: VERSION_INCLUDE });
  return row ? toCableVersionView(row) : null;
}

export interface CableVersionComparison {
  materialNumber: string;
  from: CableVersionView;
  to: CableVersionView;
  differences: CableVersionDifference[];
  bomChanged: boolean;
}

/** The difference between two versions of one cable (version numbers), the design fields and whether the BOM version differs. */
export async function compareCableVersions(materialNumber: string, fromNo: number, toNo: number, client: Db = db()): Promise<CableVersionComparison> {
  if (!Number.isInteger(fromNo) || !Number.isInteger(toNo) || fromNo < 1 || toNo < 1) throw issue('VALIDATION_FAILED', 'Choose two versions to compare.');
  const rows = await client.cableVersion.findMany({ where: { cableMaterialNumber: materialNumber, versionNo: { in: [fromNo, toNo] } }, include: VERSION_INCLUDE });
  const from = rows.find((r) => r.versionNo === fromNo);
  const to = rows.find((r) => r.versionNo === toNo);
  if (!from || !to) throw issue('NOT_FOUND', `Version ${!from ? fromNo : toNo} of ${materialNumber} was not found.`);
  return {
    materialNumber,
    from: toCableVersionView(from),
    to: toCableVersionView(to),
    differences: diffCableSnapshots(from.snapshot, to.snapshot),
    bomChanged: (from.bomVersion?.versionNo ?? null) !== (to.bomVersion?.versionNo ?? null),
  };
}

/**
 * What costing needs for a line pinned to a cable version: the version's design and weight as they were and the BOM version it used.
 * Null when the line has no version (the cable's current values and the date-effective BOM are used, as before).
 */
export interface PinnedCableVersion {
  id: string;
  versionNo: number;
  snapshot: CableSnapshot;
  /** Null when the version has no BOM version (the date-effective rule decides, as before). */
  bomVersionNo: number | null;
}

export async function loadPinnedCableVersion(materialNumber: string, cableVersionId: string | null | undefined, client: Db = db()): Promise<PinnedCableVersion | null> {
  if (!cableVersionId) return null;
  const row = await client.cableVersion.findFirst({
    where: { id: cableVersionId, cableMaterialNumber: materialNumber },
    select: { id: true, versionNo: true, snapshot: true, bomVersion: { select: { versionNo: true } } },
  });
  if (!row) return null;
  return { id: row.id, versionNo: row.versionNo, snapshot: readCableSnapshot(row.snapshot), bomVersionNo: row.bomVersion?.versionNo ?? null };
}

/**
 * A cable still waiting for approval is a draft the engineer keeps editing: each save opens a version, and the lines that name it follow
 * the draft (they have no earlier approved design to stay priced with). Approved cables are never re-pinned here: "Use latest" does that,
 * with the difference shown.
 */
export async function repinLinesOfPendingCable(tx: Prisma.TransactionClient, materialNumber: string): Promise<void> {
  const cable = await tx.cableMaster.findUnique({ where: { materialNumber }, select: { approvalStatus: true } });
  if (!cable || cable.approvalStatus !== 'PENDING_TO_APPROVAL') return;
  const current = await tx.cableVersion.findFirst({ where: { cableMaterialNumber: materialNumber, validTo: null }, select: { id: true } });
  if (!current) return;
  await tx.commercialInquiryLine.updateMany({ where: { materialNumber, NOT: { cableVersionId: current.id } }, data: { cableVersionId: current.id } });
  await tx.commercialQuotationLine.updateMany({ where: { materialNumber, NOT: { cableVersionId: current.id } }, data: { cableVersionId: current.id } });
}

/**
 * The approval of a custom cable publishes the very BOM its lines were made with. When that was written as the next version (lines already
 * named the cable), the lines that used `fromVersionId` follow it: same design, same BOM. No other change moves a line this way.
 */
export async function followPublishedDraft(tx: Prisma.TransactionClient, materialNumber: string, fromVersionId: string): Promise<void> {
  const current = await tx.cableVersion.findFirst({ where: { cableMaterialNumber: materialNumber, validTo: null }, select: { id: true } });
  if (!current || current.id === fromVersionId) return;
  await tx.commercialInquiryLine.updateMany({ where: { materialNumber, cableVersionId: fromVersionId }, data: { cableVersionId: current.id } });
  await tx.commercialQuotationLine.updateMany({ where: { materialNumber, cableVersionId: fromVersionId }, data: { cableVersionId: current.id } });
}

export interface LineCableVersionInfo {
  cableVersionId: string;
  versionNo: number;
  latestVersionNo: number;
  isLatest: boolean;
  /** The line uses a design uploaded on its quotation, not in the Cable Master yet. */
  proposed: boolean;
  validFrom: string;
  validTo: string | null;
  snapshot: CableSnapshot;
}

/**
 * The cable version each line is made with and whether a newer one exists, for a screen that lists lines. One query for the pinned
 * versions and one for the current version of each cable; lines without a Cable Master cable or without a version are left out.
 */
export async function lineCableVersionInfo(
  lines: ReadonlyArray<{ id: string; materialNumber: string | null; cableVersionId: string | null }>,
  client: Db = db()
): Promise<Map<string, LineCableVersionInfo>> {
  const out = new Map<string, LineCableVersionInfo>();
  const pinnedIds = [...new Set(lines.map((l) => l.cableVersionId).filter((v): v is string => Boolean(v)))];
  if (pinnedIds.length === 0) return out;
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const [pinned, current] = await Promise.all([
    client.cableVersion.findMany({ where: { id: { in: pinnedIds } }, select: { id: true, cableMaterialNumber: true, versionNo: true, status: true, validFrom: true, validTo: true, snapshot: true } }),
    client.cableVersion.findMany({ where: { cableMaterialNumber: { in: materials }, validTo: null }, select: { cableMaterialNumber: true, versionNo: true } }),
  ]);
  const pinnedById = new Map(pinned.map((p) => [p.id, p]));
  const latestByCable = new Map(current.map((c) => [c.cableMaterialNumber, c.versionNo]));
  for (const line of lines) {
    const p = line.cableVersionId ? pinnedById.get(line.cableVersionId) : undefined;
    if (!p || p.cableMaterialNumber !== line.materialNumber) continue;
    const latest = latestByCable.get(p.cableMaterialNumber) ?? p.versionNo;
    out.set(line.id, {
      cableVersionId: p.id,
      versionNo: p.versionNo,
      latestVersionNo: latest,
      isLatest: p.versionNo === latest,
      proposed: p.status === 'PROPOSED',
      validFrom: p.validFrom.toISOString(),
      validTo: p.validTo ? p.validTo.toISOString() : null,
      snapshot: readCableSnapshot(p.snapshot),
    });
  }
  return out;
}

/**
 * The cable as the line sees it: the Cable Master row, with the design and weight of the version the line was made with when that is not
 * the current one. Columns the version does not keep (codes, status) stay the Cable Master's.
 */
export function cableAsOfVersion<T extends Record<string, unknown>>(cable: T | undefined, info: LineCableVersionInfo | undefined): T | undefined {
  if (!cable || !info || info.isLatest) return cable;
  const merged: Record<string, unknown> = { ...cable };
  for (const [key, value] of Object.entries(info.snapshot)) if (key in merged) merged[key] = value;
  return merged as T;
}

/**
 * The cable version a line is pinned to, for costing a request that names the line but not the version (the Costing done path builds its
 * request from the Technical Office hand-off). Only when the line still names the same cable.
 */
export async function cableVersionIdOfLine(lineId: string | null | undefined, materialNumber: string, client: Db = db()): Promise<string | undefined> {
  if (!lineId) return undefined;
  const line = await client.commercialInquiryLine.findUnique({ where: { id: lineId }, select: { materialNumber: true, cableVersionId: true } });
  return line && line.materialNumber === materialNumber && line.cableVersionId ? line.cableVersionId : undefined;
}
