// R-4: CableDrumUsage was renamed to MaterialDrumUsage (data-preserving), with no FK to CableMaster.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { FIELD_CATALOG } from './fieldCatalog';

dotenv.config();

describe('Import Center R-4: MaterialDrumUsage', () => {
  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });
  after(async () => {
    await disconnectPrisma();
  });

  it('table is renamed, old table is gone, indexes follow the new name', async () => {
    const prisma = getPrisma()!;
    const tables = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
      AND table_name IN ('CableDrumUsage', 'MaterialDrumUsage')`;
    assert.deepEqual(tables.map((t) => t.table_name), ['MaterialDrumUsage']);
    const idx = await prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE tablename = 'MaterialDrumUsage' ORDER BY indexname`;
    assert.deepEqual(idx.map((i) => i.indexname), [
      'MaterialDrumUsage_drumCode_idx', 'MaterialDrumUsage_importBatchId_idx',
      'MaterialDrumUsage_importBatchId_sourceRowId_key',
      'MaterialDrumUsage_materialNumber_idx', 'MaterialDrumUsage_pkey',
    ]);
    assert.equal(typeof (await prisma.materialDrumUsage.count()), 'number');
  });

  it('has no foreign key to CableMaster (D8): keyed by material number only', async () => {
    const prisma = getPrisma()!;
    const fks = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.table_constraints
      WHERE table_name = 'MaterialDrumUsage' AND constraint_type = 'FOREIGN KEY'`;
    assert.equal(fks[0].n, 0);
  });

  it('data type id is stable and the label/target are material-based', () => {
    assert.equal(FIELD_CATALOG.c2_drum_usage.target, 'MaterialDrumUsage');
    assert.match(FIELD_CATALOG.c2_drum_usage.label, /Material drum usage/);
  });
});
