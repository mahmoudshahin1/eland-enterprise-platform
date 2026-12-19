/**
 * The freight coverage loader's database filter (JSON path on outputSnapshot) on real Postgres: only the
 * calculations of the CostSheet engine with freightIncluded true are returned, by id. (The staff freight at cost is
 * recorded at Price time and read from the pricing snapshot: costSheetC1FollowUps.db.test.ts covers it.)
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { loadCalculationsWithCostedFreight } from './freightCoverageLoader';

dotenv.config();
const prisma = getPrisma();
const stamp = `FCL${Date.now().toString(36).toUpperCase()}`;
const ids: Record<string, string> = {};

const insured = {
  costingEngine: 'COSTSHEET',
  freightIncluded: true,
  resultCurrency: 'USD',
  costSheet: { input: { shipping: { ins: 0.011 } }, result: { shipping: 3410.37, insuranceCharged: true, totalPrice: 12345.67, quoteCurrency: 'USD' } },
};
const SNAPSHOTS: Record<string, unknown> = {
  costed: insured,
  noFreight: { costingEngine: 'COSTSHEET', freightIncluded: false },
  otherEngine: { costingEngine: 'LEGACY', freightIncluded: true },
  stringTrue: { costingEngine: 'COSTSHEET', freightIncluded: 'true' },
  empty: {},
};

describe('freight coverage loader on Postgres', { skip: prisma ? false : 'DATABASE_URL not set' }, () => {
  before(async () => {
    for (const [key, outputSnapshot] of Object.entries(SNAPSHOTS)) {
      const row = await prisma!.costingCalculation.create({
        data: { calculationNumber: `CC-${stamp}-${key}`, costingDate: new Date(), materialNumber: `MAT-${stamp}`, status: 'LOCKED', outputSnapshot: outputSnapshot as object },
      });
      ids[key] = row.id;
    }
  });

  after(async () => {
    await prisma?.costingCalculation.deleteMany({ where: { calculationNumber: { startsWith: `CC-${stamp}` } } });
    await disconnectPrisma();
  });

  it('returns only the CostSheet calculations with freightIncluded true', async () => {
    const rows = await loadCalculationsWithCostedFreight(prisma!, Object.values(ids));
    assert.deepEqual(rows.map((r) => r.id), [ids.costed]);
    assert.deepEqual(rows[0].outputSnapshot, { costingEngine: 'COSTSHEET', freightIncluded: true });
  });
});
