// Task 9: promotion (dry run + execute), checkpoint/resume, rollback and HTTP/worker wiring.
// DEV database only; every master row used here is a unique-prefix test row removed in after().

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { signTestToken } from '../auth';
import { runOnce } from '../jobs/jobRunner';
import { approveBatch, executeBatch, startRollback, submitBatch } from './batchService';
import { runDryRunJob, runExecuteBatchJob } from './jobs';
import { rollbackBatch } from './rollback';
import { runPromotion } from './promotion';
import { buildRelations } from './relations';
import { importCenterRouter } from './routes';

dotenv.config();

const P = `P9T${Date.now().toString(36)}`;
const actorA = { id: 'u-promo-a', name: 'Maker', email: 'maker@import.center' };
const actorB = { id: 'u-promo-b', name: 'Checker', email: 'checker@import.center' };

type RowSpec = {
  n: Record<string, unknown>;
  status?: 'VALID' | 'WARNING' | 'ERROR' | 'DUPLICATE';
  issues?: { severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; field?: string }[];
};
type Sheets = Partial<Record<'c2_cable' | 'c2_drum' | 'c2_putup_drum' | 'c2_drum_usage' | 'c2_dbom' | 'c2_dbom_item' | 'c2_routing' | 'c2_mbom', RowSpec[]>>;

const batchIds: string[] = [];
const storedFileIds: string[] = [];

function prisma() {
  return getPrisma()!;
}

async function makeBatch(sheets: Sheets, lifecycleStatus: 'VALIDATED' | 'DRAFT' = 'VALIDATED'): Promise<{ id: string; batchNumber: string; rowIds: Record<string, bigint[]> }> {
  const total = Object.values(sheets).reduce((a, r) => a + (r?.length ?? 0), 0);
  const batch = await prisma().importBatch.create({
    data: {
      batchNumber: `TEST-PROMO-${P}-${crypto.randomBytes(3).toString('hex')}`,
      sourceFile: 'promo-test.xlsx', importedBy: actorA.email, dataType: 'staged_workbook',
      rowCount: total, successCount: total, errorCount: 0, warningCount: 0, status: 'PREVIEWED',
      errorsJson: {}, warningsJson: {}, lifecycleStatus,
      metricsJson: { masterSnapshot: { databaseName: 'energya_dev', cableMasterCount: 0, drumMasterCount: 0, rawMaterialCount: 0, capturedAt: new Date().toISOString() } },
    },
  });
  batchIds.push(batch.id);
  const sha = `sha-${P}-${crypto.randomBytes(6).toString('hex')}`;
  const stored = await prisma().storedFile.create({
    data: { storageKey: `test/${crypto.randomUUID()}.xlsx`, fileName: 'promo-test.xlsx', mimeType: 'application/octet-stream', sizeBytes: 1, sha256: sha },
  });
  storedFileIds.push(stored.id);
  const file = await prisma().importSourceFile.create({
    data: { batchId: batch.id, storedFileId: stored.id, fileName: 'promo-test.xlsx', sizeBytes: 1, sha256: sha, fingerprintJson: {} },
  });
  const rowIds: Record<string, bigint[]> = {};
  let sheetIndex = 0;
  for (const [dataType, specs] of Object.entries(sheets)) {
    if (!specs) continue;
    const sheet = await prisma().importSourceSheet.create({
      data: {
        fileId: file.id, batchId: batch.id, sheetName: dataType, sheetIndex: sheetIndex++, rowCount: specs.length, maxColumns: 1,
        selectedDataType: dataType, detectedDataType: dataType, action: 'IMPORT', columnsJson: [], sampleJson: [],
      },
    });
    await prisma().importSourceRow.createMany({
      data: specs.map((s, i) => ({
        batchId: batch.id, sheetId: sheet.id, rowNumber: i + 2, rawJson: { 'Source Col': `raw-${i}`, ...Object.fromEntries(Object.entries(s.n).map(([k, v]) => [`raw ${k}`, v])) },
        normalizedJson: s.n as never, primaryKey: null,
        status: s.status ?? (s.issues?.some((x) => x.severity === 'WARNING') ? 'WARNING' : 'VALID'), issueCount: s.issues?.length ?? 0,
      })),
    });
    const inserted = await prisma().importSourceRow.findMany({ where: { sheetId: sheet.id }, orderBy: { rowNumber: 'asc' }, select: { id: true, rowNumber: true } });
    rowIds[dataType] = inserted.map((r) => r.id);
    const issueRows = specs.flatMap((s, i) =>
      (s.issues ?? []).map((x) => ({
        batchId: batch.id, sheetId: sheet.id, rowId: inserted[i].id, rowNumber: i + 2, severity: x.severity, code: x.code,
        field: x.field ?? null, message: x.code,
      }))
    );
    if (issueRows.length) await prisma().validationIssue.createMany({ data: issueRows });
  }
  await buildRelations(batch.id);
  return { id: batch.id, batchNumber: batch.batchNumber, rowIds };
}

async function driveToQueued(batchId: string) {
  await runDryRunJob({ batchId });
  await submitBatch(batchId, actorA);
  const { batch } = await approveBatch(batchId, actorB);
  await executeBatch(batchId, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! });
  return batch;
}

async function promotionCounts(batchId: string) {
  const p = prisma();
  const [attr, cablePutUp, putUpDrum, usage, bom, items, routing, lines] = await Promise.all([
    p.masterSourceAttribute.count({ where: { importBatchId: batchId } }),
    p.cablePutUp.count({ where: { importBatchId: batchId } }),
    p.putUpDrum.count({ where: { importBatchId: batchId } }),
    p.materialDrumUsage.count({ where: { importBatchId: batchId } }),
    p.designBom.count({ where: { importBatchId: batchId } }),
    p.designBomItem.count({ where: { importBatchId: batchId } }),
    p.routing.count({ where: { importBatchId: batchId } }),
    p.manufacturingBomLine.count({ where: { importBatchId: batchId } }),
  ]);
  return { attr, cablePutUp, putUpDrum, usage, bom, items, routing, lines };
}

async function outcomeOf(batchId: string, rowId: bigint) {
  const r = await prisma().importSourceRow.findUnique({ where: { id: rowId }, select: { promotionOutcome: true, promotionReason: true } });
  return `${r?.promotionOutcome}${r?.promotionReason ? ':' + r.promotionReason : ''}`;
}

async function masterFingerprint() {
  const p = prisma();
  const cables = await p.cableMaster.findMany({ where: { materialNumber: { startsWith: P } }, select: { materialNumber: true, updatedAt: true, weight: true, sourceBatch: true } });
  const drums = await p.drumMaster.findMany({ where: { drumCode: { startsWith: P } }, select: { drumCode: true, updatedAt: true, flange: true, sourceBatch: true } });
  const raws = await p.rawMaterial.findMany({ where: { code: { startsWith: P } }, select: { code: true, updatedAt: true, sourceBatch: true } });
  return JSON.stringify({
    cables, drums, raws,
    counts: await Promise.all([p.cableMaster.count(), p.drumMaster.count(), p.rawMaterial.count()]),
  });
}

/** The standard policy scenario used by several tests. */
function scenario(tag = ''): Sheets {
  const cab = (suffix: string) => (suffix === 'CAB1' ? `${P}-CAB1` : `${P}${tag}-${suffix}`);
  return {
    c2_cable: [
      { n: { materialNumber: cab('CAB1'), description: 'Test cable one', weight: '120', diameter: '10.5', putUp: 'PU1', status: 'Valid' } },
      { n: { materialNumber: cab('NEWCAB'), description: 'Brand new cable', weight: '5', diameter: '1' } },
      { n: { materialNumber: cab('BADCAB') }, status: 'ERROR', issues: [{ severity: 'ERROR', code: 'MISSING_REQUIRED' }] },
    ],
    c2_drum: [
      { n: { drumCode: `${P}DR1`, description: 'Test drum', flange: '999' } },
      { n: { drumCode: `${P}NEWDRUM`, flange: '500' } },
    ],
    c2_putup_drum: [
      { n: { putUpCode: 'PU1', drumCode: `${P}DR1` } },
      { n: { putUpCode: 'PU1', drumCode: `${P}NEWDRUM` } },
    ],
    c2_drum_usage: [
      { n: { materialNumber: cab('CAB1'), drumCode: `${P}DR1`, timesUsed: '3', totalQuantity: '12.5' } },
      { n: { materialNumber: cab('M2'), drumCode: `${P}NEWDRUM` } },
      { n: { materialNumber: cab('M3'), drumCode: `${P}NOWHERE` } },
    ],
    c2_dbom: [
      { n: { materialNumber: cab('H1'), variant: '1', status: 'Defined' }, status: 'WARNING', issues: [{ severity: 'WARNING', code: 'STATUS_REQUIRES_REVIEW', field: 'status' }] },
      { n: { materialNumber: cab('H2'), variant: '1', status: 'Valid' } },
      { n: { materialNumber: cab('H3'), variant: '1', status: 'Valid' }, status: 'ERROR', issues: [{ severity: 'ERROR', code: 'MISSING_REQUIRED' }] },
    ],
    c2_dbom_item: [
      { n: { materialNumber: cab('H1'), variant: '1', position: '10', componentNo: `${P}RM1`, elementCount: '2' } },
      { n: { materialNumber: cab('H1'), variant: '1', position: '20', componentNo: `${P}rm1`, elementCount: '1' }, issues: [{ severity: 'INFO', code: 'COMPONENT_NOT_IN_RAW_MATERIAL_MASTER' }] },
      { n: { materialNumber: cab('H2'), variant: '1', position: '10', componentNo: cab('SEMI1'), elementCount: '-6' }, status: 'WARNING', issues: [{ severity: 'WARNING', code: 'NEGATIVE_VALUE', field: 'elementCount' }] },
      { n: { materialNumber: cab('H2'), variant: '1', position: '20', componentNo: cab('SEMI2'), elementCount: '1' } },
      { n: { materialNumber: cab('H3'), variant: '1', position: '10', componentNo: cab('SEMI3'), elementCount: '1' } },
      { n: { materialNumber: cab('H4'), variant: '1', position: '10', componentNo: cab('SEMI4'), elementCount: '1' } },
    ],
    c2_routing: [
      { n: { materialNumber: cab('R1'), variant: '1', status: 'Valid', preferred: true } },
      { n: { materialNumber: cab('R2'), variant: '1', status: 'Valid' } },
    ],
    c2_mbom: [
      { n: { materialNumber: cab('R1'), routingVariant: '1', operationNo: '10', operationType: 'Extrusion', item: '1', componentNo: `${P}RM1`, quantity: '5' } },
      { n: { materialNumber: cab('R1'), routingVariant: '1', operationNo: '20', operationType: 'Bedding', item: '1', componentNo: cab('SEMI9'), quantity: '2' } },
      { n: { materialNumber: cab('R2'), routingVariant: '1', operationNo: '10', operationType: 'Extrusion', item: '1', componentNo: cab('SEMI9'), scrapPercent: '-3' }, status: 'WARNING', issues: [{ severity: 'WARNING', code: 'NEGATIVE_VALUE', field: 'scrapPercent' }] },
      { n: { materialNumber: cab('R2'), routingVariant: '1', operationNo: '20', operationType: 'Bedding', item: '1', componentNo: cab('SEMI9'), quantity: '2' } },
    ],
  };
}

describe('Import Center Task 9: promotion, dry run, checkpoint and rollback', () => {
  let server: http.Server;
  let base = '';
  const tokens: Record<string, string> = {};

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const [db] = await prisma().$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    assert.equal(db.db, 'energya_dev', `refusing to run against ${db.db}`);

    await prisma().cableMaster.createMany({
      data: [
        { materialNumber: `${P}-CAB1`, itemCode: `${P}-IC1`, customerCode: `${P}-CC1`, description: 'Test cable one (master)', diameter: '10.5', weight: '100' },
        { materialNumber: `${P}-CAB2`, itemCode: `${P}-IC2`, customerCode: `${P}-CC2`, description: 'Other', diameter: '5', weight: '50' },
      ],
    });
    await prisma().drumMaster.create({
      data: { drumCode: `${P}DR1`, description: 'Test drum (master)', flange: '1000', barrel: '500', innerWidth: '600', outerWidth: '700', capacity: '1000' },
    });
    await prisma().rawMaterial.create({ data: { code: `${P}RM1`, description: 'Test raw', uom: 'KG' } });

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/import-center', importCenterRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        resolve();
      });
    });
    const base_ = { userType: 'internal', permissions: { masterData: true } };
    const VIEW = 'MASTER_DATA:IMPORT_BATCH:VIEW';
    const CREATE = 'MASTER_DATA:IMPORT_BATCH:CREATE';
    const APPROVE = 'MASTER_DATA:IMPORT_BATCH:APPROVE';
    const EXECUTE = 'MASTER_DATA:IMPORT_BATCH:EXECUTE';
    const ROLLBACK = 'MASTER_DATA:IMPORT_BATCH:ROLLBACK';
    tokens.admin = signTestToken({ ...base_, id: actorA.id, name: actorA.name, permissionCodes: [VIEW, CREATE, APPROVE, EXECUTE, ROLLBACK] } as never);
    tokens.checker = signTestToken({ ...base_, id: actorB.id, name: actorB.name, permissionCodes: [VIEW, CREATE, APPROVE, EXECUTE] } as never);
    tokens.manager = signTestToken({ ...base_, id: 'u-promo-mgr', name: 'Manager', permissionCodes: [VIEW, CREATE, APPROVE, EXECUTE] } as never);
    tokens.engineer = signTestToken({ ...base_, id: 'u-promo-eng', name: 'Engineer', permissionCodes: [VIEW, CREATE] } as never);
    tokens.viewer = signTestToken({ ...base_, id: 'u-promo-view', name: 'Viewer', permissionCodes: [VIEW] } as never);
  });

  after(async () => {
    const p = prisma();
    if (p) {
      const numbers = (await p.importBatch.findMany({ where: { id: { in: batchIds } }, select: { batchNumber: true } })).map((b) => b.batchNumber);
      for (const id of batchIds) {
        await p.designBomItem.deleteMany({ where: { importBatchId: id } });
        await p.designBom.deleteMany({ where: { importBatchId: id } });
        await p.routing.deleteMany({ where: { importBatchId: id } });
        await p.manufacturingBomLine.deleteMany({ where: { importBatchId: id } });
        await p.putUpDrum.deleteMany({ where: { importBatchId: id } });
        await p.materialDrumUsage.deleteMany({ where: { importBatchId: id } });
        await p.cablePutUp.deleteMany({ where: { importBatchId: id } });
        await p.masterSourceAttribute.deleteMany({ where: { importBatchId: id } });
        await p.sourceMaterial.deleteMany({ where: { firstSeenBatchId: id } });
      }
      await p.sourceMaterial.deleteMany({ where: { materialNumber: { startsWith: P } } });
      // Only this file's dataset pointers: other test files (and real data) may own other rows concurrently.
      await p.importDatasetVersion.deleteMany({ where: { OR: [{ activeBatchId: { in: [...batchIds, 'prev-active-batch'] } }, { previousBatchId: { in: batchIds } }] } });
      await p.auditEvent.deleteMany({ where: { entity: 'ImportBatch', entityId: { in: numbers } } });
      await p.backgroundJob.deleteMany({ where: { OR: batchIds.flatMap((id) => [{ idempotencyKey: { contains: id } }]) } });
      await p.importBatch.deleteMany({ where: { id: { in: batchIds } } });
      await p.storedFile.deleteMany({ where: { id: { in: storedFileIds } } });
      await p.cableMaster.deleteMany({ where: { materialNumber: { startsWith: P } } });
      await p.drumMaster.deleteMany({ where: { drumCode: { startsWith: P } } });
      await p.rawMaterial.deleteMany({ where: { code: { startsWith: P } } });
    }
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    await disconnectPrisma();
  });

  it('submit requires a dry run on the current fingerprint (DRY_RUN_REQUIRED), and a stale dry run is refused at execute', async () => {
    const b = await makeBatch({ c2_cable: [{ n: { materialNumber: `${P}-CAB1` } }] });
    await assert.rejects(submitBatch(b.id, actorA), (e: any) => e.details?.code === 'DRY_RUN_REQUIRED');
    await runDryRunJob({ batchId: b.id });
    await submitBatch(b.id, actorA);
    const { batch } = await approveBatch(b.id, actorB);
    // Tamper: the dry run now claims a different file set.
    await prisma().$executeRaw`UPDATE "ImportBatch" SET "metricsJson" = jsonb_set("metricsJson", '{dryRun,fingerprint}', '"0000"'::jsonb) WHERE id = ${b.id}`;
    await assert.rejects(
      executeBatch(b.id, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! }),
      (e: any) => e.details?.code === 'DRY_RUN_FINGERPRINT_MISMATCH'
    );
    // Missing dry run entirely.
    await prisma().$executeRaw`UPDATE "ImportBatch" SET "metricsJson" = "metricsJson" - 'dryRun' WHERE id = ${b.id}`;
    await assert.rejects(
      executeBatch(b.id, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! }),
      (e: any) => e.details?.code === 'DRY_RUN_REQUIRED'
    );
  });

  it('dry run writes nothing to promotion tables, reports per-entity numbers, and execution matches them exactly (P1, P4, P7, P8, P10)', async () => {
    const b = await makeBatch(scenario());
    const mastersBefore = await masterFingerprint();
    const sourceMaterialBefore = await prisma().sourceMaterial.count();

    const dry = await runDryRunJob({ batchId: b.id });
    assert.deepEqual(await promotionCounts(b.id), { attr: 0, cablePutUp: 0, putUpDrum: 0, usage: 0, bom: 0, items: 0, routing: 0, lines: 0 });
    assert.equal(await prisma().sourceMaterial.count(), sourceMaterialBefore, 'dry run must not write SourceMaterial');
    assert.equal(await prisma().importDatasetVersion.count({ where: { activeBatchId: b.id } }), 0);
    const stored = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!.metricsJson as any;
    assert.ok(stored.dryRun.fingerprint && stored.dryRun.at && stored.dryRun.entities.c2_cable);
    assert.equal(stored.dryRun.entities.c2_cable.toInsert, 1);
    assert.equal(stored.dryRun.entities.c2_cable.held.HELD_NEW_CABLE_NEEDS_CODES, 1);
    assert.equal(dry.totals.toUpdate, stored.dryRun.entities.source_material.toUpdate);
    // Row-level dry-run outcome is visible on the staged rows.
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_cable[0]), 'PLAN_INSERT');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_cable[1]), 'HELD:HELD_NEW_CABLE_NEEDS_CODES');

    // Dry-run CSV over HTTP.
    const csv = await fetch(`${base}/api/import-center/batches/${b.id}/dry-run.csv`, { headers: { Authorization: `Bearer ${tokens.viewer}` } });
    assert.equal(csv.status, 200);
    const text = await csv.text();
    assert.ok(text.startsWith('file,sheet,dataType,rowNumber,primaryKey,status,outcome,reason'));
    assert.ok(text.includes('HELD_NEW_CABLE_NEEDS_CODES') && text.includes('PLAN_INSERT') && text.includes('promo-test.xlsx'));

    await submitBatch(b.id, actorA);
    const { batch } = await approveBatch(b.id, actorB);
    await executeBatch(b.id, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! });
    const res = await runExecuteBatchJob({ batchId: b.id }, { workerId: 'test' });
    assert.equal(res.status, 'COMPLETED');

    const after = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(after.lifecycleStatus, 'COMPLETED');
    const exec = (after.metricsJson as any).promotionResult;
    for (const entity of Object.keys(stored.dryRun.entities)) {
      const d = stored.dryRun.entities[entity];
      const e = exec.entities[entity];
      assert.deepEqual({ ...e, toInsert: e.toInsert, held: e.held }, d, `entity ${entity}: execute must equal dry run`);
    }

    // P1: masters untouched.
    assert.equal(await masterFingerprint(), mastersBefore);
    assert.equal(await prisma().cableMaster.count({ where: { sourceBatch: b.batchNumber } }), 0);

    // P4: attribute rows with source values + difference flag, linked to batch and source row.
    const attr = await prisma().masterSourceAttribute.findMany({ where: { importBatchId: b.id }, orderBy: { entityKey: 'asc' } });
    assert.equal(attr.length, 2);
    const cableAttr = attr.find((a) => a.entityType === 'CableMaster')!;
    assert.equal(cableAttr.entityKey, `${P}-CAB1`);
    assert.equal(String(cableAttr.sourceRowId), String(b.rowIds.c2_cable[0]));
    const aj = cableAttr.attributesJson as any;
    assert.equal(aj.hasDifferences, true);
    assert.deepEqual(aj.differences.map((d: any) => d.field).sort(), ['description', 'weight']);
    assert.equal(aj.differences.find((d: any) => d.field === 'weight').master, 100);
    assert.ok(aj.differences.every((d: any) => d.kind === 'VALUE'), 'description and weight are real differences');
    assert.equal(aj.raw['raw putUp'], 'PU1');
    const drumAttr = attr.find((a) => a.entityType === 'DrumMaster')!;
    assert.ok((drumAttr.attributesJson as any).differences.some((d: any) => d.field === 'flange'));

    // P7 + P8 held reasons.
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_cable[2]), 'HELD:HELD_ROW_ERROR');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_drum[1]), 'HELD:HELD_NEW_DRUM_NEEDS_DIMENSIONS');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_putup_drum[0]), 'PROMOTED');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_putup_drum[1]), 'HELD:HELD_DRUM_NOT_IN_MASTER');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_drum_usage[0]), 'PROMOTED');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_drum_usage[1]), 'HELD:HELD_DRUM_NOT_IN_MASTER');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_drum_usage[2]), 'HELD:HELD_UNRESOLVED_RELATION');
    const counts = await promotionCounts(b.id);
    assert.equal(counts.cablePutUp, 1);
    assert.equal(counts.putUpDrum, 1);
    assert.equal(counts.usage, 1);

    // P5 atomic BOM: H1 promoted as REVIEW with both items; H2 (one NEGATIVE item) held whole; H3 (header ERROR) held whole; H4 (no header) held.
    assert.equal(counts.bom, 1);
    assert.equal(counts.items, 2);
    const header = (await prisma().designBom.findMany({ where: { importBatchId: b.id } }))[0];
    assert.equal(header.materialNumber, `${P}-H1`);
    assert.equal(header.status, 'REVIEW');
    assert.equal(String(header.sourceRowId), String(b.rowIds.c2_dbom[0]));
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_dbom[1]), 'HELD:HELD_BOM_HAS_NEGATIVE_VALUE');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_dbom_item[2]), 'HELD:HELD_BOM_HAS_NEGATIVE_VALUE');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_dbom_item[3]), 'HELD:HELD_BOM_HAS_NEGATIVE_VALUE', 'the innocent sibling item is held with its BOM');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_dbom[2]), 'HELD:HELD_BOM_HAS_ERROR');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_dbom_item[4]), 'HELD:HELD_BOM_HAS_ERROR');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_dbom_item[5]), 'HELD:HELD_UNRESOLVED_RELATION');
    // D4: raw material link only on EXACT match; INFO issue does not block.
    const items = await prisma().designBomItem.findMany({ where: { importBatchId: b.id }, orderBy: { position: 'asc' } });
    assert.deepEqual(items.map((i) => [i.position, i.componentNo, i.rawMaterialCode]), [
      ['10', `${P}RM1`, `${P}RM1`],
      ['20', `${P}rm1`, null],
    ]);
    // Routing / MBOM same atomic rule: R1 promoted with 2 lines, R2 held (one NEGATIVE line).
    assert.equal(counts.routing, 1);
    assert.equal(counts.lines, 2);
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_routing[1]), 'HELD:HELD_ROUTING_HAS_NEGATIVE_VALUE');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_mbom[2]), 'HELD:HELD_MBOM_HAS_NEGATIVE_VALUE');
    assert.equal(await outcomeOf(b.id, b.rowIds.c2_mbom[3]), 'HELD:HELD_MBOM_HAS_NEGATIVE_VALUE', 'the innocent sibling line is held with its routing');
    const lines = await prisma().manufacturingBomLine.findMany({ where: { importBatchId: b.id }, orderBy: { operationNo: 'asc' } });
    assert.deepEqual(lines.map((l) => l.rawMaterialCode), [`${P}RM1`, null]);
    assert.ok(lines.every((l) => l.sourceRowId !== null));

    // P3 SourceMaterial: identities for promoted rows, semi-finished component included, held rows not.
    const sm = await prisma().sourceMaterial.findMany({ where: { materialNumber: { startsWith: P } } });
    const bySm = new Map(sm.map((s) => [s.materialNumber, s]));
    assert.equal(bySm.get(`${P}-CAB1`)?.isCableMaster, true);
    assert.ok(bySm.has(`${P}-SEMI9`));
    assert.ok(bySm.has(`${P}-H1`));
    assert.ok(bySm.has(`${P}-SEMI9`));
    assert.equal(bySm.get(`${P}-CAB1`)?.kind, 'CABLE');

    // Dataset versions + audit trail (P12).
    const versions = await prisma().importDatasetVersion.findMany({ where: { activeBatchId: b.id } });
    assert.ok(versions.map((v) => v.dataType).includes('c2_dbom'));
    const audits = await prisma().auditEvent.findMany({ where: { entity: 'ImportBatch', entityId: b.batchNumber } });
    const actions = audits.map((a) => a.action);
    for (const a of ['IMPORT_DRY_RUN', 'IMPORT_SUBMIT', 'IMPORT_APPROVE', 'IMPORT_EXECUTE', 'IMPORT_PROCESSING', 'IMPORT_COMPLETE']) assert.ok(actions.includes(a), a);

    // P9 idempotency: executing the promotion again (no checkpoint) creates nothing.
    const before = await promotionCounts(b.id);
    const again = await runPromotion(b.id, 'execute', {});
    assert.deepEqual(await promotionCounts(b.id), before);
    assert.equal(Object.values(again.targets).reduce((a, t) => a + t.toInsert, 0), 0);
    assert.ok(Object.values(again.targets).reduce((a, t) => a + t.unchanged, 0) > 0);
    // ... and a duplicate delivery of the finished job is a no-op.
    assert.equal((await runExecuteBatchJob({ batchId: b.id }, { workerId: 'test' })).status, 'COMPLETED');
    assert.deepEqual(await promotionCounts(b.id), before);
  });

  it('checkpoint: a simulated mid-run failure leaves partial rows, FAILED status, and a retry resumes without duplicates (P9)', async () => {
    const b = await makeBatch(scenario());
    await driveToQueued(b.id);
    let hits = 0;
    await assert.rejects(
      runExecuteBatchJob({ batchId: b.id }, {
        workerId: 'test', chunkSize: 1,
        afterChunk: ({ stage }) => { if (stage === 'c2_dbom_item' && ++hits === 2) throw new Error('simulated crash'); },
      }),
      /simulated crash/
    );
    const failed = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(failed.lifecycleStatus, 'FAILED');
    assert.match(JSON.stringify(failed.failureJson), /simulated crash/);
    const partial = await promotionCounts(b.id);
    assert.ok(partial.attr > 0 && partial.bom === 1, 'earlier stages are committed');
    const cp = (failed.metricsJson as any).promotion;
    assert.ok(cp.completed.includes('c2_dbom') && !cp.completed.includes('c2_dbom_item') && cp.current.stage === 'c2_dbom_item');

    // Retry: FAILED -> QUEUED (no re-approval), then the job resumes from the checkpoint.
    const approved = failed;
    await executeBatch(b.id, actorB, { approvedBatchNumber: approved.batchNumber, workbookSha256: approved.stagedFingerprint! });
    const res = await runExecuteBatchJob({ batchId: b.id }, { workerId: 'test', chunkSize: 1 });
    assert.equal(res.status, 'COMPLETED');
    const final = await promotionCounts(b.id);
    assert.deepEqual(final, { attr: 2, cablePutUp: 1, putUpDrum: 1, usage: 1, bom: 1, items: 2, routing: 1, lines: 2 });
    const dup = await prisma().$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM (SELECT "sourceRowId" FROM "DesignBomItem" WHERE "importBatchId" = ${b.id} GROUP BY 1 HAVING count(*) > 1) q`;
    assert.equal(Number(dup[0].n), 0);
    const done = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(done.lifecycleStatus, 'COMPLETED');
    assert.equal((done.metricsJson as any).promotionResult.entities.c2_dbom_item.toInsert, 2);
  });

  it('rollback restores counts, re-points datasets, restores SourceMaterial before-images, frees the fingerprint, audits (P11)', async () => {
    // Pre-existing state the batch will change: a stale SourceMaterial flag and an active dataset from another batch.
    await prisma().importDatasetVersion.upsert({
      where: { dataType: 'c2_dbom' }, create: { dataType: 'c2_dbom', activeBatchId: 'prev-active-batch' }, update: { activeBatchId: 'prev-active-batch', previousBatchId: null },
    });
    const b = await makeBatch(scenario('rb'));
    // Staging already created the identity; make its flag stale so execution has an UPDATE to record and later restore.
    await prisma().sourceMaterial.update({ where: { materialNumber: `${P}-CAB1` }, data: { kind: 'UNKNOWN', isCableMaster: false } });
    const smBefore = await prisma().sourceMaterial.count();
    const mastersBefore = await masterFingerprint();
    const batchRow = await driveToQueued(b.id);
    await runExecuteBatchJob({ batchId: b.id }, { workerId: 'test' });
    assert.equal((await prisma().sourceMaterial.findUnique({ where: { materialNumber: `${P}-CAB1` } }))!.isCableMaster, true, 'executor updated the stale flag');
    const dv = await prisma().importDatasetVersion.findUnique({ where: { dataType: 'c2_dbom' } });
    assert.equal(dv?.activeBatchId, b.id);
    assert.equal(dv?.previousBatchId, 'prev-active-batch');
    assert.ok((await promotionCounts(b.id)).bom > 0);

    const summary = await rollbackBatch(b.id, { id: actorA.id, name: actorA.name, email: actorA.email } as never);
    assert.equal(summary.restoredSourceMaterials, 1);
    assert.deepEqual(await promotionCounts(b.id), { attr: 0, cablePutUp: 0, putUpDrum: 0, usage: 0, bom: 0, items: 0, routing: 0, lines: 0 });
    assert.ok((await prisma().sourceMaterial.count()) < smBefore, 'identities first seen by this batch are removed');
    const restored = await prisma().sourceMaterial.findUnique({ where: { materialNumber: `${P}-CAB1` } });
    assert.equal(restored?.isCableMaster, false);
    assert.equal(restored?.kind, 'UNKNOWN');
    assert.equal((await prisma().importDatasetVersion.findUnique({ where: { dataType: 'c2_dbom' } }))?.activeBatchId, 'prev-active-batch');
    assert.equal(await prisma().importDatasetVersion.count({ where: { activeBatchId: b.id } }), 0);
    assert.equal(await masterFingerprint(), mastersBefore, 'masters untouched by rollback too');
    const rolled = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(rolled.lifecycleStatus, 'ROLLED_BACK');
    assert.ok(rolled.rolledBackAt);
    const audit = await prisma().auditEvent.findFirst({ where: { entity: 'ImportBatch', entityId: b.batchNumber, action: 'IMPORT_ROLLBACK' } });
    assert.ok(audit);
    assert.equal(audit!.actorId, actorA.id);

    // The fingerprint is free again: another batch may hold it in an active state.
    const other = await prisma().importBatch.create({
      data: {
        batchNumber: `TEST-PROMO-${P}-reuse`, sourceFile: 'x', importedBy: 'x', dataType: 'staged_workbook', rowCount: 1, successCount: 1,
        errorCount: 0, warningCount: 0, status: 'PREVIEWED', errorsJson: {}, warningsJson: {}, lifecycleStatus: 'AWAITING_APPROVAL', stagedFingerprint: batchRow.stagedFingerprint,
      },
    });
    batchIds.push(other.id);
    // A rolled-back batch cannot be rolled back again or re-executed.
    await assert.rejects(rollbackBatch(b.id, { id: actorA.id } as never), /IMPORT_INVALID_TRANSITION/);
  });

  it('rollback is allowed from FAILED with partial writes and removes them', async () => {
    const b = await makeBatch(scenario());
    await driveToQueued(b.id);
    await assert.rejects(
      runExecuteBatchJob({ batchId: b.id }, { workerId: 'test', chunkSize: 1, afterChunk: ({ stage }) => { if (stage === 'c2_dbom') throw new Error('boom'); } }),
      /boom/
    );
    assert.ok((await promotionCounts(b.id)).attr > 0);
    await rollbackBatch(b.id, { id: actorA.id } as never);
    assert.deepEqual(await promotionCounts(b.id), { attr: 0, cablePutUp: 0, putUpDrum: 0, usage: 0, bom: 0, items: 0, routing: 0, lines: 0 });
    assert.equal((await prisma().importBatch.findUnique({ where: { id: b.id } }))!.lifecycleStatus, 'ROLLED_BACK');
  });

  it('HTTP: dry-run permission, maker-checker end to end, worker executes IMPORT_EXECUTE_BATCH, rollback is ROLLBACK-only (403 for engineer/manager)', async () => {
    const b = await makeBatch(scenario());
    const call = (path: string, token: string, method = 'POST', body?: unknown) =>
      fetch(`${base}/api/import-center${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, body: (await r.json().catch(() => ({}))) as any }));

    assert.equal((await call(`/batches/${b.id}/dry-run`, tokens.viewer)).status, 403);
    // Submit is refused until a dry run exists.
    assert.equal((await call(`/batches/${b.id}/submit`, tokens.admin)).body.code, 'DRY_RUN_REQUIRED');
    const queued = await call(`/batches/${b.id}/dry-run`, tokens.admin);
    assert.equal(queued.status, 202);
    await runOnceFor(queued.body.jobId);
    assert.equal((await call(`/batches/${b.id}/submit`, tokens.admin)).status, 200);
    // Maker-checker: the submitter cannot approve, a different approver can.
    const self = await call(`/batches/${b.id}/approve`, tokens.admin, 'POST', {});
    assert.equal(self.status, 403);
    assert.equal(self.body.code, 'APPROVER_MUST_DIFFER');
    assert.equal((await call(`/batches/${b.id}/approve`, tokens.checker, 'POST', {})).status, 200);
    const row = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    const exec = await call(`/batches/${b.id}/execute`, tokens.checker, 'POST', { approvedBatchNumber: row.batchNumber, workbookSha256: row.stagedFingerprint });
    assert.equal(exec.status, 202);
    await runOnceFor(exec.body.jobId);
    assert.equal((await prisma().importBatch.findUnique({ where: { id: b.id } }))!.lifecycleStatus, 'COMPLETED');
    const job = await prisma().backgroundJob.findUnique({ where: { id: exec.body.jobId } });
    assert.equal(job?.status, 'SUCCEEDED');
    assert.ok((await promotionCounts(b.id)).bom === 1);

    // Rollback: only ROLLBACK holders.
    assert.equal((await call(`/batches/${b.id}/rollback`, tokens.engineer)).status, 403);
    assert.equal((await call(`/batches/${b.id}/rollback`, tokens.manager)).status, 403);
    assert.equal((await prisma().importBatch.findUnique({ where: { id: b.id } }))!.lifecycleStatus, 'COMPLETED');
    assert.equal((await call(`/batches/${b.id}/rollback`, tokens.viewer)).status, 403);
    const rb = await call(`/batches/${b.id}/rollback`, tokens.admin);
    assert.equal(rb.status, 202);
    assert.ok(rb.body.jobId);
    // Nothing is rolled back until the worker runs the job; the batch is marked ROLLING_BACK meanwhile.
    const mid = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(mid.lifecycleStatus, 'COMPLETED');
    assert.equal(mid.stageLabel, 'ROLLING_BACK');
    const dup = await call(`/batches/${b.id}/rollback`, tokens.admin);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'ROLLBACK_IN_PROGRESS');
    await runOnceFor(rb.body.jobId);
    const rolled = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(rolled.lifecycleStatus, 'ROLLED_BACK');
    assert.equal((rolled.rollbackSummary as any).deleted.DesignBom, 1);
    const rbJob = await prisma().backgroundJob.findUnique({ where: { id: rb.body.jobId } });
    assert.equal(rbJob?.type, 'IMPORT_ROLLBACK_BATCH');
    assert.equal(rbJob?.status, 'SUCCEEDED');
    // The audit names the requesting user, not the worker.
    const audit = await prisma().auditEvent.findFirst({ where: { entity: 'ImportBatch', entityId: b.batchNumber, action: 'IMPORT_ROLLBACK' } });
    assert.equal(audit?.actorId, actorA.id);
    assert.equal((await call(`/batches/${b.id}/rollback`, tokens.admin)).status, 409, 'a rolled-back batch cannot be rolled back again');
  });

  it('F2: two concurrent rollback requests queue exactly one job and a finished one cannot be re-queued', async () => {
    const b = await makeBatch(scenario('cc'));
    await driveToQueued(b.id);
    await runExecuteBatchJob({ batchId: b.id }, { workerId: 'test' });
    const results = await Promise.allSettled([startRollback(b.id, actorA), startRollback(b.id, actorA)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.equal((lost.reason as any).details?.code, 'ROLLBACK_IN_PROGRESS');
    const jobs = await prisma().backgroundJob.count({ where: { type: 'IMPORT_ROLLBACK_BATCH', payload: { path: ['batchId'], equals: b.id } } });
    assert.equal(jobs, 1);
    const won = (results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ jobId: string }>).value;
    await runOnceFor(won.jobId);
    assert.equal((await prisma().importBatch.findUnique({ where: { id: b.id } }))!.lifecycleStatus, 'ROLLED_BACK');
    // Not rollbackable any more: refused up front.
    await assert.rejects(startRollback(b.id, actorA), /IMPORT_INVALID_TRANSITION/);
  });

  it('F2: a dataset whose previousBatchId is a ROLLED_BACK batch is dropped, not re-pointed at the dead batch', async () => {
    const dead = await makeBatch({ c2_cable: [{ n: { materialNumber: `${P}-CAB1` } }] });
    await prisma().importBatch.update({ where: { id: dead.id }, data: { lifecycleStatus: 'ROLLED_BACK' } });
    const b = await makeBatch(scenario('dp'));
    await driveToQueued(b.id);
    await runExecuteBatchJob({ batchId: b.id }, { workerId: 'test' });
    await prisma().importDatasetVersion.update({ where: { dataType: 'c2_dbom' }, data: { previousBatchId: dead.id } });
    const summary = await rollbackBatch(b.id, actorA as never);
    assert.ok(summary.datasetsRemoved.includes('c2_dbom'));
    assert.ok(!summary.datasetsRepointed.includes('c2_dbom'));
    assert.equal(await prisma().importDatasetVersion.count({ where: { dataType: 'c2_dbom', activeBatchId: dead.id } }), 0);
  });

  it('F1: submit and execute refuse when the masters changed since the dry run (same counts, different content)', async () => {
    const b = await makeBatch({ c2_cable: [{ n: { materialNumber: `${P}-CAB1`, description: 'x', weight: '1', diameter: '1' } }] });
    await runDryRunJob({ batchId: b.id });
    const stored = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!.metricsJson as any;
    assert.match(stored.dryRun.masterSnapshot.contentHash, /^[0-9a-f]{64}$/);
    const code = (e: any) => e.details?.code === 'DRY_RUN_STALE_MASTERS';

    // An edited master row: counts are identical, the content hash is not.
    await prisma().cableMaster.update({ where: { materialNumber: `${P}-CAB2` }, data: { weight: '51' } });
    await assert.rejects(submitBatch(b.id, actorA), code);
    await prisma().cableMaster.update({ where: { materialNumber: `${P}-CAB2` }, data: { weight: '50' } });
    await submitBatch(b.id, actorA);
    const { batch } = await approveBatch(b.id, actorB);

    // Execute is refused at the API, before QUEUED.
    await prisma().cableMaster.update({ where: { materialNumber: `${P}-CAB2` }, data: { weight: '52' } });
    await assert.rejects(executeBatch(b.id, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! }), code);
    assert.equal((await prisma().importBatch.findUnique({ where: { id: b.id } }))!.lifecycleStatus, 'APPROVED');

    // Masters change between queueing and the worker run: the worker FAILs the batch, writing nothing.
    await prisma().cableMaster.update({ where: { materialNumber: `${P}-CAB2` }, data: { weight: '50' } });
    await executeBatch(b.id, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! });
    await prisma().cableMaster.update({ where: { materialNumber: `${P}-CAB2` }, data: { weight: '53' } });
    await assert.rejects(runExecuteBatchJob({ batchId: b.id }, { workerId: 'test' }), code);
    const failed = (await prisma().importBatch.findUnique({ where: { id: b.id } }))!;
    assert.equal(failed.lifecycleStatus, 'FAILED');
    assert.equal((failed.failureJson as any).code, 'DRY_RUN_STALE_MASTERS');
    assert.match((failed.failureJson as any).message, /Re-run the dry run/);
    assert.deepEqual(await promotionCounts(b.id), { attr: 0, cablePutUp: 0, putUpDrum: 0, usage: 0, bom: 0, items: 0, routing: 0, lines: 0 });
    await prisma().cableMaster.update({ where: { materialNumber: `${P}-CAB2` }, data: { weight: '50' } });
  });
});

/** Claims jobs through the real worker loop until the wanted one has run. Stale jobs of other tests may run first; they fail harmlessly. */
async function runOnceFor(jobId: string) {
  await prisma().backgroundJob.update({ where: { id: jobId }, data: { priority: 1000 } });
  for (let i = 0; i < 20; i++) {
    await runOnce('promo-test-worker');
    const job = await prisma().backgroundJob.findUnique({ where: { id: jobId } });
    if (job && job.status !== 'QUEUED' && job.status !== 'RUNNING') return;
  }
  throw new Error(`job ${jobId} was not processed`);
}
