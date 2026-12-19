import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { runMasterImportSequence, type MasterImportSequenceResult } from './masterImportSequence';
import { BOM_IMPORT_CHUNK_SIZE } from './bomImportLines';
import { CABLE_DERIVED_ENTITY_TYPE } from './cableDerivedFields';
import { writeMasterImportFixture } from '../testSupport/masterImportFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * `npm run import:masters` stopped at the BOM step with P2002 on ImportRecordLink whenever a BOM had more than
 * 500 lines (the batch's lines were linked again after every chunk), so no BOM line was saved and Drums never ran.
 * This runs the same sequence (Raw Materials → Cables → BOMs → Drums) on fixture workbooks with test-stamped codes,
 * then runs it again, and deletes everything it imported.
 */
describe('import:masters sequence: BOM over several chunks, then drums, and a clean re-run', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `X1M${Date.now().toString(36).toUpperCase()}`;
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-masters-'));
  const fx = writeMasterImportFixture(rootDir, stamp);
  const runs: MasterImportSequenceResult[] = [];
  const quiet = () => undefined;

  const db = () => {
    const prisma = getPrisma();
    assert.ok(prisma, 'DATABASE_URL must be set');
    return prisma;
  };
  const batchNumbers = () => runs.flatMap((r) => [r.rawMaterials, r.cables, r.boms, r.drums].map((s) => s.batch.batchNumber));
  const bomSnapshot = async () =>
    (
      await db().cableBomLine.findMany({ where: { cableMaterialNumber: { startsWith: stamp } }, orderBy: { id: 'asc' } })
    ).map((l) => ({
      id: l.id,
      cable: l.cableMaterialNumber,
      rm: l.rawMaterialCode,
      itemCode: l.itemCode,
      customerCode: l.customerCode,
      consumption: String(l.consumption),
      uom: l.uom,
      bomVersion: l.bomVersion,
      status: l.status,
      sourceBatch: l.sourceBatch,
    }));
  const drumSnapshot = async () =>
    (await db().drumMaster.findMany({ where: { drumCode: { startsWith: stamp } }, orderBy: { drumCode: 'asc' } })).map((d) => ({
      id: d.id,
      drumCode: d.drumCode,
      flange: String(d.flange),
      barrel: String(d.barrel),
      innerWidth: String(d.innerWidth),
      outerWidth: String(d.outerWidth),
      capacity: String(d.capacity),
      maxWeight: d.maxWeight == null ? null : String(d.maxWeight),
      status: d.status,
    }));
  const linksOf = (batchNumber: string, entityType: string) =>
    db().importRecordLink.findMany({ where: { entityType, batch: { batchNumber } }, select: { entityId: true, sourceKey: true } });

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error || 'PostgreSQL must be reachable');
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const numbers = batchNumbers();
      // A run that threw part-way never reached `runs`, but its committed batches still link to this test's rows:
      // Raw Material, Cable and Drum links carry the stamped code as entityId, BOM-line links the line's id.
      const bomLineIds = (await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: { startsWith: stamp } }, select: { id: true } })).map((l) => l.id);
      const linkedEntity = [{ entityId: { startsWith: stamp } }, ...(bomLineIds.length ? [{ entityId: { in: bomLineIds } }] : [])];
      // Batch-level audit rows carry the batch number: collect those of half-finished runs before their batches go.
      const orphanNumbers = (await prisma.importBatch.findMany({ where: { recordLinks: { some: { OR: linkedEntity } } }, select: { batchNumber: true } })).map((b) => b.batchNumber);
      await prisma.importBatch.deleteMany({ where: { recordLinks: { some: { OR: linkedEntity } } } }); // links cascade
      if (numbers.length) await prisma.importBatch.deleteMany({ where: { batchNumber: { in: numbers } } });
      await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...numbers, ...orphanNumbers] } } }).catch(() => undefined);
      await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { startsWith: stamp } } });
      await prisma.bomDuplicateObservation.deleteMany({ where: { cableMaterialNumber: { startsWith: stamp } } });
      await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { startsWith: stamp } } }).catch(() => undefined);
      await prisma.masterSourceAttribute.deleteMany({ where: { entityType: CABLE_DERIVED_ENTITY_TYPE, entityKey: { startsWith: stamp } } });
      await prisma.cableMaster.deleteMany({ where: { materialNumber: { startsWith: stamp } } });
      await prisma.rawMaterialPrice.deleteMany({ where: { rawMaterialCode: { startsWith: stamp } } });
      await prisma.rawMaterial.deleteMany({ where: { code: { startsWith: stamp } } });
      await prisma.drumMaster.deleteMany({ where: { drumCode: { startsWith: stamp } } });
    }
    fs.rmSync(rootDir, { recursive: true, force: true });
    await disconnectPrisma();
  });

  // Both tests together must stay under the runner's 180 s per-file kill (TEST_FILE_TIMEOUT_MS in scripts/runRegisteredTests.mjs).
  it('first run saves every BOM line with one link each, the conflict observation and the drums', { timeout: 80_000 }, async () => {
    const result = await runMasterImportSequence({ rootDir, log: quiet });
    runs.push(result);
    assert.ok(fx.bomLines > 2 * BOM_IMPORT_CHUNK_SIZE);
    assert.equal(result.boms.batch.errorCount, 0);
    assert.equal(result.boms.boms?.length, fx.bomLines);

    const prisma = db();
    assert.equal(await prisma.rawMaterial.count({ where: { code: { startsWith: stamp } } }), fx.rawMaterialCodes.length);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: { startsWith: stamp } } }), fx.cableCodes.length);

    const lines = await bomSnapshot();
    assert.equal(lines.length, fx.bomLines);
    assert.ok(lines.every((l) => l.sourceBatch === result.boms.batch.batchNumber && l.bomVersion === 1 && l.status === 'ACTIVE'));
    assert.equal(new Set(lines.map((l) => `${l.cable}|${l.rm}`)).size, fx.bomLines);
    assert.equal(lines.filter((l) => l.cable === fx.conflict.cableMaterialNumber && l.rm === fx.conflict.rawMaterialCode).length, 0);
    const sample = lines.find((l) => l.cable === fx.cableCodes[2] && l.rm === fx.rawMaterialCodes[7]);
    assert.equal(sample?.consumption, '3.007');
    assert.equal(sample?.uom, 'kg');

    const bomBatch = await prisma.importBatch.findUnique({ where: { batchNumber: result.boms.batch.batchNumber } });
    assert.equal(bomBatch?.status, 'COMMITTED');
    const links = await linksOf(result.boms.batch.batchNumber, 'CableBomLine');
    assert.equal(links.length, fx.bomLines);
    assert.deepEqual(new Set(links.map((l) => l.entityId)), new Set(lines.map((l) => l.id)));
    assert.equal(new Set(links.map((l) => l.sourceKey)).size, fx.bomLines);

    const observations = await prisma.bomDuplicateObservation.findMany({ where: { cableMaterialNumber: { startsWith: stamp } } });
    assert.deepEqual(observations.map((o) => [o.cableMaterialNumber, o.rawMaterialCode]), [[fx.conflict.cableMaterialNumber, fx.conflict.rawMaterialCode]]);

    const drums = await drumSnapshot();
    assert.deepEqual(drums.map((d) => d.drumCode), [...fx.drumCodes].sort());
    assert.equal((await linksOf(result.drums.batch.batchNumber, 'DrumMaster')).length, fx.drumCodes.length);

    assert.equal(result.readiness.postgresql, true);
    assert.ok(result.readiness.bomLines >= fx.bomLines);
    assert.ok(result.readiness.drums >= fx.drumCodes.length);
    assert.ok(result.readiness.rawMaterials >= fx.rawMaterialCodes.length);
  });

  // Each run is a new ImportBatch. A re-run re-applies every raw material, cable and drum (it stamps the new batch
  // number in sourceBatch), so that batch gets one UPDATE link per row with the row before it (its rollback record).
  // Existing BOM lines are skipped and get no link. Links are provenance per batch, not data: no row is duplicated.
  it('a second run adds no duplicate line, BOM link, observation or drum, and one UPDATE provenance link per re-applied row', { timeout: 80_000 }, async () => {
    assert.equal(runs.length, 1, 'needs the first run');
    const linesBefore = await bomSnapshot();
    const drumsBefore = await drumSnapshot();

    const result = await runMasterImportSequence({ rootDir, log: quiet });
    runs.push(result);
    assert.notEqual(result.boms.batch.batchNumber, runs[0].boms.batch.batchNumber);

    const prisma = db();
    assert.equal(await prisma.rawMaterial.count({ where: { code: { startsWith: stamp } } }), fx.rawMaterialCodes.length);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: { startsWith: stamp } } }), fx.cableCodes.length);
    assert.deepEqual(await bomSnapshot(), linesBefore);
    assert.deepEqual(await drumSnapshot(), drumsBefore);
    assert.equal(await prisma.bomDuplicateObservation.count({ where: { cableMaterialNumber: { startsWith: stamp } } }), 1);

    const bomBatch = await prisma.importBatch.findUnique({ where: { batchNumber: result.boms.batch.batchNumber } });
    assert.equal(bomBatch?.status, 'COMMITTED');
    assert.equal((await linksOf(result.boms.batch.batchNumber, 'CableBomLine')).length, 0);
    assert.equal((await linksOf(runs[0].boms.batch.batchNumber, 'CableBomLine')).length, fx.bomLines);
    assert.equal((await linksOf(result.drums.batch.batchNumber, 'DrumMaster')).length, fx.drumCodes.length);

    // The provenance links of the re-applied rows: one per row and batch, UPDATE, holding the first run's row.
    const steps = [
      { entityType: 'RawMaterial', codes: fx.rawMaterialCodes, first: runs[0].rawMaterials, second: result.rawMaterials },
      { entityType: 'CableMaster', codes: fx.cableCodes, first: runs[0].cables, second: result.cables },
      { entityType: 'DrumMaster', codes: fx.drumCodes, first: runs[0].drums, second: result.drums },
    ];
    for (const step of steps) {
      const firstLinks = await prisma.importRecordLink.findMany({ where: { entityType: step.entityType, batch: { batchNumber: step.first.batch.batchNumber } } });
      const secondLinks = await prisma.importRecordLink.findMany({ where: { entityType: step.entityType, batch: { batchNumber: step.second.batch.batchNumber } } });
      assert.equal(firstLinks.length, step.codes.length, `${step.entityType}: the first batch keeps its links`);
      assert.ok(firstLinks.every((l) => l.operation === 'CREATE'), `${step.entityType}: first run created the rows`);
      assert.equal(secondLinks.length, step.codes.length, `${step.entityType}: one link per re-applied row`);
      assert.deepEqual(new Set(secondLinks.map((l) => l.entityId)), new Set(step.codes), `${step.entityType}: links name the same rows`);
      assert.ok(secondLinks.every((l) => l.operation === 'UPDATE'), `${step.entityType}: a re-run updates, never creates`);
      assert.ok(
        secondLinks.every((l) => (l.beforeJson as { sourceBatch?: string } | null)?.sourceBatch === step.first.batch.batchNumber),
        `${step.entityType}: the before-image is the first run's row (rollback restores it)`,
      );
    }
  });
});
