import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { appendServerAudit } from './serverAudit';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function listCustomerDocuments(customerId: string, visibleOnly = false) {
  const prisma = requirePrisma();
  return prisma.customerDocument.findMany({
    where: { customerId, ...(visibleOnly ? { visibleToCustomer: true } : {}) },
    orderBy: [{ category: 'asc' }, { title: 'asc' }],
    include: { storedFile: true },
  });
}

export async function createCustomerDocument(actor: RequestActor, input: { customerId: string; storedFileId: string; category: string; title: string; validFrom?: string | null; validTo?: string | null; visibleToCustomer?: boolean }) {
  const prisma = requirePrisma();
  const customerId = String(input.customerId || '').trim();
  const storedFileId = String(input.storedFileId || '').trim();
  const category = String(input.category || '').trim().toUpperCase();
  const title = String(input.title || '').trim();
  if (!customerId || !storedFileId || !category || !title) throw issue('VALIDATION_FAILED', 'customerId, storedFileId, category, and title are required.');
  const [customer, file] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } }),
    prisma.storedFile.findUnique({ where: { id: storedFileId }, select: { id: true, ownerCustomerId: true } }),
  ]);
  if (!customer) throw issue('NOT_FOUND', 'Customer not found.');
  if (!file) throw issue('NOT_FOUND', 'Stored file not found.');
  if (file.ownerCustomerId && file.ownerCustomerId !== customerId) throw issue('UNAUTHORIZED', 'Stored file belongs to another customer.');
  const document = await prisma.customerDocument.create({ data: { customerId, storedFileId, category, title, validFrom: input.validFrom ? new Date(input.validFrom) : null, validTo: input.validTo ? new Date(input.validTo) : null, visibleToCustomer: input.visibleToCustomer ?? true, createdBy: actor.id || actor.email || null }, include: { storedFile: true } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerDocument', entityId: document.id, action: 'CREATE', newValue: document, message: `Customer document created: ${title}` });
  return document;
}

export async function deleteCustomerDocument(actor: RequestActor, id: string) {
  const prisma = requirePrisma();
  const previous = await prisma.customerDocument.findUnique({ where: { id } });
  if (!previous) throw issue('NOT_FOUND', 'Customer document not found.');
  await prisma.customerDocument.delete({ where: { id } });
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'CustomerDocument', entityId: id, action: 'DELETE', oldValue: previous, message: 'Customer document deleted.' });
  return { removed: true };
}
