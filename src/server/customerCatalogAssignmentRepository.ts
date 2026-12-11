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
      createdBy: actor.id || actor.email || null,
    },
    update: {
      ...(input.available !== undefined ? { available: input.available } : {}),
      ...(input.preferred !== undefined ? { preferred: input.preferred } : {}),
      ...(input.approved !== undefined ? { approved: input.approved } : {}),
      ...(input.technicalNotes !== undefined ? { technicalNotes: input.technicalNotes } : {}),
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
