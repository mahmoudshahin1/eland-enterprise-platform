import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { appendServerAudit } from './serverAudit';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function listAccessories(active?: boolean) {
  const prisma = requirePrisma();
  return prisma.accessory.findMany({ where: active === undefined ? undefined : { active }, orderBy: { code: 'asc' } });
}

export async function upsertAccessory(actor: RequestActor, input: { code: string; name: string; category: string; uom: string; description?: string | null; active?: boolean }) {
  const prisma = requirePrisma();
  const code = String(input.code || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  const category = String(input.category || '').trim().toUpperCase();
  const uom = String(input.uom || '').trim().toUpperCase();
  if (!code || !name || !category || !uom) throw issue('VALIDATION_FAILED', 'code, name, category, and uom are required.');
  const previous = await prisma.accessory.findUnique({ where: { code } });
  const accessory = await prisma.accessory.upsert({
    where: { code },
    create: { code, name, category, uom, description: input.description ?? null, active: input.active ?? true },
    update: { name, category, uom, description: input.description ?? null, ...(input.active !== undefined ? { active: input.active } : {}) },
  });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'Accessory', entityId: code, action: previous ? 'UPDATE' : 'CREATE', oldValue: previous, newValue: accessory, message: `Accessory ${previous ? 'updated' : 'created'}: ${code}` });
  return accessory;
}

export async function listCustomerAccessoryAssignments(customerId: string) {
  const prisma = requirePrisma();
  return prisma.customerAccessoryAssignment.findMany({ where: { customerId }, orderBy: [{ preferred: 'desc' }, { accessoryCode: 'asc' }], include: { accessory: true } });
}

export async function upsertCustomerAccessoryAssignment(actor: RequestActor, input: { customerId: string; accessoryCode: string; available?: boolean; preferred?: boolean }) {
  const prisma = requirePrisma();
  const customerId = String(input.customerId || '').trim();
  const accessoryCode = String(input.accessoryCode || '').trim().toUpperCase();
  if (!customerId || !accessoryCode) throw issue('VALIDATION_FAILED', 'customerId and accessoryCode are required.');
  const [customer, accessory] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, code: true } }),
    prisma.accessory.findUnique({ where: { code: accessoryCode }, select: { code: true } }),
  ]);
  if (!customer) throw issue('NOT_FOUND', 'Customer not found.');
  if (!accessory) throw issue('NOT_FOUND', 'Accessory not found.');
  const previous = await prisma.customerAccessoryAssignment.findUnique({ where: { customerId_accessoryCode: { customerId, accessoryCode } } });
  const assignment = await prisma.customerAccessoryAssignment.upsert({
    where: { customerId_accessoryCode: { customerId, accessoryCode } },
    create: { customerId, accessoryCode, available: input.available ?? true, preferred: input.preferred ?? false, createdBy: actor.id || actor.email || null },
    update: { ...(input.available !== undefined ? { available: input.available } : {}), ...(input.preferred !== undefined ? { preferred: input.preferred } : {}) },
    include: { accessory: true },
  });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerAccessoryAssignment', entityId: assignment.id, action: previous ? 'UPDATE' : 'CREATE', oldValue: previous, newValue: assignment, message: `Customer accessory assignment ${previous ? 'updated' : 'created'} for ${customer.code}` });
  return assignment;
}

export async function removeCustomerAccessoryAssignment(actor: RequestActor, customerId: string, accessoryCode: string) {
  const prisma = requirePrisma();
  const previous = await prisma.customerAccessoryAssignment.findUnique({ where: { customerId_accessoryCode: { customerId, accessoryCode } } });
  if (!previous) throw issue('NOT_FOUND', 'Customer accessory assignment not found.');
  await prisma.customerAccessoryAssignment.delete({ where: { id: previous.id } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerAccessoryAssignment', entityId: previous.id, action: 'DELETE', oldValue: previous, message: 'Customer accessory assignment removed.' });
  return { removed: true };
}
