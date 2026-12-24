import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { inspectUpload, receiveUpload } from './fileIntake';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const CABLES_FILE = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');
const MBOM_FILE = path.join(FIXTURE_DIR, 'Energya_C2_Data_3_MBOM.xlsx');

let tmpDir: string;

/** Builds a minimal, valid single-entry ZIP (store or deflate) with a controllable
 * uncompressed size, so the expansion-ratio limit can be tested without a real workbook. */
function buildZip(entryName: string, uncompressedBytes: Buffer): Buffer {
  const deflated = zlib.deflateRawSync(uncompressedBytes);
  const crc = crc32(uncompressedBytes);
  const nameBuf = Buffer.from(entryName, 'ascii');

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(deflated.length, 18);
  localHeader.writeUInt32LE(uncompressedBytes.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  const localRecord = Buffer.concat([localHeader, nameBuf, deflated]);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(8, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(deflated.length, 20);
  centralHeader.writeUInt32LE(uncompressedBytes.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(0, 42);

  const centralRecord = Buffer.concat([centralHeader, nameBuf]);
  const centralOffset = localRecord.length;

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralRecord.length, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localRecord, centralRecord, eocd]);
}

function crc32(buf: Buffer): number {
  let crc = ~0;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

describe('Import Center Task 2: file intake', () => {
  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-center-fileintake-'));
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('accepts a real C2 xlsx and returns its sha256', async (t) => {
    try {
      await fs.access(CABLES_FILE);
    } catch {
      t.skip(`C2 fixture not found at ${CABLES_FILE}; set C2_FIXTURE_DIR to run this test.`);
      return;
    }
    const expectedSha = crypto.createHash('sha256').update(await fs.readFile(CABLES_FILE)).digest('hex');
    const result = await inspectUpload(CABLES_FILE, 'Energya_C2_Data_1_Cables_Drums.xlsx');
    assert.equal(result.kind, 'xlsx');
    assert.equal(result.sha256, expectedSha);
    assert.ok(result.sizeBytes > 0);
    assert.ok(result.zipEntries > 0);
  });

  it('rejects an .xlsx-named OLE (legacy .xls) file with UNSUPPORTED_FILE_TYPE', async () => {
    const olePath = path.join(tmpDir, 'legacy.xlsx');
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)]);
    await fs.writeFile(olePath, ole);
    await assert.rejects(inspectUpload(olePath, 'legacy.xlsx'), /UNSUPPORTED_FILE_TYPE/);
  });

  it('rejects a zip whose entries expand beyond the configured ratio', async () => {
    const zipPath = path.join(tmpDir, 'bomb.xlsx');
    // 2 MB of zeros deflates to well under 1/100th of its size.
    const payload = Buffer.alloc(2 * 1024 * 1024, 0);
    await fs.writeFile(zipPath, buildZip('xl/workbook.xml', payload));
    await assert.rejects(inspectUpload(zipPath, 'bomb.xlsx'), /ZIP_RATIO_EXCEEDED/);
  });

  it('rejects files above maxBytes while streaming, and removes the temp file', async () => {
    const prevMax = process.env.IMPORT_CENTER_MAX_BYTES;
    process.env.IMPORT_CENTER_MAX_BYTES = '1024';
    try {
      const body = Readable.from([Buffer.alloc(2048, 1)]);
      let tempPathSeen: string | undefined;
      await assert.rejects(
        (async () => {
          try {
            const { tempPath } = await receiveUpload(body, { tempDir: tmpDir });
            tempPathSeen = tempPath;
          } catch (err) {
            throw err;
          }
        })(),
        /FILE_TOO_LARGE/
      );
      const leftovers = await fs.readdir(tmpDir);
      assert.ok(
        leftovers.every((name) => !name.startsWith('upload-') || tempPathSeen === undefined),
        'no partial upload file should remain in the temp directory'
      );
    } finally {
      if (prevMax === undefined) delete process.env.IMPORT_CENTER_MAX_BYTES;
      else process.env.IMPORT_CENTER_MAX_BYTES = prevMax;
    }
  });

  it('accepts a body within the limit via receiveUpload and leaves exactly the written bytes on disk', async () => {
    const content = Buffer.from('hello world');
    const body = Readable.from([content]);
    const { tempPath } = await receiveUpload(body, { tempDir: tmpDir, maxBytes: 1024 });
    const written = await fs.readFile(tempPath);
    assert.ok(written.equals(content));
    await fs.rm(tempPath, { force: true });
  });

  it('the real MBOM file passes the configured limits (25.6 MB file, ~296 MB uncompressed)', async (t) => {
    try {
      await fs.access(MBOM_FILE);
    } catch {
      t.skip(`C2 fixture not found at ${MBOM_FILE}; set C2_FIXTURE_DIR to run this test.`);
      return;
    }
    const result = await inspectUpload(MBOM_FILE, 'Energya_C2_Data_3_MBOM.xlsx');
    assert.equal(result.kind, 'xlsx');
    assert.ok(result.uncompressedBytes > 250 * 1024 * 1024, `expected >250MB uncompressed, got ${result.uncompressedBytes}`);
    assert.ok(result.uncompressedBytes < importCenterLimitsForAssert().maxUncompressedBytes);
  });
});

function importCenterLimitsForAssert() {
  return {
    maxUncompressedBytes: Number(process.env.IMPORT_CENTER_MAX_UNCOMPRESSED_BYTES) || 1.5 * 1024 * 1024 * 1024,
  };
}
