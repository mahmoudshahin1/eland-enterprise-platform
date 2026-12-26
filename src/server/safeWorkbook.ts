/**
 * The one way the server reads a workbook that somebody sent. Two things are refused before they can do harm:
 *  - a small file that unpacks to an enormous one: its table of contents is read first (importFileSecurity.ts), and held to what it says;
 *  - a file made to change the objects every other request uses (a known fault of the reader, CVE-2023-30533): reading is one uninterrupted
 *    step, so what it added is taken out again before anything else runs, and the file is refused.
 */
import { inflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { ImportFileSecurityError, hasZipSignature, scanZipWithLimits, type ZipScanLimits } from '../services/importFileSecurity';

/** Far above a sheet of thousands of cables, far below what the server cannot hold. */
export const UPLOADED_WORKBOOK_LIMITS = { maxZipEntries: 5_000, maxUncompressedBytes: 150 * 1024 * 1024, maxExpansionRatio: 300 };

const SHARED = [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype, Function.prototype, Object, Array] as unknown as Array<Record<PropertyKey, unknown>>;

/** Runs `work` and leaves the shared objects as they were. True in `touched` when it had added or replaced something on them. */
export function keepingSharedObjects<T>(work: () => T): { result: T | undefined; error: unknown; touched: boolean } {
  const before = SHARED.map((target) => new Map(Reflect.ownKeys(target).map((key) => [key, Object.getOwnPropertyDescriptor(target, key)!])));
  let result: T | undefined;
  let error: unknown;
  try {
    result = work();
  } catch (err) {
    error = err ?? new Error('failed');
  }
  let touched = false;
  SHARED.forEach((target, index) => {
    for (const key of Reflect.ownKeys(target)) {
      const old = before[index].get(key);
      if (!old) {
        touched = true;
        delete target[key];
      } else if (old.value !== Object.getOwnPropertyDescriptor(target, key)?.value) {
        touched = true;
        Object.defineProperty(target, key, old);
      }
    }
  });
  return { result, error, touched };
}

/**
 * The sizes in the table of contents are only what the file says about itself. Each part is unpacked once here with that size as its ceiling, so a
 * part that is larger than it says is refused instead of filling the memory. The parts were already added up by scanZipWithLimits.
 */
function refusePartsLargerThanTheySay(bytes: Uint8Array): void {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const unsafe = () => new ImportFileSecurityError('ZIP_SIZE_MISMATCH', 'The workbook is larger inside than it says.');
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let cursor = file.readUInt32LE(end + 16);
  for (let left = file.readUInt16LE(end + 10); left > 0; left -= 1) {
    const method = file.readUInt16LE(cursor + 10);
    const packed = file.readUInt32LE(cursor + 20);
    const size = file.readUInt32LE(cursor + 24);
    const local = file.readUInt32LE(cursor + 42);
    if (local + 30 > file.length) throw unsafe();
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    if (method === 8) {
      try {
        inflateRawSync(file.subarray(start, start + packed), { maxOutputLength: Math.max(size, 1) });
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw unsafe();
        // A damaged part is for the reader to say.
      }
    }
    cursor += 46 + file.readUInt16LE(cursor + 28) + file.readUInt16LE(cursor + 30) + file.readUInt16LE(cursor + 32);
  }
}

/** XLSX.read for a file from outside. Throws ImportFileSecurityError for a dangerous one; the reader's own error for one it cannot read. */
export function readUploadedWorkbook(bytes: Uint8Array, options: XLSX.ParsingOptions, limits: ZipScanLimits = UPLOADED_WORKBOOK_LIMITS): XLSX.WorkBook {
  if (hasZipSignature(bytes)) {
    scanZipWithLimits(bytes, limits);
    if (limits === UPLOADED_WORKBOOK_LIMITS) refusePartsLargerThanTheySay(bytes);
  }
  const { result, error, touched } = keepingSharedObjects(() => XLSX.read(bytes, options));
  if (touched) throw new ImportFileSecurityError('UNSAFE_WORKBOOK', 'This workbook cannot be read safely. Open it in Excel, save it as a new file and upload that one.');
  if (error) throw error;
  return result!;
}
