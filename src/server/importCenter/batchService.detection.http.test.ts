// F1 / D7 / F4 end-to-end through the real routes: upload a small workbook whose sheets mirror the
// real C2 header rows, with NO overrides, and check detection, the RAW_SOURCE_NOT_PROMOTABLE guard,
// and that uploads honour STORAGE_ROOT (not the cwd). DEV database only.

import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { signTestToken } from '../auth';
import { importCenterRouter } from './routes';
import { runPromotion } from './promotion';
import { deleteBatchCascade } from './testFixtures';
import headerFixture from './fixtures/c2HeaderRows.json';

dotenv.config();

const files = (headerFixture as unknown as { files: Record<string, { sheetName: string; headers: string[] }[]> }).files;
const hdr = (file: string, sheet: string) => files[file].find((s) => s.sheetName === sheet)!.headers;
const F1 = 'Energya_C2_Data_1_Cables_Drums.xlsx';

/** rows(i) fabricates a data row for header list h. Type column cycles through `types`. */
function sheetOf(headers: string[], count: number, types: string[] = ['Cable']): (string | number)[][] {
  const out: (string | number)[][] = [headers];
  for (let i = 0; i < count; i++) {
    out.push(headers.map((h, c) => (h === 'Type' ? types[i % types.length] : /Material No|Drum No|Customer Group$|^Put-up$/.test(h) ? `${h.slice(0, 2)}${1000 + i}` : /mm|kg|Cores|Times|Quantity|Edge/.test(h) ? i + c : `v${i}-${c}`)));
  }
  return out;
}

async function buildWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const add = (name: string, rows: (string | number)[][]) => {
    const ws = wb.addWorksheet(name);
    for (const r of rows) ws.addRow(r);
  };
  add('Read Me', [['Energya - C2 data'], ['Made from the C2 data in Energya Cable Design. Prices and costs are left out; this workbook is a test fixture.']]);
  add('Stuff', sheetOf(hdr(F1, 'Drums'), 12)); // sheets are deliberately named with no hint of their type
  add('Items', sheetOf(hdr(F1, 'Put-up to Drums'), 12));
  add('List A', sheetOf(hdr(F1, 'Cables'), 12, ['Cable']));
  add('List B', sheetOf(hdr(F1, 'All Materials'), 12, ['Wire', 'Core', 'Cable', 'Drum']));
  add('Groups', sheetOf(hdr(F1, 'Customer Groups'), 12));
  // The streaming reader needs xl/workbook.xml (and its rels) BEFORE the worksheets in the zip, as
  // Excel writes them; exceljs writes them last, so re-pack in Excel's order.
  const zip = await JSZip.loadAsync(Buffer.from(await wb.xlsx.writeBuffer()));
  const first = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml'];
  const ordered = new JSZip();
  for (const name of [...first, ...Object.keys(zip.files).filter((n) => !first.includes(n))]) {
    const entry = zip.file(name);
    if (entry) ordered.file(name, await entry.async('nodebuffer'));
  }
  return ordered.generateAsync({ type: 'nodebuffer' });
}

async function json(base: string, p: string, init?: RequestInit) {
  const res = await fetch(`${base}${p}`, init);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}

describe('upload detection without overrides, D7 raw-source guard, STORAGE_ROOT', () => {
  let server: http.Server;
  let base = '';
  let token = '';
  let storageRoot = '';
  const prevRoot = process.env.STORAGE_ROOT;
  const batchIds: string[] = [];
  const H = () => ({ Authorization: `Bearer ${token}` });
  const HJ = () => ({ ...H(), 'Content-Type': 'application/json' });

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const [db] = await getPrisma()!.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    assert.equal(db.db, 'energya_dev', `refusing to run against ${db.db}`);
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-storage-root-'));
    process.env.STORAGE_ROOT = storageRoot;
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/import-center', importCenterRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        resolve();
      });
    });
    token = signTestToken({
      id: 'u-detect', name: 'u', userType: 'internal', permissions: { masterData: true },
      permissionCodes: ['MASTER_DATA:IMPORT_BATCH:CREATE', 'MASTER_DATA:IMPORT_BATCH:VIEW'],
    } as never);
  });

  after(async () => {
    await deleteBatchCascade(batchIds);
    if (prevRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevRoot;
    await fs.rm(storageRoot, { recursive: true, force: true });
    await new Promise<void>((r) => server.close(() => r()));
    await disconnectPrisma();
  });

  async function uploadFixture() {
    const c = await json(base, '/api/import-center/batches', { method: 'POST', headers: HJ(), body: '{}' });
    const batchId = c.body.batch.id as string;
    batchIds.push(batchId);
    const up = await json(base, `/api/import-center/batches/${batchId}/files?name=${encodeURIComponent('detect-fixture.xlsx')}`, {
      method: 'PUT', headers: { ...H(), 'Content-Type': 'application/octet-stream' }, body: await buildWorkbook(),
    });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const detail = await json(base, `/api/import-center/batches/${batchId}`, { headers: H() });
    return { batchId, sheets: detail.body.sheets as any[] };
  }

  it('F4: the upload is stored and read under STORAGE_ROOT (temp upload dir included), not cwd/.storage', async () => {
    const { batchId } = await uploadFixture();
    const stored = await getPrisma()!.importSourceFile.findFirst({ where: { batchId }, include: { storedFile: true } });
    await fs.access(path.join(storageRoot, stored!.storedFile.storageKey)); // permanently stored under the override root
    await assert.rejects(fs.access(path.join(process.cwd(), '.storage', stored!.storedFile.storageKey)), 'must not be written under cwd/.storage');
    const leftovers = await fs.readdir(path.join(storageRoot, 'tmp-uploads'));
    assert.equal(leftovers.length, 0, 'temp upload removed');
  });

  it('detects every sheet from its headers alone (sheets renamed), with confidence, and no overrides', async () => {
    const { sheets } = await uploadFixture();
    const by = (n: string) => sheets.find((s) => s.sheetName === n);
    const want: Record<string, { type: string | null; selected: string | null; action: string }> = {
      'Read Me': { type: null, selected: null, action: 'IGNORE' },
      Stuff: { type: 'c2_drum', selected: 'c2_drum', action: 'IMPORT' },
      Items: { type: 'c2_putup_drum', selected: 'c2_putup_drum', action: 'IMPORT' },
      'List A': { type: 'c2_cable', selected: 'c2_cable', action: 'IMPORT' },
      'List B': { type: 'raw_all_materials', selected: null, action: 'RAW_ONLY' },
      Groups: { type: 'raw_customer_groups', selected: null, action: 'RAW_ONLY' },
    };
    for (const [name, w] of Object.entries(want)) {
      const s = by(name);
      assert.ok(s, name);
      assert.equal(s.detectedDataType, w.type, `${name} detected`);
      assert.equal(s.selectedDataType, w.selected, `${name} selected`);
      assert.equal(s.action, w.action, `${name} action`);
      if (w.type) assert.ok(s.detectionConfidence >= 0.8, `${name} confidence ${s.detectionConfidence}`);
    }
  });

  it('D7 guard: a raw-source sheet cannot be set to IMPORT or given a data type (RAW_SOURCE_NOT_PROMOTABLE)', async () => {
    const { batchId, sheets } = await uploadFixture();
    const raw = sheets.find((s) => s.sheetName === 'List B');
    for (const body of [{ action: 'IMPORT' }, { selectedDataType: 'c2_cable' }, { action: 'IMPORT', selectedDataType: 'c2_cable' }]) {
      const r = await json(base, `/api/import-center/batches/${batchId}/sheets/${raw.id}`, { method: 'PATCH', headers: HJ(), body: JSON.stringify(body) });
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.code, 'RAW_SOURCE_NOT_PROMOTABLE');
    }
    const ok = await json(base, `/api/import-center/batches/${batchId}/sheets/${raw.id}`, { method: 'PATCH', headers: HJ(), body: JSON.stringify({ action: 'IGNORE' }) });
    assert.equal(ok.status, 200);
    const after = await getPrisma()!.importSourceSheet.findUnique({ where: { id: raw.id } });
    assert.equal(after!.selectedDataType, null);
  });

  it('D7 defense in depth: even if the DB is forced to IMPORT/c2_cable, validate refuses and promotion never reads the sheet', async () => {
    const { batchId, sheets } = await uploadFixture();
    const raw = sheets.find((s) => s.sheetName === 'List B');
    const prisma = getPrisma()!;
    await prisma.importSourceSheet.update({ where: { id: raw.id }, data: { action: 'IMPORT', selectedDataType: 'c2_cable' } });
    const v = await json(base, `/api/import-center/batches/${batchId}/validate`, { method: 'POST', headers: HJ(), body: '{}' });
    assert.equal(v.status, 400, JSON.stringify(v.body));
    assert.equal(v.body.code, 'RAW_SOURCE_NOT_PROMOTABLE');
    // Promotion: stage a row by hand under the forced sheet and prove the planner does not read it as a cable row.
    await prisma.importSourceRow.create({
      data: { batchId, sheetId: raw.id, rowNumber: 2, rawJson: {}, normalizedJson: { materialNumber: 'ZZ-RAW-1' } as never, status: 'VALID' },
    });
    const dry = await runPromotion(batchId, 'dry');
    assert.equal(dry.entities.c2_cable.rows, 0, 'raw-source sheet rows are not planned as cable rows');
    assert.equal(dry.entities.c2_cable.toInsert, 0);
  });
});
