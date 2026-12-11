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

export async function resolveEffectiveBomVersion(materialNumber: string, costingDate: Date, requestedVersion?: number | null) {
  const prisma = prismaOrThrow();
  const version = requestedVersion != null
    ? await prisma.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, versionNo: requestedVersion, status: { in: ['APPROVED', 'PUBLISHED'] } } })
    : await prisma.bomVersion.findFirst({
        where: {
          cableMaterialNumber: materialNumber,
          status: { in: ['APPROVED', 'PUBLISHED'] },
          OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: costingDate } }],
          AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: costingDate } }] }],
        },
        orderBy: { versionNo: 'desc' },
      });
  if (requestedVersion != null && !version) throw issue('DATA_REQUIRED', `Approved BOM version ${requestedVersion} is not available for ${materialNumber}.`);
  return version?.versionNo ?? null;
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
