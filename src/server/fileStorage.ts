import path from 'node:path';
import { promises as fs } from 'node:fs';
import crypto from 'node:crypto';
import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';

/** Read when used, so a test can point it at a folder of its own. */
const storageRoot = () => path.resolve(process.env.STORAGE_ROOT || path.join(process.cwd(), '.storage'));

function safeStoragePath(storageKey: string) {
  const key = String(storageKey || '').trim();
  if (!key || key.includes('\\') || key.includes('..') || path.isAbsolute(key)) throw issue('VALIDATION_FAILED', 'Invalid storage key.');
  const root = storageRoot();
  const resolved = path.resolve(root, key);
  if (!resolved.startsWith(`${root}${path.sep}`)) throw issue('VALIDATION_FAILED', 'Invalid storage key.');
  return resolved;
}

function assertMagicBytes(mimeType: string, content: Buffer) {
  const starts = (value: string) => content.subarray(0, value.length).toString('ascii') === value;
  const isPng = content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const isZip = content.subarray(0, 2).toString('ascii') === 'PK';
  // A legacy Excel workbook (.xls) is an OLE compound file, not a zip.
  const isOle = content.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (mimeType === 'application/pdf' && !starts('%PDF-')) throw issue('VALIDATION_FAILED', 'PDF content signature is invalid.');
  if (mimeType === 'image/png' && !isPng) throw issue('VALIDATION_FAILED', 'PNG content signature is invalid.');
  if (mimeType === 'image/jpeg' && !isJpeg) throw issue('VALIDATION_FAILED', 'JPEG content signature is invalid.');
  if ((mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType.includes('zip')) && !isZip && !(mimeType === 'application/vnd.ms-excel' && isOle)) throw issue('VALIDATION_FAILED', 'Workbook content signature is invalid.');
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

/**
 * A file asked for by its id alone (GET /api/files/:id). That address serves the documents of a customer. A file of a quotation, a cable or an
 * import is read on its own page, which knows who may see it (a BOM is not for Sales, an internal file is not for the customer).
 */
export async function readCustomerDocumentFile(actor: RequestActor, id: string) {
  const file = await getPrisma()?.storedFile.findUnique({ where: { id }, select: { uploadedById: true, customerDocuments: { select: { customerId: true, visibleToCustomer: true } } } });
  if (file && actor.userType !== 'internal') {
    const ids = new Set(actor.customerMasterIds || (actor.customerId ? [actor.customerId] : []));
    if (!file.customerDocuments.some((document) => document.visibleToCustomer && ids.has(document.customerId))) throw issue('UNAUTHORIZED', 'You are not allowed to read this file.');
  } else if (file && file.customerDocuments.length === 0 && file.uploadedById !== actor.id) {
    throw issue('UNAUTHORIZED', 'Open this file from the page it belongs to.');
  }
  return readStoredFile(actor, id);
}

export async function writeStoredFile(actor: RequestActor, input: { fileName: string; mimeType: string; content: Buffer; ownerCustomerId?: string | null; /** Above the usual 10 MB, for a kind of file with its own checked limit. */ maxBytes?: number }) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (!Buffer.isBuffer(input.content) || input.content.byteLength === 0) throw issue('VALIDATION_FAILED', 'File content is required.');
  const maxBytes = input.maxBytes ?? 10 * 1024 * 1024;
  if (input.content.byteLength > maxBytes) throw issue('VALIDATION_FAILED', `Files are limited to ${Math.round(maxBytes / 1024 / 1024)} MB.`);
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

/**
 * Removes a stored file that nothing uses yet (its row and its blob), for example when the step it was uploaded for
 * failed afterwards. Never throws: a file left behind is only clutter.
 */
export async function deleteUnusedStoredFile(id: string) {
  const prisma = getPrisma();
  if (!prisma || !id) return;
  try {
    const file = await prisma.storedFile.findUnique({ where: { id }, select: { storageKey: true } });
    if (!file) return;
    // Only when nothing points at it (checked in the delete itself): a used file is never removed.
    const none = { none: {} };
    const { count } = await prisma.storedFile.deleteMany({
      where: {
        id,
        customerDocuments: none,
        commercialInquiryAttachments: none,
        cableMasterAttachments: none,
        inquiryLineAttachments: none,
        caseAttachments: none,
        marketMetalImportBatches: none,
        importSourceFiles: none,
        cableImportTds: none,
        cableTds: none,
      },
    });
    if (count === 1) await fs.rm(safeStoragePath(file.storageKey), { force: true });
  } catch (err) {
    console.warn('[file-storage] could not remove an unused file', id, err);
  }
}
