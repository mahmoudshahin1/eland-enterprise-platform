import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import { appendServerAudit } from './serverAudit';
import { RequestActor } from './auth';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function listCustomerCableAssignments(customerId: string) {
  const prisma = requirePrisma();
  return prisma.customerCableAssignment.findMany({
    where: { customerId },
    orderBy: [{ preferred: 'desc' }, { cableMaterialNumber: 'asc' }],
    include: { cable: { select: { materialNumber: true, itemCode: true, description: true, family: true, voltage: true } } },
  });
}

export async function upsertCustomerCableAssignment(actor: RequestActor, input: {
  customerId: string;
  cableMaterialNumber: string;
  available?: boolean;
  preferred?: boolean;
  approved?: boolean;
  technicalNotes?: string | null;
  pinnedBomVersion?: number | null;
}) {
  const prisma = requirePrisma();
  const customerId = String(input.customerId || '').trim();
  const cableMaterialNumber = String(input.cableMaterialNumber || '').trim();
  if (!customerId || !cableMaterialNumber) throw issue('VALIDATION_FAILED', 'customerId and cableMaterialNumber are required.');
  const [customer, cable] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, code: true } }),
    prisma.cableMaster.findUnique({ where: { materialNumber: cableMaterialNumber }, select: { materialNumber: true } }),
  ]);
  if (!customer) throw issue('NOT_FOUND', 'Customer not found.');
  if (!cable) throw issue('NOT_FOUND', 'Cable Master record not found.');
  const pinnedBomVersion = input.pinnedBomVersion == null ? null : Number(input.pinnedBomVersion);
  if (pinnedBomVersion != null) {
    if (!Number.isInteger(pinnedBomVersion) || pinnedBomVersion < 1) throw issue('VALIDATION_FAILED', 'pinnedBomVersion must be a positive integer.');
    const version = await prisma.bomVersion.findUnique({ where: { cableMaterialNumber_versionNo: { cableMaterialNumber, versionNo: pinnedBomVersion } }, select: { status: true } });
    if (!version) throw issue('NOT_FOUND', `BOM version ${pinnedBomVersion} was not found for ${cableMaterialNumber}.`);
    if (!['APPROVED', 'PUBLISHED'].includes(version.status)) throw issue('INVALID_STATE', `BOM version ${pinnedBomVersion} is not approved for customer assignment.`);
  }
  const previous = await prisma.customerCableAssignment.findUnique({ where: { customerId_cableMaterialNumber: { customerId, cableMaterialNumber } } });
  const assignment = await prisma.customerCableAssignment.upsert({
    where: { customerId_cableMaterialNumber: { customerId, cableMaterialNumber } },
    create: {
      customerId,
      cableMaterialNumber,
      available: input.available ?? true,
      preferred: input.preferred ?? false,
      approved: input.approved ?? false,
      technicalNotes: input.technicalNotes ?? null,
      pinnedBomVersion,
      createdBy: actor.id || actor.email || null,
    },
    update: {
      ...(input.available !== undefined ? { available: input.available } : {}),
      ...(input.preferred !== undefined ? { preferred: input.preferred } : {}),
      ...(input.approved !== undefined ? { approved: input.approved } : {}),
      ...(input.technicalNotes !== undefined ? { technicalNotes: input.technicalNotes } : {}),
      ...(input.pinnedBomVersion !== undefined ? { pinnedBomVersion } : {}),
    },
    include: { cable: { select: { materialNumber: true, itemCode: true, description: true, family: true, voltage: true } } },
  });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerCableAssignment', entityId: assignment.id, action: previous ? 'UPDATE' : 'CREATE', oldValue: previous, newValue: assignment, message: `Customer catalog assignment ${previous ? 'updated' : 'created'} for ${customer.code}` });
  return assignment;
}

export async function removeCustomerCableAssignment(actor: RequestActor, customerId: string, cableMaterialNumber: string) {
  const prisma = requirePrisma();
  const previous = await prisma.customerCableAssignment.findUnique({ where: { customerId_cableMaterialNumber: { customerId, cableMaterialNumber } } });
  if (!previous) throw issue('NOT_FOUND', 'Customer cable assignment not found.');
  await prisma.customerCableAssignment.delete({ where: { id: previous.id } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerCableAssignment', entityId: previous.id, action: 'DELETE', oldValue: previous, message: 'Customer catalog assignment removed.' });
  return { removed: true };
}

export async function listCustomerDrumAssignments(customerId: string) {
  const prisma = requirePrisma();
  return prisma.customerDrumAssignment.findMany({ where: { customerId }, orderBy: [{ preferred: 'desc' }, { drumCode: 'asc' }], include: { drum: true } });
}

export async function upsertCustomerDrumAssignment(actor: RequestActor, input: { customerId: string; drumCode: string; allowed?: boolean; preferred?: boolean }) {
  const prisma = requirePrisma();
  const customerId = String(input.customerId || '').trim();
  const drumCode = String(input.drumCode || '').trim();
  if (!customerId || !drumCode) throw issue('VALIDATION_FAILED', 'customerId and drumCode are required.');
  const [customer, drum] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, code: true } }),
    prisma.drumMaster.findUnique({ where: { drumCode }, select: { drumCode: true } }),
  ]);
  if (!customer) throw issue('NOT_FOUND', 'Customer not found.');
  if (!drum) throw issue('NOT_FOUND', 'Drum Master record not found.');
  const previous = await prisma.customerDrumAssignment.findUnique({ where: { customerId_drumCode: { customerId, drumCode } } });
  const assignment = await prisma.customerDrumAssignment.upsert({
    where: { customerId_drumCode: { customerId, drumCode } },
    create: { customerId, drumCode, allowed: input.allowed ?? true, preferred: input.preferred ?? false, createdBy: actor.id || actor.email || null },
    update: { ...(input.allowed !== undefined ? { allowed: input.allowed } : {}), ...(input.preferred !== undefined ? { preferred: input.preferred } : {}) },
    include: { drum: true },
  });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerDrumAssignment', entityId: assignment.id, action: previous ? 'UPDATE' : 'CREATE', oldValue: previous, newValue: assignment, message: `Customer drum assignment ${previous ? 'updated' : 'created'} for ${customer.code}` });
  return assignment;
}

export async function removeCustomerDrumAssignment(actor: RequestActor, customerId: string, drumCode: string) {
  const prisma = requirePrisma();
  const previous = await prisma.customerDrumAssignment.findUnique({ where: { customerId_drumCode: { customerId, drumCode } } });
  if (!previous) throw issue('NOT_FOUND', 'Customer drum assignment not found.');
  await prisma.customerDrumAssignment.delete({ where: { id: previous.id } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerDrumAssignment', entityId: previous.id, action: 'DELETE', oldValue: previous, message: 'Customer drum assignment removed.' });
  return { removed: true };
}
