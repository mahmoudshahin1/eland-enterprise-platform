import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { ImportFileSecurityError } from '../services/importFileSecurity';
import { keepingSharedObjects, readUploadedWorkbook } from './safeWorkbook';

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
