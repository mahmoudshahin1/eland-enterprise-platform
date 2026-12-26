import type { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { issue } from '../platform/errors/domainError';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function listBomVersions(materialNumber?: string) {
  const prisma = prismaOrThrow();
  return prisma.bomVersion.findMany({
    where: materialNumber ? { cableMaterialNumber: materialNumber.trim() } : undefined,
    orderBy: [{ cableMaterialNumber: 'asc' }, { versionNo: 'desc' }],
  });
}

/** The BOM versions that are in force on a date: approved or published, and within their dates. The one rule of the resolver below. */
const inForceOn = (date: Date) => ({
  status: { in: ['APPROVED', 'PUBLISHED'] },
  OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: date } }],
  AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] }],
});

/** Today as Costing dates it: the start of the day, UTC. A version bounded to today is still in force for the whole of it. */
const startOfToday = () => new Date(new Date().toISOString().slice(0, 10));

/**
 * The same rule for many cables at once, for the screens and suggestions that list BOM lines: each cable's version in force, or null when it has
 * none (resolveEffectiveBomVersion returns null then, and Costing reads all its lines). Without `materialNumbers`, every cable. `db` is the
 * caller's transaction when a writer must read inside it.
 */
export async function bomVersionsInForce(materialNumbers?: string[], date: Date = startOfToday(), db: Prisma.TransactionClient = prismaOrThrow()): Promise<(materialNumber: string) => number | null> {
  const rows = await db.bomVersion.findMany({
    where: { ...(materialNumbers ? { cableMaterialNumber: { in: materialNumbers } } : {}), ...inForceOn(date) },
    orderBy: { versionNo: 'desc' },
    select: { cableMaterialNumber: true, versionNo: true },
  });
  const highest = new Map<string, number>();
  for (const row of rows) if (!highest.has(row.cableMaterialNumber)) highest.set(row.cableMaterialNumber, row.versionNo);
  return (materialNumber) => highest.get(materialNumber) ?? null;
}

/**
 * Of these BOM lines (all the lines of each cable), the ones Costing reads for a cable without a line of its own: the version in force, or every
 * line when the cable has no version in force. Nothing is removed from the database.
 *
 * `noVersionInForce` is what the screens warn about: no version is in force although BOM versions are written, or the lines carry several version
 * numbers. Lines of one number with none written is the ordinary new cable (see bomVersionEnsure): that number is its version, no warning.
 */
export async function bomLinesCostingReads<T extends { cableMaterialNumber: string; bomVersion: number }>(lines: T[], materialNumbers?: string[], db?: Prisma.TransactionClient): Promise<Array<T & { versionInForce: number | null; noVersionInForce: boolean }>> {
  if (lines.length === 0) return [];
  const versionOf = await bomVersionsInForce(materialNumbers, undefined, db);
  const numbers = new Map<string, Set<number>>();
  for (const line of lines) if (versionOf(line.cableMaterialNumber) === null) numbers.set(line.cableMaterialNumber, (numbers.get(line.cableMaterialNumber) ?? new Set()).add(line.bomVersion));
  const written = numbers.size
    ? await (db ?? prismaOrThrow()).bomVersion.findMany({ where: { cableMaterialNumber: { in: [...numbers.keys()] } }, distinct: ['cableMaterialNumber'], select: { cableMaterialNumber: true } })
    : [];
  const marked = new Set([...written.map((row) => row.cableMaterialNumber), ...[...numbers].filter(([, versions]) => versions.size > 1).map(([material]) => material)]);
  return lines
    .map((line) => ({ ...line, versionInForce: versionOf(line.cableMaterialNumber), noVersionInForce: marked.has(line.cableMaterialNumber) }))
    .filter((line) => line.versionInForce === null || line.bomVersion === line.versionInForce);
}

export async function resolveEffectiveBomVersion(materialNumber: string, costingDate: Date, requestedVersion?: number | null) {
  const prisma = prismaOrThrow();
  const version = requestedVersion != null
    ? await prisma.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, versionNo: requestedVersion, status: { in: ['APPROVED', 'PUBLISHED'] } } })
    : await prisma.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, ...inForceOn(costingDate) }, orderBy: { versionNo: 'desc' } });
  if (requestedVersion != null && !version) {
    // A line pinned to a cable version reads the BOM version that cable version was made with, by its number, whatever its status is now
    // (Costing computes with an alarm; it does not refuse). Only a BOM version that does not exist at all stops the costing.
    const byNumber = await prisma.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, versionNo: requestedVersion }, select: { versionNo: true } });
    if (!byNumber) throw issue('DATA_REQUIRED', `BOM version ${requestedVersion} does not exist for ${materialNumber}.`);
    return byNumber.versionNo;
  }
  return version?.versionNo ?? null;
}

/** The alarm text for a pinned BOM version that is no longer approved (null when it is). Costing shows it and goes on. */
export async function pinnedBomVersionAlarm(materialNumber: string, versionNo: number | null | undefined): Promise<string | null> {
  if (versionNo == null) return null;
  const row = await prismaOrThrow().bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, versionNo }, select: { status: true, cableVersions: { where: { status: 'PROPOSED' }, select: { id: true }, take: 1 } } });
  if (!row || ['APPROVED', 'PUBLISHED'].includes(row.status)) return null;
  // The BOM a quotation brought and that waits for the master: the quotation goes on with it, and its line says so.
  if (row.status === 'DRAFT' && row.cableVersions.length > 0) return null;
  return `ALARM: BOM version ${versionNo} of ${materialNumber} is ${row.status.toLowerCase()} now. The line was made with it, so it is read as it was; please check it.`;
}

export async function updateBomVersion(actor: RequestActor, input: {
  id: string;
  status?: string;
  label?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}) {
  const prisma = prismaOrThrow();
  const existing = await prisma.bomVersion.findUnique({ where: { id: input.id } });
  if (!existing) throw issue('NOT_FOUND', 'BOM version not found.');
  const status = input.status?.toUpperCase();
  // A BOM version that a cable version reads is history: it stays approved with its dates. Its label can still be written.
  const changesStanding = (status && status !== existing.status) || input.effectiveFrom !== undefined || input.effectiveTo !== undefined;
  if (changesStanding && (await prisma.cableVersion.count({ where: { bomVersionId: existing.id } })) > 0) {
    throw issue('INVALID_STATE', `BOM version ${existing.versionNo} of ${existing.cableMaterialNumber} is read by cable versions (and the quotations made with them), so its status and dates are not changed. Add the next BOM version instead.`);
  }
  if (status && !['DRAFT', 'APPROVED', 'SUPERSEDED', 'RETIRED'].includes(status)) throw issue('VALIDATION_FAILED', 'Invalid BOM version status.');
  if (status === 'APPROVED') {
    const overlap = await prisma.bomVersion.findFirst({ where: { cableMaterialNumber: existing.cableMaterialNumber, status: 'APPROVED', id: { not: existing.id }, OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: input.effectiveTo ? new Date(input.effectiveTo) : new Date('2999-12-31') } }] } });
    if (overlap && !input.effectiveFrom && !input.effectiveTo) throw issue('INVALID_STATE', `BOM version ${overlap.versionNo} is already approved for this cable; retire or bound it before approving another.`);
  }
  const updated = await prisma.bomVersion.update({
    where: { id: input.id },
    data: {
      ...(status ? { status, approvedById: status === 'APPROVED' ? actor.id || actor.email || null : existing.approvedById, approvedAt: status === 'APPROVED' ? new Date() : existing.approvedAt } : {}),
      ...(input.label !== undefined ? { label: input.label?.trim() || null } : {}),
      ...(input.effectiveFrom !== undefined ? { effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : null } : {}),
      ...(input.effectiveTo !== undefined ? { effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null } : {}),
    },
  });
  await appendServerAudit({ actorId: actor.id || actor.email || null, actorName: actor.name || actor.email || null, entity: 'BomVersion', entityId: updated.id, action: 'UPDATE', oldValue: existing, newValue: updated });
  return updated;
}
