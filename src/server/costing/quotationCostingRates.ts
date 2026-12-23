/**
 * What the costing of a quotation reads besides its cables, for Costing's screen: copper, aluminium and the exchange
 * rates with their source and date, and the BOM with the price state of each material. Reads only.
 *
 * It uses the same lookups as the costing engine's loader (published metal quotes, resolveFxTable, lmeUsdPerTonne,
 * getValidRawMaterialPrice, the pinned cable version), so it shows the same figures when no cable can be costed yet.
 */
import { getPrisma } from '../db';
import type { CostPreviewBomLine } from '../../domain/costing/costPreview';
import { exchangeRateSourceLabel, metalSourceLabel } from '../../domain/costing/costPreview';
import {
  bomPriceFromLookup,
  bomPriceFromMetal,
  type CostPreviewBomPrice,
  type CostPreviewMetalRate,
  type CostPreviewRateStrip,
} from '../../domain/costing/costPreviewPrices';
import { COST_SHEET_BASE_CURRENCY } from '../../domain/costing/costSheetTypes';
import { isBaseCurrency } from '../../domain/costing/costSheetMaterial';
import { bomUnitNotKgError, isBomKgUnit } from '../../domain/costing/costSheetBomScrap';
import { governedRateDates } from '../../domain/costing/costSheetStaleness';
import {
  buildFxContextFromCommercialMetadata,
  resolveFxRate,
  storedBuyRate,
  type FxConversionContext,
  type GovernedExchangeRateRecord,
} from '../../domain/currencyConversion';
import { readMetalPriceDate, resolveInquiryMetalPricingForCosting } from '../../domain/cableMetalPriceResolution';
import { buildInquiryMetalPricingFromMetadata } from '../../domain/inquiryMetalPricing';
import { isExcludedFromDirectRawMaterialCost } from '../../domain/rawMaterialClassification';
import { getValidRawMaterialPrice, type StoredPriceRecord } from '../../services/rawMaterialPriceGovernanceService';
import { resolveEffectiveBomVersion } from '../bomVersionRepository';
import { cableVersionIdOfLine, loadPinnedCableVersion } from '../cableVersions/cableVersionService';
import { getPublishedCableMetalQuotes, getPublishedCableMetalQuotesOnOrBefore } from '../marketMetalPriceDefaultRepository';
import { ACTIVE_WORKFLOW, lmeUsdPerTonne, resolveFxTable } from './costSheetReferenceLoaders';
import { metalOf } from './costSheetInputRepository';

export type MarketMetal = 'CU' | 'AL';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

async function governedExchangeRates(): Promise<GovernedExchangeRateRecord[]> {
  const rows = await prismaOrThrow().costingExchangeRate.findMany({
    where: { isCurrent: true, status: 'ACTIVE', workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
  });
  return rows.map((r) => ({
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rate: Number(r.rate),
    buyRate: storedBuyRate(r),
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo,
    workflowStatus: r.workflowStatus,
    code: r.code,
    approvedAt: r.approvedAt,
    createdAt: r.createdAt,
  }));
}

export interface QuotationRateArgs {
  /** The quotation header as the costing reads it. */
  metadata: Record<string, unknown>;
  currency: string;
  costingDate: Date;
  /** The metals the quotation's cables use. */
  usedMetals: ReadonlySet<MarketMetal>;
  /** Currencies the quotation's prices are in, besides its own and USD. */
  priceCurrencies: Iterable<string>;
}

function exchangeRateRows(currencies: Iterable<string>, fx: FxConversionContext, basis: 'BUY' | 'SELL'): CostPreviewRateStrip['exchangeRates'] {
  const codes = Array.from(new Set(Array.from(currencies, (c) => String(c || '').trim().toUpperCase()).filter((c) => c && !isBaseCurrency(c))));
  const table = resolveFxTable(codes, fx);
  return codes.map((currency) => {
    const rate = table[currency];
    const resolved = resolveFxRate(currency, COST_SHEET_BASE_CURRENCY, fx);
    if (!rate || !resolved.ok) return { currency, rate: null, toCurrency: COST_SHEET_BASE_CURRENCY, source: null, date: null };
    return {
      currency,
      rate: basis === 'BUY' ? rate.buy : rate.sell,
      toCurrency: COST_SHEET_BASE_CURRENCY,
      source: exchangeRateSourceLabel(resolved.resolution.source),
      date: governedRateDates([currency], fx)[0]?.date ?? null,
    };
  });
}

/** Both metals and the exchange rates of a quotation, from the quotation itself: it needs no cable that can be costed. */
export async function loadQuotationRates(args: QuotationRateArgs): Promise<CostPreviewRateStrip> {
  const metalDate = readMetalPriceDate(args.metadata);
  const [published, governed, setting] = await Promise.all([
    metalDate ? getPublishedCableMetalQuotesOnOrBefore(metalDate) : getPublishedCableMetalQuotes(),
    governedExchangeRates(),
    prismaOrThrow().costingEstimateSetting.findFirst({
      where: { status: 'ACTIVE', isCurrent: true, workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
      orderBy: { versionNo: 'desc' },
      select: { fxBasis: true },
    }),
  ]);
  const { pricing } = resolveInquiryMetalPricingForCosting(buildInquiryMetalPricingFromMetadata(args.metadata, args.currency), published);
  const fx = buildFxContextFromCommercialMetadata(args.currency, args.costingDate, args.metadata, governed);
  const metalCurrencies = [pricing.copperPriceCurrency, pricing.aluminiumPriceCurrency].filter((c): c is string => Boolean(c));
  const lme = lmeUsdPerTonne(pricing, resolveFxTable([args.currency, 'USD', ...metalCurrencies], fx));
  const metal = (code: MarketMetal): CostPreviewMetalRate => {
    const copper = code === 'CU';
    const name = copper ? 'Copper' : 'Aluminium';
    const used = args.usedMetals.has(code);
    const usdPerTonne = copper ? lme.CU : lme.AL;
    if (!(usdPerTonne > 0)) {
      const note = lme.errors.find((e) => e.includes(name.toLowerCase())) ?? null;
      return { metal: name, usdPerTonne: null, source: null, quoteDate: null, used, note };
    }
    return {
      metal: name,
      usdPerTonne,
      source: metalSourceLabel(
        copper ? pricing.copperPriceSource : pricing.aluminiumPriceSource,
        copper ? pricing.copperMarketPriceId : pricing.aluminiumMarketPriceId
      ),
      quoteDate: (copper ? pricing.copperMarketQuoteDate : pricing.aluminiumMarketQuoteDate) ?? metalDate,
      used,
      note: null,
    };
  };
  return {
    metals: [metal('CU'), metal('AL')],
    exchangeRates: exchangeRateRows([args.currency, 'USD', ...args.priceCurrencies], fx, setting?.fxBasis === 'BUY' ? 'BUY' : 'SELL'),
  };
}

export interface CableBom {
  lines: CostPreviewBomLine[];
  /** BOM lines the costing leaves out because their unit is not kg. */
  notKg: string[];
}

/** The BOM of the cable version a quotation line uses, for a line the engine did not cost. */
export async function loadCableBom(materialNumber: string, lineId: string, costingDate: Date): Promise<CableBom> {
  const prisma = prismaOrThrow();
  const pinned = await loadPinnedCableVersion(materialNumber, await cableVersionIdOfLine(lineId, materialNumber));
  const version = await resolveEffectiveBomVersion(materialNumber, costingDate, pinned?.bomVersionNo ?? undefined);
  const ofVersion = version != null ? { bomVersion: version } : {};
  const [governed, source] = await Promise.all([
    prisma.governedBomLine.findMany({ where: { cableMaterialNumber: materialNumber, status: 'APPROVED', ...ofVersion } }),
    prisma.cableBomLine.findMany({ where: { cableMaterialNumber: materialNumber, ...ofVersion } }),
  ]);
  const rows = governed.length > 0 ? governed : source;
  const codes = Array.from(new Set(rows.map((r) => r.rawMaterialCode)));
  const materials = new Map((await prisma.rawMaterial.findMany({ where: { code: { in: codes } } })).map((m) => [m.code.toUpperCase(), m]));
  const kg = new Map<string, number>();
  const notKg = new Set<string>();
  for (const r of rows) {
    const description = materials.get(r.rawMaterialCode.toUpperCase())?.description ?? null;
    if (isExcludedFromDirectRawMaterialCost(r.rawMaterialCode, description ?? undefined, r.uom)) continue;
    if (!isBomKgUnit(r.uom)) notKg.add(bomUnitNotKgError(r.rawMaterialCode, description, r.uom).message);
    else if (Number(r.consumption) > 0) kg.set(r.rawMaterialCode, (kg.get(r.rawMaterialCode) ?? 0) + Number(r.consumption));
  }
  return {
    notKg: Array.from(notKg),
    lines: Array.from(kg, ([materialCode, kgPerKm]) => ({
      materialCode,
      description: materials.get(materialCode.toUpperCase())?.description ?? null,
      kgPerKm,
      rule: '',
      autoRule: '',
      drum: false,
      chosen: false,
      scrapPercent: null,
    })),
  };
}

export interface BomMaterialPrices {
  metals: Set<MarketMetal>;
  /** Currencies of the prices found. */
  currencies: Set<string>;
  priceOf: (materialCode: string, strip: CostPreviewRateStrip) => CostPreviewBomPrice;
}

/** The price state of every BOM material of the quotation on its costing date, from the engine's own price lookup. */
export async function loadBomMaterialPrices(codes: readonly string[], costingDate: Date): Promise<BomMaterialPrices> {
  const prisma = prismaOrThrow();
  const wanted = Array.from(new Set(codes));
  const [materials, rows] = await Promise.all([
    prisma.rawMaterial.findMany({ where: { code: { in: wanted } } }),
    prisma.rawMaterialPrice.findMany({ where: { rawMaterialCode: { in: wanted }, status: 'ACTIVE', isCurrent: true } }),
  ]);
  const records: StoredPriceRecord[] = rows.map((p) => ({ ...p, price: p.price != null ? Number(p.price) : null }));
  const metalByCode = new Map(materials.map((m) => [m.code.toUpperCase(), metalOf(m)]));
  const priceByCode = new Map(
    wanted.map((code) => {
      const key = code.toUpperCase();
      const own = records.filter((r) => r.rawMaterialCode.toUpperCase() === key);
      const lookup = metalByCode.has(key)
        ? getValidRawMaterialPrice(code, costingDate, 'kg', undefined, 'PER_KG', own, true)
        : { code: 'RAW_MATERIAL_NOT_FOUND' as const };
      return [key, bomPriceFromLookup(lookup, own, costingDate)] as const;
    })
  );
  const isMetal = (code: string) => Boolean(metalByCode.get(code.toUpperCase()));
  return {
    metals: new Set(Array.from(metalByCode.values()).filter((m): m is MarketMetal => m === 'CU' || m === 'AL')),
    currencies: new Set(wanted.filter((c) => !isMetal(c)).map((c) => priceByCode.get(c.toUpperCase())!).filter((p) => p.state === 'APPROVED' && p.currency).map((p) => p.currency!)),
    priceOf: (code, strip) => {
      const metal = metalByCode.get(code.toUpperCase());
      if (metal) return bomPriceFromMetal(strip.metals.find((m) => m.metal === (metal === 'CU' ? 'Copper' : 'Aluminium')));
      return priceByCode.get(code.toUpperCase()) ?? bomPriceFromLookup({ code: 'PRICE_NOT_CONFIGURED' }, [], costingDate);
    },
  };
}
