/**
 * The freight coverage loader's database filter (JSON path on outputSnapshot) on real Postgres: only the
 * calculations of the CostSheet engine with freightIncluded true are returned, by id; and the staff freight at cost
 * of a priced line read from a real costing run and calculation.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { loadCalculationsWithCostedFreight } from './freightCoverageLoader';
import { loadLinesFreightAtCost } from './v2QuotationFreightAtCost';
import { freightForPrice, salesPriceCostBase } from '../domain/costing/salesPriceCostBase';

dotenv.config();
const prisma = getPrisma();
const stamp = `FCL${Date.now().toString(36).toUpperCase()}`;
const ids: Record<string, string> = {};
let runId = '';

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
    const run = await prisma!.costingRun.create({
      data: { costingRunNumber: `CR-${stamp}`, materialNumber: `MAT-${stamp}`, materialCost: 7000, manufacturingCost: 9500, currency: 'USD', costingDate: new Date() },
    });
    runId = run.id;
  });

  after(async () => {
    await prisma?.costingRun.deleteMany({ where: { costingRunNumber: { startsWith: `CR-${stamp}` } } });
    await prisma?.costingCalculation.deleteMany({ where: { calculationNumber: { startsWith: `CC-${stamp}` } } });
    await disconnectPrisma();
  });

  it('returns only the CostSheet calculations with freightIncluded true', async () => {
    const rows = await loadCalculationsWithCostedFreight(prisma!, Object.values(ids));
    assert.deepEqual(rows.map((r) => r.id), [ids.costed]);
    assert.deepEqual(rows[0].outputSnapshot, { costingEngine: 'COSTSHEET', freightIncluded: true });
  });

  it('reads the freight at cost of a priced line from its run and calculation', async () => {
    const base = salesPriceCostBase({ materialCost: 7000, manufacturingCost: 9500, currency: 'USD', costingEngine: 'COSTSHEET', costingOutputSnapshot: insured }, 'USD');
    const freight = freightForPrice(base, 14321.5);
    const out = await loadLinesFreightAtCost(prisma!, {
      currency: 'USD',
      lines: [
        { pricingSnapshot: { costingRunId: runId, v2CostingCalculationId: ids.costed, finalSellingPrice: (14321.5 + freight).toFixed(2) } },
        { pricingSnapshot: { costingRunId: runId, v2CostingCalculationId: ids.noFreight, finalSellingPrice: '9000' } },
      ],
    });
    assert.deepEqual(out, [freight, null]);
  });
});
