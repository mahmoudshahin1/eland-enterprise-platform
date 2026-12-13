// Import wizard read endpoints (Task 11): catalog, mapping view, issues paging, job status, list summary,
// duplicate-fingerprint warning, and the D1 Material No. mapping guard. Each with its 403 cases.

import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { signTestToken } from '../auth';
import { importCenterRouter } from './routes';
import { isMaterialNumberHeader } from './batchService';
import { deleteBatchCascade } from './testFixtures';

dotenv.config();

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const FILE_1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');

async function exists(p: string) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, base: `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}` });
    });
  });
}

async function json(base: string, p: string, init?: RequestInit) {
  const res = await fetch(`${base}${p}`, init);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}

const perms = (codes: string[]) => ({ id: 'u', name: 'u', userType: 'internal', permissions: { masterData: true }, permissionCodes: codes });

describe('Import wizard read endpoints', () => {
  let base = '';
  let server: http.Server;
  let admin = '';
  let viewer = '';
  let customer = '';
  const batchIds: string[] = [];
  const jobIds: string[] = [];
  const H = (t: string) => ({ Authorization: `Bearer ${t}` });
  const HJ = (t: string) => ({ ...H(t), 'Content-Type': 'application/json' });

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const app = express();
    app.use(express.json({ limit: '70mb' }));
    app.use('/api/import-center', importCenterRouter);
    ({ server, base } = await listen(app));
    admin = signTestToken({ ...perms(['MASTER_DATA:IMPORT_BATCH:CREATE', 'MASTER_DATA:IMPORT_BATCH:VIEW']), id: 'u-wiz-admin' } as never);
    viewer = signTestToken({ ...perms(['MASTER_DATA:IMPORT_BATCH:VIEW']), id: 'u-wiz-viewer' } as never);
    customer = signTestToken({ id: 'u-wiz-cust', name: 'c', userType: 'customer', permissions: {}, permissionCodes: [] } as never);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && jobIds.length) await prisma.backgroundJob.deleteMany({ where: { id: { in: jobIds } } });
    await deleteBatchCascade(batchIds);
    await new Promise<void>((r) => server.close(() => r()));
    await disconnectPrisma();
  });

  it('isMaterialNumberHeader recognises Material No. spellings and nothing else', () => {
    for (const h of ['Material No.', 'material no', 'Material Number', 'MaterialNo', 'Mat No', ' Material  No. ']) assert.equal(isMaterialNumberHeader(h), true, h);
    for (const h of ['Item Code', 'Customer Code', 'C2 No.', 'Material Group', 'Component No.']) assert.equal(isMaterialNumberHeader(h), false, h);
  });

  it('customer tokens get 403 on every new read endpoint; a no-permission internal user gets 403 too', async () => {
    const none = signTestToken(perms([]) as never);
    for (const token of [customer, none]) {
      for (const p of ['/catalog', '/batches/x/issues', '/batches/x/sheets/y/mapping', '/batches/x/jobs/z']) {
        const r = await json(base, `/api/import-center${p}`, { headers: H(token) });
        assert.equal(r.status, 403, `${p} -> ${r.status}`);
      }
    }
  });

  it('GET /catalog lists every data type with its label', async () => {
    const r = await json(base, '/api/import-center/catalog', { headers: H(viewer) });
    assert.equal(r.status, 200);
    const keys = r.body.dataTypes.map((d: { key: string }) => d.key);
    for (const k of ['c2_cable', 'c2_drum', 'c2_mbom']) assert.ok(keys.includes(k), k);
    assert.equal(r.body.dataTypes.find((d: { key: string }) => d.key === 'c2_cable').label, 'Cable Master');
  });

  it('upload returns size + duplicates; mapping view flags Material No.; D1 blocks Material No. -> itemCode/customerCode', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const bytes = await fs.readFile(FILE_1);
    const upload = async (batchId: string) =>
      json(base, `/api/import-center/batches/${batchId}/files?name=${encodeURIComponent('Energya_C2_Data_1_Cables_Drums.xlsx')}`, {
        method: 'PUT',
        headers: { ...H(admin), 'Content-Type': 'application/octet-stream' },
        body: bytes,
      });
    const mk = async () => {
      const c = await json(base, '/api/import-center/batches', { method: 'POST', headers: HJ(admin), body: '{}' });
      batchIds.push(c.body.batch.id);
      return c.body.batch.id as string;
    };
    const first = await mk();
    const up1 = await upload(first);
    assert.equal(up1.status, 200, JSON.stringify(up1.body));
    assert.equal(up1.body.file.sizeBytes, bytes.length);
    assert.match(up1.body.file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Array.isArray(up1.body.duplicates) && !up1.body.duplicates.some((d: { batchId: string }) => d.batchId === first), 'a batch is never its own duplicate (DEV may hold earlier batches of this file)');

    const second = await mk();
    const up2 = await upload(second);
    assert.equal(up2.status, 200);
    assert.equal(up2.body.duplicates.length >= 1, true);
    assert.ok(up2.body.duplicates.some((d: { batchId: string }) => d.batchId === first), 'duplicate warning names the earlier batch');

    const detail = await json(base, `/api/import-center/batches/${first}`, { headers: H(viewer) });
    const sheet = detail.body.sheets.find((s: { sheetName: string }) => s.sheetName === 'All Materials');
    await json(base, `/api/import-center/batches/${first}/sheets/${sheet.id}`, { method: 'PATCH', headers: HJ(admin), body: JSON.stringify({ action: 'IMPORT', selectedDataType: 'c2_cable' }) });

    const view = await json(base, `/api/import-center/batches/${first}/sheets/${sheet.id}/mapping`, { headers: H(viewer) });
    assert.equal(view.status, 200, JSON.stringify(view.body));
    const materialCol = view.body.columns.find((c: { header: string }) => c.header === 'Material No.');
    assert.equal(materialCol.materialNumberColumn, true);
    assert.equal(view.body.columns.filter((c: { materialNumberColumn: boolean }) => c.materialNumberColumn).length >= 1, true);
    const proposal = view.body.proposals.find((p: { sourceHeader: string }) => p.sourceHeader === 'Material No.');
    assert.equal(proposal.targetField, 'materialNumber');
    assert.ok(view.body.fields.some((f: { key: string; required: boolean }) => f.key === 'materialNumber' && f.required === true));
    assert.ok(view.body.proposals.every((p: { targetField: string | null }) => p.targetField !== 'itemCode' && p.targetField !== 'customerCode'), 'D1: never auto-proposed');

    for (const forbidden of ['itemCode', 'customerCode']) {
      const bad = await json(base, `/api/import-center/batches/${first}/sheets/${sheet.id}/mapping`, {
        method: 'PUT',
        headers: HJ(admin),
        body: JSON.stringify({ columns: [{ sourceColumnKey: materialCol.key, targetField: forbidden, confirm: true }] }),
      });
      assert.equal(bad.status, 422, forbidden);
      assert.equal(bad.body.code, 'MAPPING_INVALID');
      assert.match(bad.body.error, /D1/);
    }
    const good = await json(base, `/api/import-center/batches/${first}/sheets/${sheet.id}/mapping`, {
      method: 'PUT',
      headers: HJ(admin),
      body: JSON.stringify({ columns: [{ sourceColumnKey: materialCol.key, targetField: 'materialNumber', confirm: true }] }),
    });
    assert.equal(good.status, 200, JSON.stringify(good.body));
    const after = await json(base, `/api/import-center/batches/${first}/sheets/${sheet.id}/mapping`, { headers: H(viewer) });
    assert.equal(after.body.decisions.find((d: { sourceColumnKey: string }) => d.sourceColumnKey === materialCol.key).status, 'CONFIRMED');

    // ---- issues paging/filters on this batch's sheet (rows + issues inserted directly) ----
    const prisma = getPrisma()!;
    const rows = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        prisma.importSourceRow.create({ data: { batchId: first, sheetId: sheet.id, rowNumber: 1000 + n, rawJson: {}, status: n <= 3 ? 'ERROR' : 'VALID' } })
      )
    );
    await prisma.validationIssue.createMany({
      data: [
        ...[1, 2, 3].map((n) => ({ batchId: first, sheetId: sheet.id, rowId: rows[n - 1].id, rowNumber: 1000 + n, severity: 'ERROR', code: 'MISSING_REQUIRED', message: `missing ${n}` })),
        ...[4, 5].map((n) => ({ batchId: first, sheetId: sheet.id, rowId: rows[n - 1].id, rowNumber: 1000 + n, severity: 'WARNING', code: 'NEGATIVE_VALUE', message: `neg ${n}` })),
      ],
    });
    const all = await json(base, `/api/import-center/batches/${first}/issues?pageSize=2&page=2`, { headers: H(viewer) });
    assert.equal(all.status, 200);
    assert.equal(all.body.total, 5);
    assert.equal(all.body.issues.length, 2);
    assert.equal(all.body.page, 2);
    assert.deepEqual(all.body.bySeverity, { ERROR: 3, WARNING: 2 });
    assert.deepEqual(all.body.byCode.map((c: { code: string; count: number }) => [c.code, c.count]), [['MISSING_REQUIRED', 3], ['NEGATIVE_VALUE', 2]]);
    assert.equal(all.body.rowStatusCounts.ERROR, 3);
    assert.equal(all.body.rowStatusCounts.VALID, 2);
    assert.equal(all.body.issues[0].sheetName, 'All Materials');
    const sev = await json(base, `/api/import-center/batches/${first}/issues?severity=WARNING`, { headers: H(viewer) });
    assert.equal(sev.body.total, 2);
    const code = await json(base, `/api/import-center/batches/${first}/issues?code=MISSING_REQUIRED&sheetId=${sheet.id}`, { headers: H(viewer) });
    assert.equal(code.body.total, 3);
    const capped = await json(base, `/api/import-center/batches/${first}/issues?pageSize=99999`, { headers: H(viewer) });
    assert.equal(capped.body.pageSize, 200);
    const other = await json(base, `/api/import-center/batches/${second}/issues`, { headers: H(viewer) });
    assert.equal(other.body.total, 0, 'issues are scoped to their batch');

    // ---- list summary: no heavy JSON, master database surfaced ----
    await prisma.importBatch.update({
      where: { id: first },
      data: { metricsJson: { masterSnapshot: { databaseName: 'energya_dev' }, dryRun: { totals: { toInsert: 1, toUpdate: 0, unchanged: 2, held: 3 }, entities: { big: 'x' } } } },
    });
    const list = await json(base, '/api/import-center/batches?pageSize=100', { headers: H(viewer) });
    const row = list.body.batches.find((b: { id: string }) => b.id === first);
    assert.equal(row.masterDatabase, 'energya_dev');
    assert.deepEqual(row.dryRunTotals, { toInsert: 1, toUpdate: 0, unchanged: 2, held: 3 });
    for (const heavy of ['metricsJson', 'errorsJson', 'warningsJson', 'failureJson']) assert.equal(heavy in row, false, `${heavy} must not be listed`);

    // ---- job status is scoped to the batch and to IMPORT_* jobs ----
    const prismaJob = await prisma.backgroundJob.create({ data: { type: 'IMPORT_DRY_RUN', payload: { batchId: first }, priority: -1000, runAfter: new Date(Date.now() + 86_400_000) } });
    const foreign = await prisma.backgroundJob.create({ data: { type: 'HEALTHCHECK', payload: { batchId: first }, priority: -1000, runAfter: new Date(Date.now() + 86_400_000) } });
    jobIds.push(prismaJob.id, foreign.id);
    const ok = await json(base, `/api/import-center/batches/${first}/jobs/${prismaJob.id}`, { headers: H(viewer) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.job.status, 'QUEUED');
    assert.equal((await json(base, `/api/import-center/batches/${second}/jobs/${prismaJob.id}`, { headers: H(viewer) })).status, 404);
    assert.equal((await json(base, `/api/import-center/batches/${first}/jobs/${foreign.id}`, { headers: H(viewer) })).status, 404);
  });
});
