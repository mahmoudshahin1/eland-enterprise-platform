import path from 'node:path';
import { promises as fs } from 'node:fs';
import crypto from 'node:crypto';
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

function assertMagicBytes(mimeType: string, content: Buffer) {
  const starts = (value: string) => content.subarray(0, value.length).toString('ascii') === value;
  const isPng = content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const isZip = content.subarray(0, 2).toString('ascii') === 'PK';
  if (mimeType === 'application/pdf' && !starts('%PDF-')) throw issue('VALIDATION_FAILED', 'PDF content signature is invalid.');
  if (mimeType === 'image/png' && !isPng) throw issue('VALIDATION_FAILED', 'PNG content signature is invalid.');
  if (mimeType === 'image/jpeg' && !isJpeg) throw issue('VALIDATION_FAILED', 'JPEG content signature is invalid.');
  if ((mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType.includes('zip')) && !isZip) throw issue('VALIDATION_FAILED', 'Workbook content signature is invalid.');
}

export async function readStoredFile(actor: RequestActor, id: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  const file = await prisma.storedFile.findUnique({ where: { id }, include: { customerDocuments: { select: { customerId: true, visibleToCustomer: true } } } });
  if (!file) throw issue('NOT_FOUND', 'Stored file not found.');
  if (actor.userType === 'customer') {
    const ids = new Set(actor.customerMasterIds || (actor.customerId ? [actor.customerId] : []));
    if (!(file.ownerCustomerId && ids.has(file.ownerCustomerId)) && !file.customerDocuments.some((document) => document.visibleToCustomer && ids.has(document.customerId))) {
      throw issue('UNAUTHORIZED', 'You are not allowed to read this file.');
    }
  }
  const content = await fs.readFile(safeStoragePath(file.storageKey));
  return { file, content };
}

export async function writeStoredFile(actor: RequestActor, input: { fileName: string; mimeType: string; content: Buffer; ownerCustomerId?: string | null }) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (!Buffer.isBuffer(input.content) || input.content.byteLength === 0) throw issue('VALIDATION_FAILED', 'File content is required.');
  if (input.content.byteLength > 10 * 1024 * 1024) throw issue('VALIDATION_FAILED', 'Files are limited to 10 MB.');
  const fileName = String(input.fileName || 'upload.bin').replace(/[\\/\r\n\0]/g, '_').trim() || 'upload.bin';
  const mimeType = String(input.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  assertMagicBytes(mimeType, input.content);
  const sha256 = crypto.createHash('sha256').update(input.content).digest('hex');
  const storageKey = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${fileName}`;
  const target = safeStoragePath(storageKey);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, input.content, { flag: 'wx' });
  try {
    const stored = await prisma.storedFile.create({ data: { storageKey, fileName, mimeType, sizeBytes: input.content.byteLength, sha256, ownerCustomerId: input.ownerCustomerId || null, uploadedById: actor.id || actor.email || null } });
    return stored;
  } catch (err) {
    await fs.rm(target, { force: true });
    throw err;
  }
}
