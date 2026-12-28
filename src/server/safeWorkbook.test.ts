import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { ImportFileSecurityError } from '../domain/importFileSecurity';
import { readCableDocuments, readIntakeFileLines } from './cableLibrary/cableDocumentReader';
import { readCableFiles } from './cableLibrary/cableImportFiles';
import { readCableImportWorkbook } from './cableLibrary/cableImportWorkbook';
import { mapErrorToHttp } from './httpErrorMapper';
import { keepingSharedObjects, openImportFile, readUploadedWorkbook } from './safeWorkbook';

// The zip part of the reader, to write a file that no spreadsheet program would.
const { CFB } = createRequire(import.meta.url)('xlsx') as typeof XLSX;

function workbookBytes(rows: unknown[][], edit?: (path: string, text: string) => string): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet.A1.c = [{ a: 'x', t: 'a note' }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'S');
  const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  if (!edit) return bytes;
  const zip = CFB.read(bytes, { type: 'buffer' });
  zip.FullPaths.forEach((path, i) => {
    const entry = zip.FileIndex[i];
    if (!entry.content || !/\.xml$/.test(path)) return;
    const text = Buffer.from(entry.content as Uint8Array).toString('utf8');
    const changed = edit(path, text);
    if (changed === text) return;
    entry.content = Buffer.from(changed);
    entry.size = entry.content.length;
  });
  return Buffer.from(CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true } as never) as Uint8Array);
}

describe('Reading a workbook somebody sent', () => {
  it('reads an ordinary workbook', () => {
    const book = readUploadedWorkbook(workbookBytes([['Cable', 'Km'], ['NYY 4x70', 2]]), { type: 'buffer' });
    assert.deepEqual(XLSX.utils.sheet_to_json(book.Sheets.S, { header: 1 }), [['Cable', 'Km'], ['NYY 4x70', 2]]);
  });

  it('a workbook made to change the objects of the whole server is refused, and leaves nothing behind', () => {
    const bad = workbookBytes([['a']], (path, text) => (/comments/.test(path) ? text.replace(/ref="A1"/g, 'ref="__proto__"') : text));
    // The reader itself is still open to it: when this stops failing, the reader was replaced and the guard can go.
    const raw = keepingSharedObjects(() => XLSX.read(bad, { type: 'buffer' }));
    assert.equal(raw.touched, true);
    assert.throws(() => readUploadedWorkbook(bad, { type: 'buffer' }), (err: unknown) => err instanceof ImportFileSecurityError && err.code === 'UNSAFE_WORKBOOK');
    assert.equal(({} as Record<string, unknown>).c, undefined);
    assert.deepEqual(Object.keys(Object.prototype), []);
  });

  /** The same workbook with 40 MB of spaces in its sheet; `says` is the size its table of contents gives for that sheet. */
  function swollen(says?: number): Buffer {
    const bytes = workbookBytes([['a']], (path, text) => (/sheet1/.test(path) ? `${text}${' '.repeat(40_000_000)}` : text));
    let cursor = bytes.readUInt32LE(bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16);
    while (bytes.readUInt32LE(cursor) === 0x02014b50) {
      if (says && bytes.readUInt32LE(cursor + 24) > 30_000_000) bytes.writeUInt32LE(says, cursor + 24);
      cursor += 46 + bytes.readUInt16LE(cursor + 28) + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
    }
    return bytes;
  }
  const refusal = (bytes: Buffer) => {
    try {
      readUploadedWorkbook(bytes, { type: 'buffer' });
      return null;
    } catch (err) {
      return err instanceof ImportFileSecurityError ? err.code : String(err);
    }
  };

  it('a small file that unpacks to a very large one is refused before it is unpacked, also when it hides its size', () => {
    assert.ok(swollen().length < 1_000_000);
    assert.equal(refusal(swollen(200 * 1024 * 1024)), 'ZIP_UNCOMPRESSED_LIMIT');
    assert.equal(refusal(swollen(5_000)), 'ZIP_SIZE_MISMATCH');
  });

  /** 40 MB of spaces, hidden in ways the check of the table of contents does not see but the reader opens. */
  it('hiding the size in another way does not help', () => {
    const END = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    const big = swollen();
    const central = (bytes: Buffer) => {
      let cursor = bytes.readUInt32LE(bytes.lastIndexOf(END) + 16);
      while (bytes.readUInt32LE(cursor + 24) < 30_000_000) cursor += 46 + bytes.readUInt16LE(cursor + 28) + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
      return cursor;
    };
    // The table says a smaller packed size, so unpacking by it stops early; the part itself says "sizes come later".
    const cutShort = Buffer.from(big);
    const at = central(cutShort);
    cutShort.writeUInt32LE(100, at + 20);
    cutShort.writeUInt32LE(5_000, at + 24);
    const local = cutShort.readUInt32LE(at + 42);
    cutShort.writeUInt16LE(cutShort.readUInt16LE(local + 6) | 8, local + 6);
    cutShort.writeUInt32LE(0, local + 18);
    cutShort.writeUInt32LE(0, local + 22);
    assert.equal(refusal(cutShort), 'ZIP_SIZE_MISMATCH');
    // Two sizes for one part: the reader takes the one beside the part, and makes room for it.
    const twoSizes = Buffer.from(workbookBytes([['a']]));
    twoSizes.writeUInt32LE(3_000_000_000, twoSizes.readUInt32LE(twoSizes.readUInt32LE(twoSizes.lastIndexOf(END) + 16) + 42) + 22);
    assert.equal(refusal(twoSizes), 'ZIP_SIZE_MISMATCH');
    // A second end mark in the last bytes, where a whole record has no room.
    const twoEnds = Buffer.concat([workbookBytes([['a']]), Buffer.alloc(4), END, Buffer.alloc(12)]);
    assert.equal(refusal(twoEnds), 'ZIP_SIZE_MISMATCH');
    // Another first mark than a zip usually has.
    const otherStart = Buffer.from(swollen(5_000));
    otherStart[2] = 5;
    otherStart[3] = 6;
    assert.equal(refusal(otherStart), 'ZIP_SIZE_MISMATCH');
  });

  it('short files that take the reader minutes, or fill the memory, are refused before it starts', () => {
    const edited = (change: (sheet: string) => string) => workbookBytes([['Cable', 'Km'], ['NYY 4x70', 2]], (path, text) => (/sheet1/.test(path) ? change(text) : text));
    const started = Date.now();
    // Two counts of its parts, of which the reader takes the other one.
    const twoCounts = Buffer.from(workbookBytes([['a']]));
    twoCounts.writeUInt16LE(1, twoCounts.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 10);
    assert.equal(refusal(twoCounts), 'INVALID_ZIP');
    assert.equal(refusal(edited((x) => x.replace('<sheetData>', '<cols><col min="1" max="20000000" width="9"/></cols><sheetData>'))), 'UNSAFE_WORKBOOK');
    assert.equal(refusal(edited((x) => x + '<sheetData>'.repeat(20_000))), 'UNSAFE_WORKBOOK');
    assert.equal(refusal(Buffer.from(`<?xml version="1.0"?><Workbook>${'<!--'.repeat(50_000)}`)), 'UNSAFE_WORKBOOK');
    assert.equal(refusal(Buffer.from('<?xml version="1.0"?><Workbook xmlns:ss="urn:x"><Worksheet ss:Name="a"><Table><Column ss:Span="5000000"/></Table></Worksheet></Workbook>')), 'UNSAFE_WORKBOOK');
    const ods = XLSX.write(XLSX.read(workbookBytes([['a']]), { type: 'buffer' }), { type: 'buffer', bookType: 'ods' }) as Buffer;
    assert.equal(refusal(ods), 'NOT_EXCEL');
    assert.ok(Date.now() - started < 3_000);
    // What programs do write is read: whole columns with a width, a format on an empty far cell, and a file that others save as .xls.
    assert.equal(refusal(edited((x) => x.replace('<sheetData>', '<cols><col min="3" max="16384" width="9"/></cols><sheetData>'))), null);
    assert.equal(refusal(edited((x) => x.replace('</sheetData>', '<row r="400"><c r="XFD400" s="0"/></row></sheetData>'))), null);
    for (const bookType of ['xls', 'xlml', 'csv', 'xlsb'] as const) assert.equal(refusal(XLSX.write(XLSX.read(workbookBytes([['a', 1]]), { type: 'buffer' }), { type: 'buffer', bookType }) as Buffer), null, bookType);
    // Several files of one request share one limit.
    const left = { places: 5 };
    readUploadedWorkbook(workbookBytes([['a', 'b'], [1, 2]]), { type: 'buffer' }, undefined, left);
    assert.throws(() => readUploadedWorkbook(workbookBytes([['a', 'b'], [1, 2]]), { type: 'buffer' }, undefined, left), /too wide/);
  });

  it('a column width with a fraction, as Excel and the own template write it, is read', () => {
    const edited = (cols: string) => workbookBytes([['Cable', 'Km']], (path, text) => (/sheet1/.test(path) ? text.replace('<sheetData>', `<cols>${cols}</cols><sheetData>`) : text));
    assert.equal(refusal(edited('<col min="1" max="1" width="9.140625" customWidth="1"/><col min="2" max="2" width="20.7109375" customWidth="1"/>')), null);
    // A whole number that large is still refused.
    assert.equal(refusal(edited('<col min="1" max="20000000" width="9.140625"/>')), 'UNSAFE_WORKBOOK');
  });

  it('a sheet with a stray cell in the last column is refused with its place, not walked cell by cell', () => {
    const stray = (cell: string, ref: string) => workbookBytes([['Cable', 'Km'], ['NYY 4x70', 2]], (path, text) =>
      /sheet1/.test(path) ? text.replace(/<dimension[^>]*>/, `<dimension ref="${ref}"/>`).replace('</sheetData>', `<row r="${cell.replace(/\D/g, '')}"><c r="${cell}"><v>1</v></c></row></sheetData>`) : text);
    assert.throws(() => readUploadedWorkbook(stray('XFD4999', 'A1:XFD4999'), { type: 'buffer' }), /cell XFD4999/);
    // An empty far range alone (formats, no values) is only cut back.
    const wide = workbookBytes([['Cable', 'Km'], ['NYY 4x70', 2]], (path, text) => (/sheet1/.test(path) ? text.replace(/<dimension[^>]*>/, '<dimension ref="A1:XFD1048576"/>') : text));
    const started = Date.now();
    assert.deepEqual(XLSX.utils.sheet_to_json(readUploadedWorkbook(wide, { type: 'buffer' }).Sheets.S, { header: 1 }), [['Cable', 'Km'], ['NYY 4x70', 2]]);
    assert.ok(Date.now() - started < 2_000);
  });

  it('every page that takes a workbook refuses a dangerous one, and says what to do', async () => {
    const bad = swollen(5_000);
    const contentBase64 = bad.toString('base64');
    const said = /save it as a new file/;
    assert.throws(() => readIntakeFileLines({ name: 'boq.xlsx', contentBase64 }, []), said);
    assert.match((await readCableDocuments([{ name: 'boq.xlsx', contentBase64 }])).warnings.join(), said);
    assert.throws(() => readCableImportWorkbook(bad), said);
    // This one reads the material codes first, so it needs the database.
    if (process.env.DATABASE_URL) assert.match((await readCableFiles([{ fileName: 'bom.xlsx', contentBase64 }], new Map())).notRead.map((n) => JSON.stringify(n)).join(), said);
    assert.throws(() => openImportFile(bad, 'cables.xlsx'), (err: Error & { http?: number }) => said.test(err.message) && err.http === 400);
    const mapped = mapErrorToHttp(new ImportFileSecurityError('UNSAFE_WORKBOOK', 'Save it again.'));
    assert.deepEqual([mapped.status, mapped.body.error], [422, 'Save it again.']);
  });

  it('puts back what was replaced on a shared object, and passes on the error of the work', () => {
    const original = Array.prototype.join;
    const { touched, error } = keepingSharedObjects(() => {
      Array.prototype.join = (() => 'x') as never;
      throw new Error('stopped');
    });
    assert.equal(touched, true);
    assert.equal((error as Error).message, 'stopped');
    assert.equal(Array.prototype.join, original);
  });
});
