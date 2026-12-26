/**
 * The one way the server reads a workbook that somebody sent. Three things are refused before they can do harm:
 *  - a small file that unpacks to an enormous one: its table of contents is read first (importFileSecurity.ts), and held to what it says;
 *  - a file made to change the objects every other request uses (a known fault of the reader, CVE-2023-30533): reading is one uninterrupted
 *    step, so what it added is taken out again before anything else runs, and the file is refused;
 *  - a sheet so wide that walking its empty places would hold the server up.
 */
import { inflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { IMPORT_FILE_LIMITS, ImportFileSecurityError, scanZipWithLimits, validateImportFile, type ZipScanLimits } from '../services/importFileSecurity';

/** Far above a sheet of thousands of cables, far below what the server cannot hold. */
export const UPLOADED_WORKBOOK_LIMITS = { maxZipEntries: 5_000, maxUncompressedBytes: 150 * 1024 * 1024, maxExpansionRatio: 300 };

const SAVE_AGAIN = 'This workbook cannot be read safely. Open it in Excel, save it as a new file and upload that one.';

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

/** What the reader itself takes for a zip: more than the usual first mark, so a file that starts with another one is checked too. */
const opensAsZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] < 9 && b[3] < 9;

/**
 * The sizes in the table of contents are only what the file says about itself, and the reader goes by the size written beside each part. So every
 * part is unpacked once here, never further than the size it was allowed: a part that is larger than it says, or that says two sizes, is refused.
 */
function refusePartsLargerThanTheySay(bytes: Uint8Array): void {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const unsafe = () => new ImportFileSecurityError('ZIP_SIZE_MISMATCH', SAVE_AGAIN);
  const END = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  // The reader takes the last end mark of the file, the check above the last one that has room for a whole record: they must be the same.
  const end = file.lastIndexOf(END);
  if (end < 0 || end + 22 > file.length) throw unsafe();
  let cursor = file.readUInt32LE(end + 16);
  try {
    for (let left = file.readUInt16LE(end + 10); left > 0; left -= 1) {
      const method = file.readUInt16LE(cursor + 10);
      const packed = file.readUInt32LE(cursor + 20);
      const size = file.readUInt32LE(cursor + 24);
      const local = file.readUInt32LE(cursor + 42);
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
      const localPacked = file.readUInt32LE(local + 18);
      const localSize = file.readUInt32LE(local + 22);
      // A program that writes the file in one go leaves both sizes at 0 beside the part and gives them after it (flag 8).
      const sizesLater = (file.readUInt16LE(local + 6) & 8) !== 0 && localPacked === 0 && localSize === 0;
      if (file.readUInt16LE(local + 8) !== method || (!sizesLater && (localPacked !== packed || localSize !== size))) throw unsafe();
      if (method === 8) {
        if (inflateRawSync(file.subarray(start), { maxOutputLength: Math.max(size, 1) }).length !== size) throw unsafe();
      } else if (method !== 0 || packed !== size || start + size > file.length) {
        throw unsafe();
      }
      cursor += 46 + file.readUInt16LE(cursor + 28) + file.readUInt16LE(cursor + 30) + file.readUInt16LE(cursor + 32);
    }
  } catch {
    // Larger than it says, damaged, or pointing outside the file.
    throw unsafe();
  }
}

/** Walking a sheet costs time for every empty place too, and one stray cell in the last column makes millions of them. */
export const MAX_SHEET_PLACES = 5_000_000;

/** Sheets are walked from their first cell to their last: the range is brought back to the cells that are there, and a sheet that is still too wide is refused. */
function holdRangesToTheirCells(book: XLSX.WorkBook): void {
  let places = 0;
  for (const [name, sheet] of Object.entries(book.Sheets ?? {})) {
    if (!sheet?.['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    const area = () => (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1);
    let last = '';
    if (area() > 100_000) {
      const used = { r: range.s.r, c: range.s.c };
      for (const key of Object.keys(sheet)) {
        if (key[0] === '!') continue;
        const at = XLSX.utils.decode_cell(key);
        if (at.c > used.c) last = key;
        used.r = Math.max(used.r, at.r);
        used.c = Math.max(used.c, at.c);
      }
      range.e = { r: Math.min(range.e.r, used.r), c: Math.min(range.e.c, used.c) };
      sheet['!ref'] = XLSX.utils.encode_range(range);
    }
    places += area();
    if (places > MAX_SHEET_PLACES) {
      throw new ImportFileSecurityError('SHEET_TOO_WIDE', `Sheet "${name.slice(0, 60)}" is too wide to read${last ? `: something is written far from the list, in cell ${last}` : ''}. Delete it, save the file and upload it again.`);
    }
  }
}

/** XLSX.read for a file from outside. Throws ImportFileSecurityError for a dangerous one; the reader's own error for one it cannot read. */
export function readUploadedWorkbook(bytes: Uint8Array, options: XLSX.ParsingOptions, limits: ZipScanLimits = UPLOADED_WORKBOOK_LIMITS): XLSX.WorkBook {
  if (opensAsZip(bytes)) {
    scanZipWithLimits(bytes, limits);
    refusePartsLargerThanTheySay(bytes);
  }
  const { result, error, touched } = keepingSharedObjects(() => XLSX.read(bytes, options));
  if (touched) throw new ImportFileSecurityError('UNSAFE_WORKBOOK', SAVE_AGAIN);
  if (error) throw error;
  holdRangesToTheirCells(result!);
  return result!;
}

/** The workbook of a Master Data import (.xlsx or .csv, up to 50 MB). */
export function openImportFile(bytes: Buffer, fileName: string): XLSX.WorkBook {
  try {
    validateImportFile(bytes, fileName);
    return readUploadedWorkbook(bytes, { type: 'buffer' }, IMPORT_FILE_LIMITS);
  } catch (err) {
    throw err instanceof ImportFileSecurityError ? Object.assign(err, { http: 400 }) : err;
  }
}
