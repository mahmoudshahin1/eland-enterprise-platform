import path from 'node:path';
import { promises as fs } from 'node:fs';
import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';

const STORAGE_ROOT = path.resolve(process.env.STORAGE_ROOT || path.join(process.cwd(), '.storage'));

function safeStoragePath(storageKey: string) {
  const key = String(storageKey || '').trim();
  if (!key || key.includes('\\') || key.includes('..') || path.isAbsolute(key)) throw issue('VALIDATION_FAILED', 'Invalid storage key.');
  const resolved = path.resolve(STORAGE_ROOT, key);
  if (!resolved.startsWith(`${STORAGE_ROOT}${path.sep}`)) throw issue('VALIDATION_FAILED', 'Invalid storage key.');
  return resolved;
}

export async function readStoredFile(actor: RequestActor, id: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  const file = await prisma.storedFile.findUnique({ where: { id }, include: { customerDocuments: { select: { customerId: true, visibleToCustomer: true } } } });
  if (!file) throw issue('NOT_FOUND', 'Stored file not found.');
  if (actor.userType === 'customer') {
    const ids = new Set(actor.customerMasterIds || (actor.customerId ? [actor.customerId] : []));
    if (!file.customerDocuments.some((document) => document.visibleToCustomer && ids.has(document.customerId))) {
      throw issue('UNAUTHORIZED', 'You are not allowed to read this file.');
    }
  }
  const content = await fs.readFile(safeStoragePath(file.storageKey));
  return { file, content };
}
