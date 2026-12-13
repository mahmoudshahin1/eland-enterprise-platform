// F3: bulk SourceMaterial upsert keeps the former per-row merge semantics.
// DEV database only. CableMaster fixture rows use a unique prefix and are removed in after().

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { buildRelations } from './relations';

dotenv.config();

const TAG = `SMB${Date.now().toString(36)}`;
const SHARED = `${TAG}-SHARED`;
const FLIP = `${TAG}-FLIP`;
const NEW2 = `${TAG}-ONLY2`;

describe('Import Center F3: bulk SourceMaterial upsert', () => {
  const batchIds: string[] = [];
  const storedFileIds: string[] = [];

  async function makeBatch(materials: string[]): Promise<string> {
    const prisma = getPrisma()!;
    const batch = await prisma.importBatch.create({
      data: {
        batchNumber: `TEST-SMB-${TAG}-${crypto.randomBytes(3).toString('hex')}`,
        sourceFile: 'synthetic', importedBy: 'smb-test', dataType: 'staged_workbook',
        rowCount: 0, successCount: 0, errorCount: 0, warningCount: 0, status: 'PREVIEWED',
        errorsJson: {}, warningsJson: {}, lifecycleStatus: 'DRAFT',
      },
    });
    batchIds.push(batch.id);
    const sha = `${TAG}-${crypto.randomBytes(4).toString('hex')}`;
    const stored = await prisma.storedFile.create({
      data: { storageKey: `test/${sha}`, fileName: 'synthetic.xlsx', mimeType: 'application/octet-stream', sizeBytes: 1, sha256: sha },
    });
    storedFileIds.push(stored.id);
    const file = await prisma.importSourceFile.create({
      data: { batchId: batch.id, storedFileId: stored.id, fileName: 'synthetic.xlsx', sizeBytes: 1, sha256: sha, fingerprintJson: {} },
    });
    const sheet = await prisma.importSourceSheet.create({
      data: {
        fileId: file.id, batchId: batch.id, sheetName: 'dbom', sheetIndex: 0, rowCount: materials.length, maxColumns: 2,
        selectedDataType: 'c2_dbom', detectedDataType: 'c2_dbom', action: 'IMPORT', columnsJson: [], sampleJson: [],
      },
    });
    await prisma.importSourceRow.createMany({
      data: materials.map((m, i) => ({ batchId: batch.id, sheetId: sheet.id, rowNumber: i + 2, rawJson: {}, normalizedJson: { materialNumber: m, variant: '1' }, status: 'VALID' })),
    });
    return batch.id;
  }

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.sourceMaterial.deleteMany({ where: { materialNumber: { startsWith: TAG } } });
      await prisma.cableMaster.deleteMany({ where: { materialNumber: { startsWith: TAG } } });
      await prisma.importBatch.deleteMany({ where: { id: { in: batchIds } } });
      await prisma.storedFile.deleteMany({ where: { id: { in: storedFileIds } } });
    }
    await disconnectPrisma();
  });

  it('a second batch never changes firstSeenBatchId; a new material is stamped with the second batch; a material that became a CableMaster is flagged', async () => {
    const prisma = getPrisma()!;
    const b1 = await makeBatch([SHARED, FLIP]);
    await buildRelations(b1);
    for (const m of [SHARED, FLIP]) {
      const row = await prisma.sourceMaterial.findUniqueOrThrow({ where: { materialNumber: m } });
      assert.equal(row.firstSeenBatchId, b1);
      assert.equal(row.kind, 'UNKNOWN');
      assert.equal(row.isCableMaster, false);
    }

    await prisma.cableMaster.create({
      data: { materialNumber: FLIP, itemCode: `${TAG}-IC`, customerCode: `${TAG}-CC`, description: 'smb fixture', diameter: '1', weight: '1' },
    });
    const b2 = await makeBatch([SHARED, FLIP, NEW2]);
    await buildRelations(b2);

    const shared = await prisma.sourceMaterial.findUniqueOrThrow({ where: { materialNumber: SHARED } });
    assert.equal(shared.firstSeenBatchId, b1, 'firstSeenBatchId is only set on insert');
    assert.equal(shared.kind, 'UNKNOWN');
    assert.equal(shared.isCableMaster, false);
    const flip = await prisma.sourceMaterial.findUniqueOrThrow({ where: { materialNumber: FLIP } });
    assert.equal(flip.firstSeenBatchId, b1);
    assert.equal(flip.isCableMaster, true);
    assert.equal(flip.kind, 'CABLE');
    const fresh = await prisma.sourceMaterial.findUniqueOrThrow({ where: { materialNumber: NEW2 } });
    assert.equal(fresh.firstSeenBatchId, b2);

    // Re-running the same batch is idempotent.
    await buildRelations(b2);
    assert.equal(await prisma.sourceMaterial.count({ where: { materialNumber: { startsWith: TAG } } }), 3);
  });

  it('handles more than one chunk (5001 distinct materials) in a single statement per chunk', async () => {
    const prisma = getPrisma()!;
    const mats = Array.from({ length: 5001 }, (_, i) => `${TAG}-BULK-${i}`);
    const b = await makeBatch(mats);
    await buildRelations(b);
    assert.equal(await prisma.sourceMaterial.count({ where: { materialNumber: { startsWith: `${TAG}-BULK-` }, firstSeenBatchId: b } }), 5001);
  });
});
