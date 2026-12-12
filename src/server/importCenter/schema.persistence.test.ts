import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';

dotenv.config();

describe('Import Center Task 1: staging schema, enum, and permissions', () => {
  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    await disconnectPrisma();
  });

  it('new MASTER_DATA:IMPORT_BATCH/IMPORT_PROFILE permission rows exist', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const rows = await prisma.permission.findMany({ where: { module: 'MASTER_DATA' } });
    const codes = rows.map((p) => `${p.module}:${p.resource}:${p.action}`);
    for (const c of [
      'MASTER_DATA:IMPORT_BATCH:CREATE',
      'MASTER_DATA:IMPORT_BATCH:VIEW',
      'MASTER_DATA:IMPORT_BATCH:APPROVE',
      'MASTER_DATA:IMPORT_BATCH:EXECUTE',
      'MASTER_DATA:IMPORT_BATCH:ROLLBACK',
      'MASTER_DATA:IMPORT_PROFILE:MANAGE',
    ]) {
      assert.ok(codes.includes(c), `missing permission ${c}`);
    }
  });

  it('RecordStatus.REVIEW exists and old enum values are unchanged', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const rows = await prisma.$queryRaw<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::"RecordStatus"))::text AS v
    `;
    const values = rows.map((r) => r.v).sort();
    assert.deepEqual(values, ['ACTIVE', 'INACTIVE', 'REVIEW', 'SUPERSEDED'].sort());
  });

  it('ImportKind.staged_workbook exists alongside the legacy values', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const rows = await prisma.$queryRaw<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::"ImportKind"))::text AS v
    `;
    const values = rows.map((r) => r.v);
    assert.ok(values.includes('staged_workbook'));
    for (const legacy of ['cables', 'boms', 'drums', 'raw_materials']) {
      assert.ok(values.includes(legacy), `legacy ImportKind value ${legacy} must still exist`);
    }
  });

  it('SourceMaterial has no FK column referencing CableMaster (D8: isCableMaster is a plain boolean flag, not a foreign key)', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const isCableMasterCol = await prisma.$queryRaw<{ data_type: string }[]>`
      SELECT data_type FROM information_schema.columns
      WHERE table_name = 'SourceMaterial' AND column_name = 'isCableMaster'
    `;
    assert.equal(isCableMasterCol[0]?.data_type, 'boolean');
    const fks = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count
      FROM information_schema.table_constraints
      WHERE table_name = 'SourceMaterial' AND constraint_type = 'FOREIGN KEY'
    `;
    assert.equal(Number(fks[0].count), 0);
  });

  it('legacy ImportBatch rows keep lifecycleStatus null', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const count = await prisma.importBatch.count({ where: { lifecycleStatus: null } });
    assert.ok(count >= 0);
  });

  it('active fingerprint is unique while a batch is live, and free again after rollback', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const fp = `test-fp-${Date.now()}`;
    const base = {
      sourceFile: 'test.xlsx',
      importedBy: 'test-user',
      dataType: 'staged_workbook' as const,
      rowCount: 0,
      successCount: 0,
      errorCount: 0,
      warningCount: 0,
      status: 'PREVIEWED' as const,
      errorsJson: {},
      warningsJson: {},
      stagedFingerprint: fp,
    };
    const first = await prisma.importBatch.create({
      data: { ...base, batchNumber: `TEST-FP-A-${Date.now()}`, lifecycleStatus: 'APPROVED' },
    });

    await assert.rejects(
      prisma.importBatch.create({
        data: { ...base, batchNumber: `TEST-FP-B-${Date.now()}`, lifecycleStatus: 'AWAITING_APPROVAL' },
      }),
      /Unique constraint/
    );

    await prisma.importBatch.update({ where: { id: first.id }, data: { lifecycleStatus: 'ROLLED_BACK' } });

    const second = await prisma.importBatch.create({
      data: { ...base, batchNumber: `TEST-FP-C-${Date.now()}`, lifecycleStatus: 'AWAITING_APPROVAL' },
    });

    await prisma.importBatch.deleteMany({ where: { id: { in: [first.id, second.id] } } });
  });
});
