// F2 regression: the planner's duplicate-key detection must be identical in dry-run and execute,
// across chunk boundaries AND across sheets of the same type. DEV database only; every row created
// here carries a unique prefix and is removed in after().

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { runPromotion, type PlanResult } from './promotion';

dotenv.config();

const P = `XCH${Date.now().toString(36)}`;
const batchIds: string[] = [];
const storedFileIds: string[] = [];
const prisma = () => getPrisma()!;

type Spec = { n: Record<string, unknown> };

async function makeBatch(sheets: { name: string; dataType: 'c2_cable' | 'c2_drum'; rows: Spec[] }[]): Promise<string> {
  const batch = await prisma().importBatch.create({
    data: {
      batchNumber: `TEST-XCHUNK-${P}-${crypto.randomBytes(3).toString('hex')}`, sourceFile: 'xchunk.xlsx', importedBy: 'test',
      dataType: 'staged_workbook', rowCount: 0, successCount: 0, errorCount: 0, warningCount: 0, status: 'PREVIEWED',
      errorsJson: {}, warningsJson: {}, lifecycleStatus: 'VALIDATED',
    },
  });
  batchIds.push(batch.id);
  const sha = `sha-${P}-${crypto.randomBytes(6).toString('hex')}`;
  const stored = await prisma().storedFile.create({
    data: { storageKey: `test/${crypto.randomUUID()}.xlsx`, fileName: 'xchunk.xlsx', mimeType: 'application/octet-stream', sizeBytes: 1, sha256: sha },
  });
  storedFileIds.push(stored.id);
  const file = await prisma().importSourceFile.create({
    data: { batchId: batch.id, storedFileId: stored.id, fileName: 'xchunk.xlsx', sizeBytes: 1, sha256: sha, fingerprintJson: {} },
  });
  let sheetIndex = 0;
  for (const s of sheets) {
    const sheet = await prisma().importSourceSheet.create({
      data: {
        fileId: file.id, batchId: batch.id, sheetName: s.name, sheetIndex: sheetIndex++, rowCount: s.rows.length, maxColumns: 1,
        selectedDataType: s.dataType, detectedDataType: s.dataType, action: 'IMPORT', columnsJson: [], sampleJson: [],
      },
    });
    await prisma().importSourceRow.createMany({
      data: s.rows.map((r, i) => ({
        batchId: batch.id, sheetId: sheet.id, rowNumber: i + 2, rawJson: { col: `raw-${i}` }, normalizedJson: r.n as never,
        primaryKey: null, status: 'VALID', issueCount: 0,
      })),
    });
  }
  return batch.id;
}

function summarize(r: PlanResult) {
  const entities: Record<string, unknown> = {};
  for (const [k, e] of Object.entries(r.entities)) entities[k] = { rows: e.rows, toInsert: e.toInsert, unchanged: e.unchanged, held: e.held };
  return { entities, targets: r.targets };
}

describe('F2: dry-run and execute agree when sheets of one type share keys across chunk boundaries', () => {
  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const [db] = await prisma().$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    assert.equal(db.db, 'energya_dev', `refusing to run against ${db.db}`);
    await prisma().drumMaster.createMany({
      data: Array.from({ length: 8 }, (_, i) => ({ drumCode: `${P}D${i + 1}`, description: 'drum', flange: '1000', barrel: '500', innerWidth: '600', outerWidth: '700', capacity: '1000' })),
    });
    await prisma().cableMaster.createMany({
      data: Array.from({ length: 6 }, (_, i) => ({ materialNumber: `${P}C${i + 1}`, itemCode: `${P}I${i + 1}`, customerCode: `${P}K${i + 1}`, description: 'cable', diameter: '5', weight: '50' })),
    });
  });

  after(async () => {
    const p = prisma();
    if (p) {
      for (const id of batchIds) {
        await p.cablePutUp.deleteMany({ where: { importBatchId: id } });
        await p.masterSourceAttribute.deleteMany({ where: { importBatchId: id } });
        await p.sourceMaterial.deleteMany({ where: { firstSeenBatchId: id } });
      }
      await p.sourceMaterial.deleteMany({ where: { materialNumber: { startsWith: P } } });
      await p.importBatch.deleteMany({ where: { id: { in: batchIds } } });
      await p.storedFile.deleteMany({ where: { id: { in: storedFileIds } } });
      await p.cableMaster.deleteMany({ where: { materialNumber: { startsWith: P } } });
      await p.drumMaster.deleteMany({ where: { drumCode: { startsWith: P } } });
    }
    await disconnectPrisma();
  });

  for (const chunkSize of [2, 3, 1000]) {
    it(`chunkSize ${chunkSize}: per-entity and per-table totals are identical (drums D1-D5 + D3-D8, cables C1-C4 + C3-C6)`, async () => {
      const drums = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => ({ n: { drumCode: `${P}D${a + i}`, flange: '999' } }));
      const cables = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => ({ n: { materialNumber: `${P}C${a + i}`, putUp: 'PU1' } }));
      const id = await makeBatch([
        { name: 'Drums A', dataType: 'c2_drum', rows: drums(1, 5) },
        { name: 'Drums B', dataType: 'c2_drum', rows: drums(3, 8) },
        { name: 'Cables A', dataType: 'c2_cable', rows: cables(1, 4) },
        { name: 'All Cables B', dataType: 'c2_cable', rows: cables(3, 6) },
      ]);

      const dry = await runPromotion(id, 'dry', { chunkSize });
      const exec = await runPromotion(id, 'execute', { chunkSize });
      assert.deepEqual(summarize(dry).entities, summarize(exec).entities, 'entity totals');
      assert.deepEqual(summarize(dry).targets, summarize(exec).targets, 'target totals');

      // 11 drum rows / 8 distinct keys; 8 cable rows / 6 distinct keys.
      assert.equal(dry.entities.c2_drum.rows, 11);
      assert.equal(dry.entities.c2_drum.toInsert, 8);
      assert.equal(dry.entities.c2_drum.unchanged, 3);
      assert.equal(dry.entities.c2_cable.rows, 8);
      assert.equal(dry.entities.c2_cable.toInsert, 6);
      assert.equal(dry.entities.c2_cable.unchanged, 2);

      // Persisted rows: exactly one attribute row per distinct key.
      assert.equal(await prisma().masterSourceAttribute.count({ where: { importBatchId: id, entityType: 'DrumMaster' } }), 8);
      assert.equal(await prisma().masterSourceAttribute.count({ where: { importBatchId: id, entityType: 'CableMaster' } }), 6);
      assert.equal(await prisma().cablePutUp.count({ where: { importBatchId: id } }), 6);
    });
  }
});
