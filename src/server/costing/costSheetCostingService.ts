/**
 * Runs the CostSheet estimate for one inquiry line and projects it onto the CostingPreviewResult shape.
 * Legacy readiness gates 1-3 (engineering, BOM, raw materials) stay as evaluated by costingEngine; prices, FX and
 * drums come from the new engine. All cost numbers come from the engine.
 */
import type { CostingPreviewResult, MaterialLinePreview } from '../costingOrchestrationService';
import { computeCostSheetEstimate } from '../../domain/costing/costSheetEstimate';
import { buildCostSheetGates } from '../../domain/costing/costSheetGates';
import { cairoDay, costSheetStalenessWarnings, governedRateDates, type CostSheetStaleWarning } from '../../domain/costing/costSheetStaleness';
import { readMetalPriceDate } from '../../domain/cableMetalPriceResolution';
import type {
  CostSheetEstimateInput,
  CostSheetEstimateResult,
  CostSheetGateError,
} from '../../domain/costing/costSheetTypes';
import { roundMoney } from '../../domain/inquiryLineValue';
import { normalizeCostingCurrency } from '../../domain/currencyConversion';
import type { FxConversionContext, FxSnapshotEntry } from '../../domain/currencyConversion';
import type { InquiryMetalPricing } from '../../domain/inquiryMetalPricing';
import type { StructuredCostingRequest } from '../../services/costingRequestService';
import type { CostingContainerStudyPinSuccess } from '../costingContainerStudyPinService';
import { loadCostSheetInput } from './costSheetInputRepository';
import type { CostSheetPlanDrumRow } from '../../domain/costing/costSheetDrumStandardLength';

export const COSTSHEET_ENGINE = 'COSTSHEET';

export interface CostSheetBreakdownPayload {
  engine: typeof COSTSHEET_ENGINE;
  decision5: string;
  input: CostSheetEstimateInput | null;
  result: CostSheetEstimateResult | null;
  errors: CostSheetGateError[];
  assumedDrumPlan: boolean;
  drumSource: string;
  bomSource: string;
  marginSource: string;
  incoterm: string | null;
  /** Freight of the pinned container study is part of this line's cost; the financial offer must not add it again. */
  freightIncluded: boolean;
  warnings: string[];
}

export interface CostSheetApplyOutcome {
  engineRan: boolean;
  ok: boolean;
  freightIncluded: boolean;
  /** Order-total cost incl. overheads and freight in the quote currency, 2 dp; null when not costed. */
  lineTotal: number | null;
  materialCost: number | null;
  manufacturingCost: number | null;
}

const LEGACY_GATE = /Gate [123] Failed/;

/**
 * Old market data (OneFlow checklist): the LME price of each metal the BOM prices from the LME (not a fixed metal
 * base) should be the previous London business day's, and each rate-table exchange rate used at most 4 days old.
 */
function marketStaleness(
  input: CostSheetEstimateInput,
  currenciesUsed: readonly string[],
  args: { request: StructuredCostingRequest; inquiryMetalPricing: InquiryMetalPricing; fxContext: FxConversionContext },
  now: Date = new Date()
): CostSheetStaleWarning[] {
  const inBom = new Set(input.bom.map((b) => b.materialCode));
  const metals = input.metalBase.mode === 'fixed'
    ? []
    : (['CU', 'AL'] as const).filter((m) => input.materials.some((x) => x.metal === m && inBom.has(x.code)));
  const metalDate = readMetalPriceDate(args.request.commercialMetadata as Record<string, unknown> | undefined);
  const pricing = args.inquiryMetalPricing;
  return costSheetStalenessWarnings({
    today: cairoDay(now),
    metals: metals.map((metal) => ({
      metal,
      date: (metal === 'CU' ? pricing.copperMarketQuoteDate : pricing.aluminiumMarketQuoteDate) ?? metalDate,
    })),
    rates: governedRateDates(currenciesUsed, args.fxContext),
  });
}

export async function applyCostSheetEngine(
  preview: CostingPreviewResult,
  args: {
    request: StructuredCostingRequest;
    inquiryId?: string;
    inquiryLineId?: string;
    drumPlanId?: string | null;
    /** The drum rows of a drum plan not yet in the database (Costing done); used instead of reading drumPlanId. */
    drumPlanRows?: CostSheetPlanDrumRow[];
    csPin: CostingContainerStudyPinSuccess | null;
    inquiryMetalPricing: InquiryMetalPricing;
    fxContext: FxConversionContext;
  }
): Promise<CostSheetApplyOutcome> {
  const { request } = args;
  const legacyReasons = preview.blockingReasons.filter((r) => LEGACY_GATE.test(r));
  // Prices / FX are owned by the CostSheet engine now: drop the legacy Gate 4 verdicts.
  const keptReasons = preview.blockingReasons.filter((r) => !/Gate 4 Failed/.test(r));
  const canRun =
    preview.errorCode !== 'CABLE_NOT_FOUND' && Number(request.quantity) > 0 && Number(request.lengthMeters) > 0;

  const loaded = canRun
    ? await loadCostSheetInput({
        request,
        costingDate: new Date(preview.costingDate),
        inquiryId: args.inquiryId,
        inquiryLineId: args.inquiryLineId,
        drumPlanId: args.drumPlanId,
        drumPlanRows: args.drumPlanRows,
        csPin: args.csPin,
        inquiryMetalPricing: args.inquiryMetalPricing,
        fxContext: args.fxContext,
      })
    : null;

  const outcome = loaded?.input ? computeCostSheetEstimate(loaded.input) : null;
  // A material costed at 0 for its own missing price (R13-0 item 6) never fails the estimate; its alarm still
  // reaches the gates the same way a hard engine error would.
  const engineErrors: CostSheetGateError[] | null = outcome
    ? outcome.ok === false
      ? outcome.errors
      : outcome.result.priceAlarms
    : loaded
      ? loaded.loadErrors
      : null;
  const staleWarnings = loaded?.input
    ? marketStaleness(loaded.input, outcome && outcome.ok === true ? Object.keys(outcome.result.ratesUsed) : [], args)
    : [];
  const { gates, bomStatus, fxStatus } = buildCostSheetGates({
    legacyBlockingReasons: legacyReasons,
    engineErrors: outcome ? engineErrors : loaded && loaded.loadErrors.length ? loaded.loadErrors : null,
    loadErrors: outcome ? loaded?.loadErrors ?? [] : [],
    assumedDrumPlan: loaded?.assumedDrumPlan ?? false,
    drumPriceMissing: loaded?.drumPriceMissing ?? false,
    staleWarnings,
  });

  const blocking = [...keptReasons];
  const allErrors = [...(outcome && outcome.ok === false ? outcome.errors : []), ...(loaded?.loadErrors ?? [])];
  if (!loaded?.input && loaded && loaded.bomSource === 'NONE' && !blocking.some((r) => /Gate 2/.test(r))) {
    blocking.push('Gate 2 Failed: Cable has no approved BOM lines.');
  }
  for (const e of allErrors) blocking.push(`${e.code}: ${e.message}`);

  const result = outcome && outcome.ok === true ? outcome.result : null;
  const payload: CostSheetBreakdownPayload = {
    engine: COSTSHEET_ENGINE,
    decision5: 'CONFIRMED 2026-11-26 (CostSheet estimate replaces Option B)',
    input: loaded?.input ?? null,
    result,
    errors: allErrors,
    assumedDrumPlan: loaded?.assumedDrumPlan ?? false,
    drumSource: loaded?.drumSource ?? 'DEFAULT_PLAN',
    bomSource: loaded?.bomSource ?? 'NONE',
    marginSource: loaded?.marginSource ?? 'NONE',
    incoterm: loaded?.incoterm ?? null,
    freightIncluded: Boolean(result && loaded?.freightIncluded),
    warnings: loaded?.warnings ?? [],
  };

  preview.costingEngine = COSTSHEET_ENGINE;
  preview.gates = gates;
  preview.bomStatus = bomStatus;
  preview.fxStatus = fxStatus;
  preview.costSheet = payload;
  preview.assumedDrumPlan = payload.assumedDrumPlan;
  preview.freightIncluded = payload.freightIncluded;
  preview.calculationWarnings = [...(preview.calculationWarnings || []), ...payload.warnings];
  if (result && blocking.length > 0) {
    preview.calculationWarnings = [
      ...preview.calculationWarnings,
      ...blocking.map((b) => `ALARM: ${b}`),
    ];
    preview.blockingReasons = [];
  } else {
    preview.blockingReasons = blocking;
  }

  if (!result) {
    preview.status = 'NOT_READY';
    preview.costingStatus = 'BLOCKED';
    preview.errorCode = preview.errorCode && !/PRICE|FX_NOT/.test(preview.errorCode) ? preview.errorCode : allErrors[0]?.code || 'COSTING_NOT_READY';
    return { engineRan: Boolean(outcome), ok: false, freightIncluded: false, lineTotal: null, materialCost: null, manufacturingCost: null };
  }

  const km = result.km;
  const q = result.quoteRate;
  preview.status = 'READY';
  preview.errorCode = undefined;
  preview.costingStatus = preview.calculationWarnings.length ? 'CALCULATED_WITH_WARNINGS' : 'PREVIEW_READY';
  preview.currency = request.currency;
  preview.resultCurrency = request.currency;
  const priceIds = new Map(preview.materialBreakdown.map((l) => [l.rawMaterialCode.toUpperCase(), l.priceId]));
  const rmByCode = new Map((loaded?.input?.materials ?? []).map((m) => [m.code, m]));
  preview.materialBreakdown = result.lines.map((l): MaterialLinePreview => {
    const m = rmByCode.get(l.materialCode);
    const lineCost = (l.lineValue / q) * km;
    const sourceCurrency = m?.metal ? 'USD' : m?.currency;
    const normalizedSourceCurrency = sourceCurrency ? normalizeCostingCurrency(sourceCurrency) : undefined;
    const normalizedQuoteCurrency = normalizeCostingCurrency(request.currency);
    const fxRate =
      normalizedSourceCurrency && normalizedSourceCurrency !== normalizedQuoteCurrency
        ? result.ratesUsed[normalizedSourceCurrency] ?? result.ratesUsed[String(sourceCurrency).trim().toUpperCase()]
        : undefined;
    return {
      rawMaterialCode: l.materialCode,
      rawMaterialDesc: l.description || '',
      baseConsumptionPerKm: l.kgPerKm,
      scrapRate: l.scrapFraction,
      scrapSource: l.scrapSource === 'NONE' ? 'NONE' : 'SCRAP_RULE',
      adjustedConsumptionPerKm: l.kgPerKm * (1 + l.scrapFraction),
      totalConsumption: l.kgPerKm * km,
      consumptionUom: 'kg',
      unitPrice: l.costPerKg,
      priceCurrency: 'LE',
      lineCost,
      originalLineCost:
        fxRate != null && Number.isFinite(fxRate) && fxRate !== 0 ? lineCost / fxRate : undefined,
      originalCurrency:
        normalizedSourceCurrency && normalizedSourceCurrency !== normalizedQuoteCurrency
          ? normalizedSourceCurrency
          : undefined,
      fxRate,
      fxRateSource: fxRate != null ? 'COSTSHEET_RATES_USED' : undefined,
      priceId: priceIds.get(l.materialCode.toUpperCase()),
      pricingSource: COSTSHEET_ENGINE,
      metalType: m?.metal || 'NONE',
      calculationNotes: `${l.kgPerKm} kg/km x (1 + ${(l.scrapFraction * 100).toFixed(3)} % scrap${l.scrapSource === 'DRUM_PLAN' ? ' from drum plan' : l.rule ? ` ${l.rule}` : ''}) x ${l.costPerKg.toFixed(4)} LE/kg`,
    };
  });
  const scrapCost = result.lines.reduce((a, l) => a + (l.kgPerKm * l.scrapFraction * l.costPerKg) / q, 0) * km;
  const materialCost = roundMoney(result.materialPerKmQuote * km);
  const manufacturing = roundMoney(result.totalCost);
  const lineTotal = roundMoney(result.grandCost);
  preview.totals = {
    materialCost: String(materialCost),
    scrapAdjustmentCost: String(roundMoney(scrapCost)),
    layerTotals: preview.totals.layerTotals,
    manufacturingTotal: String(manufacturing),
    lineTotal: String(lineTotal),
  };
  preview.scrapCostStatus = result.lines.some((l) => l.scrapSource !== 'NONE') ? 'CONFIGURED' : 'NOT_CONFIGURED';
  preview.fxSnapshot = Object.entries(result.ratesUsed).map(
    ([from, rate]): FxSnapshotEntry => ({ fromCurrency: from, toCurrency: 'LE', rate, source: 'GOVERNED_TABLE' })
  );
  preview.unpricedMaterials = undefined;
  preview.partial = false;
  return { engineRan: true, ok: true, freightIncluded: payload.freightIncluded, lineTotal, materialCost, manufacturingCost: manufacturing };
}
