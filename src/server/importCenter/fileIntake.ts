// Import Center (generic import framework): safe file intake.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 2.
//
// Never uses SheetJS in the browser, never accepts a base64-encoded workbook in a JSON body
// (that is the legacy /api/master/imports/* path, left untouched) and never holds a full
// workbook in memory for longer than this one safety scan needs.

import path from 'node:path';
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { ImportFileSecurityError, extensionOfFileName, hasZipSignature, scanZipWithLimits } from '../../services/importFileSecurity';
import type { RequestActor } from '../auth';

export interface ImportCenterLimits {
  maxBytes: number;
  maxUncompressedBytes: number;
  maxZipEntries: number;
  maxExpansionRatio: number;
}

/** Env-overridable: see docs/superpowers/plans/2026-12-12-c2-import-center.md Global Constraints.
 * Read live (not cached at module load) so tests can set/restore the env vars per case. */
export function importCenterLimits(): ImportCenterLimits {
  return {
    maxBytes: Number(process.env.IMPORT_CENTER_MAX_BYTES) || 100 * 1024 * 1024,
    maxUncompressedBytes: Number(process.env.IMPORT_CENTER_MAX_UNCOMPRESSED_BYTES) || 1.5 * 1024 * 1024 * 1024,
    maxZipEntries: 10_000,
    maxExpansionRatio: 100,
  };
}

export type WorkbookFileKind = 'xlsx' | 'csv';

export interface InspectedUpload {
  kind: WorkbookFileKind;
  sha256: string;
  sizeBytes: number;
  uncompressedBytes: number;
  zipEntries: number;
}

function olePrefix(bytes: Uint8Array): boolean {
  // Legacy .xls / .doc / .ppt container signature (D0 CF 11 E0 ...). Rejected regardless of extension.
  return bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
}

/**
 * Reads the file at `filePath` once, hashes it, and — for an .xlsx — walks its ZIP central
 * directory (never inflates entry contents) to count entries and total uncompressed size.
 * Type is decided by magic bytes and the ZIP central directory, not by the file's extension
 * alone: an .xlsx-named OLE file (legacy .xls) is rejected, and an .xlsx without a ZIP
 * signature is rejected even if the extension looks right.
 */
export async function inspectUpload(filePath: string, fileName: string): Promise<InspectedUpload> {
  const stat = await fs.stat(filePath);
  const limits = importCenterLimits();
  if (stat.size === 0 || stat.size > limits.maxBytes) {
    throw issue('VALIDATION_FAILED', 'FILE_TOO_LARGE: the file is empty or exceeds the configured upload limit.', {
      code: 'FILE_TOO_LARGE',
      sizeBytes: stat.size,
      maxBytes: limits.maxBytes,
    });
  }

  const extension = extensionOfFileName(fileName);
  if (extension && !['.xlsx', '.csv'].includes(extension)) {
    throw issue('VALIDATION_FAILED', `UNSUPPORTED_FILE_TYPE: only .xlsx and .csv files are accepted (got ${extension}).`, {
      code: 'UNSUPPORTED_FILE_TYPE',
    });
  }

  const bytes = await fs.readFile(filePath);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

  if (olePrefix(bytes)) {
    throw issue('VALIDATION_FAILED', 'UNSUPPORTED_FILE_TYPE: legacy .xls/OLE workbooks are not accepted.', {
      code: 'UNSUPPORTED_FILE_TYPE',
    });
  }

  if (extension === '.csv' && !hasZipSignature(bytes)) {
    return { kind: 'csv', sha256, sizeBytes: stat.size, uncompressedBytes: stat.size, zipEntries: 0 };
  }

  if (!hasZipSignature(bytes)) {
    throw issue('VALIDATION_FAILED', 'CORRUPT_WORKBOOK: the file does not have a valid ZIP (.xlsx) signature.', {
      code: 'CORRUPT_WORKBOOK',
    });
  }

  let scan: { entries: number; uncompressedBytes: number };
  try {
    scan = scanZipWithLimits(bytes, limits);
  } catch (err) {
    if (err instanceof ImportFileSecurityError) {
      const code =
        err.code === 'ZIP_ENTRY_LIMIT'
          ? 'ZIP_LIMIT_EXCEEDED'
          : err.code === 'ZIP_EXPANSION_LIMIT' || err.code === 'ZIP_UNCOMPRESSED_LIMIT'
            ? 'ZIP_RATIO_EXCEEDED'
            : 'CORRUPT_WORKBOOK';
      throw issue('VALIDATION_FAILED', `${code}: ${err.message}`, { code });
    }
    throw err;
  }

  return {
    kind: 'xlsx',
    sha256,
    sizeBytes: stat.size,
    uncompressedBytes: scan.uncompressedBytes,
    zipEntries: scan.entries,
  };
}

/**
 * Streams the request body to a temp file with backpressure (node:stream/promises `pipeline`),
 * aborting as soon as more than `maxBytes` has been written — the temp file is removed, not left
 * as a partial upload. Accepts any Readable so this is testable without a live HTTP server; the
 * route in Task 7 passes `req` itself (Express's IncomingMessage is a Readable).
 */
export async function receiveUpload(
  body: Readable,
  opts?: { maxBytes?: number; tempDir?: string }
): Promise<{ tempPath: string }> {
  const maxBytes = opts?.maxBytes ?? importCenterLimits().maxBytes;
  const tempDir = opts?.tempDir ?? path.join(process.cwd(), '.storage', 'tmp-uploads');
  await fs.mkdir(tempDir, { recursive: true });
  const tempPath = path.join(tempDir, `upload-${crypto.randomUUID()}.bin`);

  let written = 0;
  const out = createWriteStream(tempPath);
  try {
    await pipeline(
      body,
      async function* limiter(source: AsyncIterable<Buffer>) {
        for await (const chunk of source) {
          written += chunk.length;
          if (written > maxBytes) {
            throw issue('VALIDATION_FAILED', 'FILE_TOO_LARGE: the upload exceeds the configured limit.', {
              code: 'FILE_TOO_LARGE',
              maxBytes,
            });
          }
          yield chunk;
        }
      },
      out
    );
  } catch (err) {
    out.destroy();
    await fs.rm(tempPath, { force: true });
    throw err;
  }
  return { tempPath };
}

export function storageRootDir(): string {
  return path.resolve(process.env.STORAGE_ROOT || path.join(process.cwd(), '.storage'));
}

export function safeStoragePath(storageKey: string): string {
  const root = storageRootDir();
  const resolved = path.resolve(root, storageKey);
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw issue('VALIDATION_FAILED', 'Invalid storage key.');
  }
  return resolved;
}

/**
 * Moves the already-inspected temp file into permanent storage and records it as a StoredFile.
 * Unlike writeStoredFile (fileStorage.ts), this path has no 10 MB cap — the limit here is
 * importCenterLimits().maxBytes, already enforced by inspectUpload/receiveUpload.
 */
export async function persistSourceFile(
  tempPath: string,
  inspected: InspectedUpload,
  fileName: string,
  actor: RequestActor
): Promise<{ storedFileId: string; storageKey: string }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const safeName = String(fileName || 'upload.bin').replace(/[\\/\r\n\0]/g, '_').trim() || 'upload.bin';
  const storageKey = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${safeName}`;
  const target = safeStoragePath(storageKey);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(tempPath, target);
  const mimeType =
    inspected.kind === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv';
  try {
    const stored = await prisma.storedFile.create({
      data: {
        storageKey,
        fileName: safeName,
        mimeType,
        sizeBytes: inspected.sizeBytes,
        sha256: inspected.sha256,
        uploadedById: actor.id || actor.email || null,
      },
    });
    return { storedFileId: stored.id, storageKey };
  } catch (err) {
    await fs.rm(target, { force: true });
    throw err;
  }
}
