/**
 * The market price fetch against the database (the network is a synthetic page passed in): exchange rates are
 * created and submitted (never approved) with the buy side and the CBE date; an LME import is created in review
 * (never approved or published); the same prices again make nothing, also when they were rejected or made
 * inactive (so a Costing manager's rejection sticks); the run status is kept in AdminSetting and one
 * run of a kind holds it at a time.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { refreshMarketPrices } from './marketPriceService';
import { prismaMarketPriceStore } from './marketPriceStore';
import type { MarketFetch } from './marketSources';
import { MARKET_PRICE_STATUS_KEY } from '../../domain/market/marketPriceStatus';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

// A day no real rate or LME sheet uses.
const DAY = '2001-03-14';
const page = (body: string): MarketFetch => async () => ({ ok: true, status: 200, text: async () => body });
const CBE = [
  '<h3>Exchange rates on 14/03/2001</h3><table>',
  '<tr><td>US Dollar</td><td>3.8500</td><td>3.8600</td></tr>',
  '<tr><td>Euro</td><td>3.5100</td><td>3.5200</td></tr>',
  '<tr><td>Pound Sterling</td><td>5.6000</td><td>5.6200</td></tr></table>',
].join('');
const LME = '<h2>Official LME-Prices in US Dollar per tonne</h2><p>14. March 2001</p><table><tr><td>Copper</td><td>1,780.50</td></tr><tr><td>Aluminium</td><td>1,540.00</td></tr></table>';

describe('market prices in the database: drafts only, no duplicates, run status', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const actor = { id: 'market-test', name: 'Market Test' };
  let savedStatus: { valueJson: unknown } | null = null;
  const createdInstruments: string[] = [];

  before(async () => {
    const prisma = getPrisma()!;
    savedStatus = await prisma.adminSetting.findUnique({ where: { key: MARKET_PRICE_STATUS_KEY } });
    await prisma.adminSetting.deleteMany({ where: { key: MARKET_PRICE_STATUS_KEY } });
    for (const [code, name, costingUsage, sortOrder] of [
      ['COPPER', 'Copper', 'CABLE_COPPER', 1],
      ['ALUMINIUM', 'Aluminium', 'CABLE_ALUMINIUM', 2],
    ] as const) {
      const found = await prisma.marketMetalInstrument.findUnique({ where: { code } });
      if (!found) {
        await prisma.marketMetalInstrument.create({ data: { code, name, costingUsage, sortOrder } });
        createdInstruments.push(code);
      }
    }
  });

  after(async () => {
    const prisma = getPrisma()!;
    const rates = await prisma.costingExchangeRate.findMany({ where: { effectiveFrom: new Date(`${DAY}T00:00:00Z`) }, select: { id: true } });
    await prisma.auditEvent.deleteMany({ where: { entity: 'CostingExchangeRate', entityId: { in: rates.map((r) => r.id) } } });
    await prisma.costingExchangeRate.deleteMany({ where: { id: { in: rates.map((r) => r.id) } } });
    await prisma.marketMetalImportBatch.deleteMany({ where: { quoteDate: new Date(`${DAY}T00:00:00Z`) } });
    await prisma.marketMetalInstrument.deleteMany({ where: { code: { in: createdInstruments } } });
    await prisma.adminSetting.deleteMany({ where: { key: MARKET_PRICE_STATUS_KEY } });
    if (savedStatus) await prisma.adminSetting.create({ data: { key: MARKET_PRICE_STATUS_KEY, valueJson: savedStatus.valueJson as never } });
    await disconnectPrisma();
  });

  it('exchange rates: created and submitted with the buy side and the CBE date; the same page again makes nothing', async () => {
    const prisma = getPrisma()!;
    const deps = { fetch: page(CBE), now: () => new Date(`${DAY}T07:00:00Z`), store: prismaMarketPriceStore };
    const r = await refreshMarketPrices('FX', { by: 'user', actor }, deps);
    assert.equal(r.outcome, 'CREATED', r.message);
    const rows = await prisma.costingExchangeRate.findMany({ where: { effectiveFrom: new Date(`${DAY}T00:00:00Z`) }, orderBy: { fromCurrency: 'asc' } });
    assert.deepEqual(
      rows.map((x) => [x.fromCurrency, x.toCurrency, Number(x.rate), Number((x as { buyRate?: unknown }).buyRate), x.workflowStatus, x.approvedAt]),
      [
        ['EUR', 'LE', 3.52, 3.51, 'SUBMITTED', null],
        ['GBP', 'LE', 5.62, 5.6, 'SUBMITTED', null],
        ['USD', 'LE', 3.86, 3.85, 'SUBMITTED', null],
      ]
    );
    assert.match(rows[0].sourceReference || '', /^Central Bank of Egypt, rates of 2001-03-14/);

    const again = await refreshMarketPrices('FX', { by: 'schedule' }, { ...deps, now: () => new Date(`${DAY}T08:00:00Z`) });
    assert.equal(again.outcome, 'UNCHANGED');
    assert.equal(await prisma.costingExchangeRate.count({ where: { effectiveFrom: new Date(`${DAY}T00:00:00Z`) } }), 3, 'no duplicate');

    const status = await prismaMarketPriceStore.readStatus();
    assert.equal(status.FX.lastOutcome, 'UNCHANGED');
    assert.equal(status.FX.lastGood?.date, DAY);
    assert.equal(status.FX.runningUntil, null);
    assert.equal(status.FX.scheduledDay, DAY);

    // The rate table has no REJECTED state; a rate taken out of use (INACTIVE) is still the same value: not drafted again.
    await prisma.costingExchangeRate.updateMany({ where: { effectiveFrom: new Date(`${DAY}T00:00:00Z`) }, data: { workflowStatus: 'INACTIVE' } });
    const afterInactive = await refreshMarketPrices('FX', { by: 'user', actor }, { ...deps, now: () => new Date(`${DAY}T09:00:00Z`) });
    assert.equal(afterInactive.outcome, 'UNCHANGED');
    assert.equal(await prisma.costingExchangeRate.count({ where: { effectiveFrom: new Date(`${DAY}T00:00:00Z`) } }), 3);
  });

  it('LME: an import in review with copper and aluminium cash; never approved or published; no duplicate', async () => {
    const prisma = getPrisma()!;
    const deps = { fetch: page(LME), now: () => new Date(`${DAY}T13:00:00Z`), store: prismaMarketPriceStore };
    const r = await refreshMarketPrices('LME', { by: 'user', actor }, deps);
    assert.equal(r.outcome, 'CREATED', r.message);
    const batch = await prisma.marketMetalImportBatch.findFirstOrThrow({ where: { quoteDate: new Date(`${DAY}T00:00:00Z`) }, include: { rows: { include: { instrument: true } } } });
    assert.equal(batch.status, 'IN_REVIEW');
    assert.equal(batch.approvedAt, null);
    assert.equal(batch.publishedAt, null);
    assert.deepEqual(
      batch.rows.map((x) => [x.instrument.code, Number(x.cashAsk), x.isCurrent, x.status]).sort(),
      [
        ['ALUMINIUM', 1540, false, 'IN_REVIEW'],
        ['COPPER', 1780.5, false, 'IN_REVIEW'],
      ]
    );
    const again = await refreshMarketPrices('LME', { by: 'user', actor }, deps);
    assert.equal(again.outcome, 'UNCHANGED');
    assert.equal(await prisma.marketMetalImportBatch.count({ where: { quoteDate: new Date(`${DAY}T00:00:00Z`) } }), 1);

    // A Costing manager rejects the import: the same date and prices are not fetched again as a new draft.
    await prisma.marketMetalPrice.updateMany({ where: { importBatchId: batch.id }, data: { status: 'REJECTED' } });
    await prisma.marketMetalImportBatch.update({ where: { id: batch.id }, data: { status: 'REJECTED' } });
    const afterReject = await refreshMarketPrices('LME', { by: 'user', actor }, { ...deps, now: () => new Date(`${DAY}T14:00:00Z`) });
    assert.equal(afterReject.outcome, 'UNCHANGED', afterReject.message);
    assert.equal(await prisma.marketMetalImportBatch.count({ where: { quoteDate: new Date(`${DAY}T00:00:00Z`) } }), 1, 'the rejection sticks');
  });

  it('one run of a kind at a time', async () => {
    const now = new Date(`${DAY}T09:00:00Z`);
    assert.equal(await prismaMarketPriceStore.claimRun('LME', now, 60_000), true);
    assert.equal(await prismaMarketPriceStore.claimRun('LME', now, 60_000), false, 'held');
    assert.equal(await prismaMarketPriceStore.claimRun('FX', now, 60_000), true, 'the other kind is free');
    assert.equal(await prismaMarketPriceStore.claimRun('LME', new Date(now.getTime() + 61_000), 60_000), true, 'an old lease does not block');
    await prismaMarketPriceStore.saveKindStatus('LME', (s) => ({ ...s, runningUntil: null }));
    await prismaMarketPriceStore.saveKindStatus('FX', (s) => ({ ...s, runningUntil: null }));
  });
});
