const XLSX_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const ZIP_CENTRAL_MAGIC = 0x02014b50;
const ZIP_END_MAGIC = 0x06054b50;

export const IMPORT_FILE_LIMITS = {
  maxBytes: 50 * 1024 * 1024,
  maxZipEntries: 10_000,
  maxUncompressedBytes: 300 * 1024 * 1024,
  maxExpansionRatio: 100,
};

export class ImportFileSecurityError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'ImportFileSecurityError';
  }
}

/** Pure, reusable across callers with their own byte limits (e.g. Import Center's fileIntake.ts,
 * which accepts larger files than this module's own 50 MB default). Never duplicate this parsing. */
export function extensionOfFileName(sourceFile: string): string {
  const clean = sourceFile.split(/[?#]/, 1)[0].toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

export function hasZipSignature(bytes: Uint8Array): boolean {
  return XLSX_MAGIC.every((value, index) => bytes[index] === value);
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

export interface ZipScanLimits {
  maxZipEntries: number;
  maxUncompressedBytes: number;
  maxExpansionRatio: number;
}

export interface ZipScanResult {
  entries: number;
  uncompressedBytes: number;
}

/** Walks the ZIP central directory once; never inflates entry contents. Returns the counted
 * entries and total uncompressed size so a caller can report them, as well as enforcing the
 * limits while scanning (fails fast on the offending entry rather than after a full pass). */
export function scanZipWithLimits(bytes: Uint8Array, limits: ZipScanLimits): ZipScanResult {
  const lowerBound = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= lowerBound; i -= 1) {
    if (readU32(bytes, i) === ZIP_END_MAGIC) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportFileSecurityError('INVALID_ZIP', 'The Excel file has no valid ZIP end record.');
  const entries = readU16(bytes, eocd + 10);
  // A file in one piece says the same count twice and has no other disk. Another reader may go by the other count.
  if (readU16(bytes, eocd + 8) !== entries || readU32(bytes, eocd + 4) !== 0) {
    throw new ImportFileSecurityError('INVALID_ZIP', 'The workbook ZIP directory is invalid.');
  }
  const centralSize = readU32(bytes, eocd + 12);
  const centralOffset = readU32(bytes, eocd + 16);
  if (entries > limits.maxZipEntries) {
    throw new ImportFileSecurityError('ZIP_ENTRY_LIMIT', 'The workbook contains too many ZIP entries.');
  }
  if (centralOffset + centralSize > bytes.length) {
    throw new ImportFileSecurityError('INVALID_ZIP', 'The workbook ZIP directory is truncated.');
  }
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entries; index += 1) {
    if (readU32(bytes, cursor) !== ZIP_CENTRAL_MAGIC) {
      throw new ImportFileSecurityError('INVALID_ZIP', 'The workbook ZIP directory is invalid.');
    }
    const compressed = readU32(bytes, cursor + 20);
    const uncompressed = readU32(bytes, cursor + 24);
    const nameLength = readU16(bytes, cursor + 28);
    const extraLength = readU16(bytes, cursor + 30);
    const commentLength = readU16(bytes, cursor + 32);
    const recordSize = 46 + nameLength + extraLength + commentLength;
    if (cursor + recordSize > bytes.length) throw new ImportFileSecurityError('INVALID_ZIP', 'The workbook ZIP directory is truncated.');
    totalUncompressed += uncompressed;
    if (totalUncompressed > limits.maxUncompressedBytes) {
      throw new ImportFileSecurityError('ZIP_UNCOMPRESSED_LIMIT', 'The workbook expands beyond the allowed size.');
    }
    if (compressed > 0 && uncompressed / compressed > limits.maxExpansionRatio) {
      throw new ImportFileSecurityError('ZIP_EXPANSION_LIMIT', 'The workbook contains an unsafe compression ratio.');
    }
    cursor += recordSize;
  }
  return { entries, uncompressedBytes: totalUncompressed };
}

export function validateImportFile(bytes: Uint8Array, sourceFile: string): void {
  if (!bytes.length || bytes.length > IMPORT_FILE_LIMITS.maxBytes) {
    throw new ImportFileSecurityError('FILE_SIZE_LIMIT', 'Import files must be non-empty and no larger than 50 MB.');
  }
  const extension = extensionOfFileName(sourceFile);
  if (['.xls', '.xlsm', '.xlsb'].includes(extension)) {
    throw new ImportFileSecurityError('UNSUPPORTED_EXTENSION', 'Only .xlsx and .csv imports are supported.');
  }
  if (extension && !['.xlsx', '.csv'].includes(extension)) {
    throw new ImportFileSecurityError('UNSUPPORTED_EXTENSION', 'Only .xlsx and .csv imports are supported.');
  }
  if (extension === '.csv') return;
  if (!hasZipSignature(bytes)) throw new ImportFileSecurityError('INVALID_SIGNATURE', 'The .xlsx file does not have a valid ZIP signature.');
  scanZipWithLimits(bytes, IMPORT_FILE_LIMITS);
}
