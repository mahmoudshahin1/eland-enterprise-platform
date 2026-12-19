/**
 * The database side of the market price fetch: the run status (one AdminSetting row, no schema change), the
 * exchange-rate table through costingExchangeRateRepository (create, then submit; never approve) and the LME imports
 * through marketMetalImportRepository (create in review; never approve or publish).
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { createCostingExchangeRate, submitCostingExchangeRate } from '../costingExchangeRateRepository';
import { createMarketMetalImport } from '../marketMetalImportRepository';
import { storedBuyRate } from '../../domain/currencyConversion';
import {
  MARKET_PRICE_STATUS_KEY,
  readMarketPriceStatus,
  type MarketKindStatus,
  type MarketPriceKind,
  type MarketPriceStatus,
} from '../../domain/market/marketPriceStatus';
import { fxDraftAlreadyStored, lmeTableText, metalDraftAlreadyStored, type FxDraft, type MarketPriceStore, type MetalDraft } from './marketPriceService';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

const utcDay = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * Changes the stored status with an optimistic check on the row version, so two runs (two workers, or a press during
 * the job) never overwrite each other. `change` returns null to change nothing; the result says whether it changed.
 */
async function changeStatus(change: (current: MarketPriceStatus) => MarketPriceStatus | null): Promise<boolean> {
  const prisma = requirePrisma();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await prisma.adminSetting.findUnique({ where: { key: MARKET_PRICE_STATUS_KEY } });
    const next = change(readMarketPriceStatus(row?.valueJson));
    if (!next) return false;
    const valueJson = next as unknown as Prisma.InputJsonValue;
    if (!row) {
      try {
        await prisma.adminSetting.create({ data: { key: MARKET_PRICE_STATUS_KEY, valueJson } });
        return true;
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') continue;
        throw err;
      }
    }
    const done = await prisma.adminSetting.updateMany({
      where: { key: MARKET_PRICE_STATUS_KEY, version: row.version },
      data: { valueJson, version: { increment: 1 } },
    });
    if (done.count === 1) return true;
  }
  throw new Error('The market price status kept changing under this run. Try again.');
}

export const prismaMarketPriceStore: MarketPriceStore = {
  async readStatus() {
    const row = await requirePrisma().adminSetting.findUnique({ where: { key: MARKET_PRICE_STATUS_KEY } });
    return readMarketPriceStatus(row?.valueJson);
  },

  claimRun(kind: MarketPriceKind, now: Date, leaseMs: number) {
    return changeStatus((current) => {
      const until = current[kind].runningUntil ? Date.parse(current[kind].runningUntil!) : Number.NaN;
      if (Number.isFinite(until) && until > now.getTime()) return null;
      return { ...current, [kind]: { ...current[kind], runningUntil: new Date(now.getTime() + leaseMs).toISOString() } };
    });
  },

  async saveKindStatus(kind: MarketPriceKind, update: (current: MarketKindStatus) => MarketKindStatus) {
    await changeStatus((current) => ({ ...current, [kind]: update(current[kind]) }));
  },

  // Any state: a rate of the same pair, date and values (draft, submitted, approved, active, inactive or superseded)
  // is not fetched again as a new draft. The rate table has no REJECTED state; a rate a Costing manager takes out of
  // use stays stored, so its value is not drafted again either (as a rejected LME import below).
  async fxRateStored(draft: FxDraft) {
    const rows = await requirePrisma().costingExchangeRate.findMany({
      where: { fromCurrency: draft.fromCurrency, toCurrency: draft.toCurrency, effectiveFrom: utcDay(draft.effectiveFrom) },
    });
    return fxDraftAlreadyStored(rows.map((r) => ({ rate: r.rate, buyRate: storedBuyRate(r) })), draft);
  },

  async createFxDraft(draft: FxDraft, actor) {
    const created = await createCostingExchangeRate(
      {
        fromCurrency: draft.fromCurrency,
        toCurrency: draft.toCurrency,
        rate: draft.rate,
        buyRate: draft.buyRate,
        effectiveFrom: draft.effectiveFrom,
        sourceReference: draft.sourceReference,
        changeNotes: draft.changeNotes,
      },
      actor
    );
    await submitCostingExchangeRate(created.id, actor);
    return { id: created.id, code: created.code };
  },

  // Any state of the import and its rows, REJECTED included, as for rates: a rejected LME import is not fetched again
  // as a new draft for the same date and prices, so a Costing manager's rejection sticks.
  async metalPricesStored(draft: MetalDraft) {
    const rows = await requirePrisma().marketMetalPrice.findMany({
      where: { quoteDate: utcDay(draft.date), instrument: { code: { in: ['COPPER', 'ALUMINIUM'] } } },
      select: { importBatchId: true, cashAsk: true, instrument: { select: { code: true } } },
    });
    return metalDraftAlreadyStored(rows.map((r) => ({ importBatchId: r.importBatchId, instrumentCode: r.instrument.code, cashAsk: r.cashAsk })), draft);
  },

  async createMetalDraft(draft: MetalDraft, actor) {
    // Without the two instruments the import would have no rows: refuse before making an empty one.
    const instruments = await requirePrisma().marketMetalInstrument.count({ where: { code: { in: ['COPPER', 'ALUMINIUM'] } } });
    if (instruments < 2) throw new Error('The LME instruments Copper and Aluminium are not set up in Master Data.');
    const batch = await createMarketMetalImport({ sourceFileName: draft.sourceName, mimeType: 'text/plain', tableText: lmeTableText(draft) }, actor);
    return { id: batch.id };
  },
};
