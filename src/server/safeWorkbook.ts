/**
 * The one way the server reads a workbook that somebody sent. Three things are refused before they can do harm:
 *  - a small file that unpacks to an enormous one: its table of contents is read first (importFileSecurity.ts), and held to what it says;
 *  - a file made to change the objects every other request uses (a known fault of the reader, CVE-2023-30533): reading is one uninterrupted
 *    step, so what it added is taken out again before anything else runs, and the file is refused;
 *  - a sheet so wide that walking its empty places would hold the server up.
 */
import { inflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { IMPORT_FILE_LIMITS, ImportFileSecurityError, scanZipWithLimits, validateImportFile, type ZipScanLimits } from '../domain/importFileSecurity';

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
  const names: string[] = [];
  const parts: Buffer[] = [];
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
        const part = inflateRawSync(file.subarray(start), { maxOutputLength: Math.max(size, 1) });
        if (part.length !== size) throw unsafe();
        parts.push(part);
      } else if (method !== 0 || packed !== size || start + size > file.length) {
        throw unsafe();
      } else {
        parts.push(file.subarray(start, start + size));
      }
      names.push(file.toString('latin1', cursor + 46, cursor + 46 + file.readUInt16LE(cursor + 28)));
      cursor += 46 + file.readUInt16LE(cursor + 28) + file.readUInt16LE(cursor + 30) + file.readUInt16LE(cursor + 32);
    }
  } catch {
    // Larger than it says, damaged, or pointing outside the file.
    throw unsafe();
  }
  if (!names.includes('[Content_Types].xml')) throw new ImportFileSecurityError('NOT_EXCEL', 'This is not an Excel file. Open it, save it as .xlsx and upload that one.');
  names.forEach((name, i) => {
    if (/\.xml$/i.test(name)) refuseSlowText(parts[i]);
  });
}

/** The last column of Excel, and the last row. */
const MAX_COLUMNS = 16_384;
const MAX_ROWS = 1_048_576;

/** Text the reader needs minutes for, or fills the memory with, though it is short: no program writes any of it. */
function refuseSlowText(part: Buffer): void {
  const refuse = () => new ImportFileSecurityError('UNSAFE_WORKBOOK', SAVE_AGAIN);
  const count = (mark: string, most: number) => {
    let seen = 0;
    for (let at = part.indexOf(mark); at >= 0; at = part.indexOf(mark, at + mark.length)) if ((seen += 1) > most) throw refuse();
    return seen;
  };
  // A sheet has its cells in one place; a second beginning makes the reader look through the rest again for each.
  count('<sheetData', 1);
  if (count('<!--', 1000) > count('-->', 1_000_000)) throw refuse();
  // How far something reaches: columns, repeats, spans. Larger than a sheet is never meant.
  for (const [mark, most] of [['<col ', MAX_COLUMNS], ['ss:Span=', MAX_ROWS], ['ss:Index=', MAX_ROWS], ['ss:Merge', MAX_ROWS], ['colspan=', MAX_COLUMNS], ['rowspan=', MAX_ROWS]] as const) {
    for (let at = part.indexOf(mark); at >= 0; at = part.indexOf(mark, at + mark.length)) {
      const numbers = part.toString('latin1', at, Math.min(part.length, at + 200)).split('>')[0].match(/(?<![\d.])\d{5,}(?=["'\s])/g) ?? [];
      if (numbers.some((n) => Number(n) > most)) throw refuse();
    }
  }
}

/** Walking a sheet costs time for every empty place too, and one stray cell in the last column makes millions of them. */
export const MAX_SHEET_PLACES = 1_000_000;
/** A Master Data import may be a long list. */
const MAX_IMPORT_PLACES = 5_000_000;

/** What is left of the places one request may have walked, over all its files. */
export interface PlacesLeft { places: number }

/** Sheets are walked from their first cell to their last: the range is brought back to the cells that hold something, and a sheet that is still too wide is refused. */
function holdRangesToTheirCells(book: XLSX.WorkBook, left: PlacesLeft): void {
  for (const [name, sheet] of Object.entries(book.Sheets ?? {})) {
    if (!sheet) continue;
    const used = { r: 0, c: 0 };
    let last = '';
    for (const key of Object.keys(sheet)) {
      const cell = sheet[key] as XLSX.CellObject;
      // An empty place that only has a format (read when formulas are asked for) is not something written.
      if (key[0] === '!' || (cell?.t === 'z' && !cell.f)) continue;
      const at = XLSX.utils.decode_cell(key);
      if (at.c > used.c) last = key;
      used.r = Math.max(used.r, at.r);
      used.c = Math.max(used.c, at.c);
    }
    left.places -= (used.r + 1) * (used.c + 1);
    if (left.places < 0 || used.c >= MAX_COLUMNS) {
      throw new ImportFileSecurityError('SHEET_TOO_WIDE', `Sheet "${name.slice(0, 60)}" is too wide to read${last ? `: something is written far from the list, in cell ${last.slice(0, 12)}` : ''}. Delete it, save the file and upload it again.`);
    }
    if (!sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    if ((range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) <= 100_000) continue;
    range.e = { r: Math.max(range.s.r, Math.min(range.e.r, used.r)), c: Math.max(range.s.c, Math.min(range.e.c, used.c)) };
    sheet['!ref'] = XLSX.utils.encode_range(range);
  }
}

/** XLSX.read for a file from outside. Throws ImportFileSecurityError for a dangerous one; the reader's own error for one it cannot read. */
export function readUploadedWorkbook(bytes: Uint8Array, options: XLSX.ParsingOptions, limits: ZipScanLimits = UPLOADED_WORKBOOK_LIMITS, left: PlacesLeft = { places: MAX_SHEET_PLACES }): XLSX.WorkBook {
  if (opensAsZip(bytes)) {
    scanZipWithLimits(bytes, limits);
    refusePartsLargerThanTheySay(bytes);
  } else if (bytes[0] !== 0xd0) {
    // Not a zip and not an old .xls: CSV, or the web page and XML some programs save as .xls.
    refuseSlowText(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  }
  const { result, error, touched } = keepingSharedObjects(() => XLSX.read(bytes, options));
  if (touched) throw new ImportFileSecurityError('UNSAFE_WORKBOOK', SAVE_AGAIN);
  if (error) throw error;
  holdRangesToTheirCells(result!, left);
  return result!;
}

/** The workbook of a Master Data import (.xlsx or .csv, up to 50 MB). */
export function openImportFile(bytes: Buffer, fileName: string): XLSX.WorkBook {
  try {
    validateImportFile(bytes, fileName);
    return readUploadedWorkbook(bytes, { type: 'buffer' }, IMPORT_FILE_LIMITS, { places: MAX_IMPORT_PLACES });
  } catch (err) {
    throw err instanceof ImportFileSecurityError ? Object.assign(err, { http: 400 }) : err;
  }
}
