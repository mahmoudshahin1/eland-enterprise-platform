/**
 * Costing's cost preview: before Costing done, Costing sees what Costing done would lock for each cable (cost per
 * metre, line total and its parts, the metal prices and exchange rates with their dates) and what would stop it.
 *
 * It runs the Costing done checks and the V2 costing engine through the same code as Costing done
 * (dryRunCostingDone), as a dry run: it saves nothing, locks nothing, and changes no status, version or audit trail.
 */
import { loadCostPreviewFreight } from './costing/quotationFreightService';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { laggingPreviewWarnings } from './lagging/laggingPlan';
import { packingPreviewWarnings } from './packing/linePackingCosting';
import { availableFlowActions } from '../domain/quotationFlow';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import { resolveFxRate } from '../domain/currencyConversion';
import { governedRateDates } from '../domain/costing/costSheetStaleness';
import { readMetalPriceDate } from '../domain/cableMetalPriceResolution';
import { COST_SHEET_BASE_CURRENCY } from '../domain/costing/costSheetTypes';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { readBomScrapChoices } from '../domain/costing/costSheetBomScrap';
import { readDrumStandardLengths, standardLengthOf } from '../domain/costing/costSheetDrumStandardLength';
import {
  costPreviewBomLines,
  costPreviewLine,
  costPreviewTotal,
  costPreviewWarnings,
  costingDoneWouldPass,
  exchangeRateSourceLabel,
  metalSourceLabel,
  metalsUsed,
  scrapRuleNames,
  type CostPreview,
  type CostPreviewEngineLine,
  type CostPreviewExchangeRate,
  type CostPreviewLine,
  type CostPreviewMetal,
  type NotCostedCode,
} from '../domain/costing/costPreview';
import { rateStripWithEngine, type CostPreviewRateStrip } from '../domain/costing/costPreviewPrices';
import type { CostPreviewPriceEntry } from '../domain/costing/costPreviewPrices';
import { quotationPriceKeyOf } from './costing/quotationPriceKeyRepository';
import { quotationPriceEntry } from './costing/quotationPriceEntry';
import { ALARM_BOM_MISSING } from '../domain/pricingAlarms';
import { normalizeCostingDate } from '../services/costingRequestService';
import { loadBomMaterialPrices, loadCableBom, loadQuotationRates } from './costing/quotationCostingRates';
import { dryRunCostingDone, estimateSettingsMissing, type CheckedCostingDoneLine } from './quotationFlowCostingDone';
import type { ComputedInquiryLineCosting } from './costingOrchestrationService';
import {
  QuotationFlowError,
  VIP_NOT_ON_PATH,
  canJoinPath,
  isVipInquiry,
  loadVersion,
  requireActor,
  stateOf,
} from './quotationFlowService';

export const COST_PREVIEW_ONLY_COSTING = 'Only Costing sees the cost preview.';
export const COST_PREVIEW_NOT_AT_COSTING = 'The cost preview is shown while the quotation is with Costing, before Costing done.';
export const COST_PREVIEW_NOT_V2 = 'This quotation is not costed from the Technical Office Cutting & Drums, so it has no cost preview.';

function engineLine(computed: ComputedInquiryLineCosting | null): CostPreviewEngineLine | null {
  const sheet = computed?.preview.costSheet;
  if (!computed || !sheet?.input || !sheet.result) return null;
  return { lineTotal: computed.lineTotalFinal, lengthMeters: Number(computed.request.lengthMeters), input: sheet.input, result: sheet.result };
}

/** The metal prices the engine used, with their source and quote date (only the metals the BOMs use). */
function previewMetals(costed: ComputedInquiryLineCosting[]): CostPreviewMetal[] {
  const first = costed[0];
  if (!first) return [];
  const inputs = costed.map((c) => c.preview.costSheet?.input).filter((i): i is NonNullable<typeof i> => Boolean(i));
  const pricing = first.costSheetContext.metalPricing;
  const metalDate = readMetalPriceDate(first.request.commercialMetadata as Record<string, unknown> | undefined);
  return metalsUsed(inputs).map((m) => {
    const copper = m === 'CU';
    const lme = inputs[0]!.lme;
    return {
      metal: copper ? 'Copper' : 'Aluminium',
      usdPerTonne: copper ? lme.CU : lme.AL,
      source: metalSourceLabel(
        copper ? pricing.copperPriceSource : pricing.aluminiumPriceSource,
        copper ? pricing.copperMarketPriceId : pricing.aluminiumMarketPriceId
      ),
      quoteDate: (copper ? pricing.copperMarketQuoteDate : pricing.aluminiumMarketQuoteDate) ?? metalDate,
    };
  });
}

/**
 * The exchange rates the engine used (to its base currency), with where each came from and its date: the Cairo day
 * the rate applies from, the same day the FX age warning counts from (governedRateDates).
 */
export function previewExchangeRates(costed: ComputedInquiryLineCosting[]): CostPreviewExchangeRate[] {
  const seen = new Map<string, CostPreviewExchangeRate>();
  for (const computed of costed) {
    const result = computed.preview.costSheet?.result;
    if (!result) continue;
    const fx = computed.costSheetContext.fxContext;
    for (const [currency, rate] of Object.entries(result.ratesUsed)) {
      if (seen.has(currency)) continue;
      const resolved = resolveFxRate(currency, COST_SHEET_BASE_CURRENCY, fx);
      const source = resolved.ok ? resolved.resolution.source : 'GOVERNED_TABLE';
      const date = governedRateDates([currency], fx)[0]?.date ?? null;
      seen.set(currency, { currency, rate, toCurrency: COST_SHEET_BASE_CURRENCY, source: exchangeRateSourceLabel(source), date });
    }
  }
  return Array.from(seen.values());
}

/** Why a line Costing done accepts still has no full cost: no BOM, or the estimate settings are missing. Null when it has one. */
function notCosted(line: CheckedCostingDoneLine): { notCosted: string; notCostedCode: NotCostedCode } | null {
  if (line.prepared?.bomAlarms.includes(ALARM_BOM_MISSING)) {
    return { notCostedCode: 'NO_BOM', notCosted: `cable ${line.materialNumber} has no BOM. The offer cannot be issued with it: import its BOM and calculate again, or Sales sends the quotation back to Costing later.` };
  }
  if (line.reason || !line.computed || engineLine(line.computed)) return null;
  return estimateSettingsMissing(line.computed)
    ? { notCostedCode: 'NO_SETTINGS', notCosted: 'there is no active Costing Estimate Setting (CostSheet Parameters), so overheads, freight and drums are not in the cost.' }
    : { notCostedCode: 'NO_COST_SHEET', notCosted: 'the cost sheet of this cable cannot be worked out; see the warnings.' };
}

function previewLine(line: CheckedCostingDoneLine, metadata: unknown) {
  const lengths = readDrumStandardLengths(metadata, line.lineId);
  const plan = line.prepared?.drumPlan.mapped;
  const sheet = line.computed?.preview.costSheet;
  const costPerKg = new Map(sheet?.result?.lines.map((l) => [l.materialCode, Math.round(l.costPerKg * 10000) / 10000]) ?? []);
  return costPreviewLine({
    lineId: line.lineId,
    lineNumber: line.lineNumber,
    materialNumber: line.materialNumber,
    description: line.cableDescription,
    metres: plan ? plan.totalPlannedLengthM : line.drumRows.reduce((n, r) => n + r.numberOfDrums * r.cuttingLengthM, 0),
    drums: plan ? plan.drumCount : line.drumRows.reduce((n, r) => n + r.numberOfDrums, 0),
    engine: engineLine(line.computed),
    blocker: line.reason,
    ...notCosted(line),
    // The BOM alarm is already said in words: the engine's own gate text about the same BOM is left out.
    warnings: line.computed
      ? costPreviewWarnings(line.computed.preview.calculationWarnings, line.computed.preview.gates).filter((w) => !line.prepared?.bomAlarms.length || !/Gate 2 Failed/.test(w))
      : [],
    bom: sheet?.input ? costPreviewBomLines(sheet.input, sheet.result, readBomScrapChoices(metadata, line.lineId)).map((b) => ({ ...b, costPerKg: costPerKg.get(b.materialCode) ?? null })) : [],
    drumRows: line.drumRows.map((r) => ({
      drumCode: r.drumCode,
      numberOfDrums: r.numberOfDrums,
      cuttingLengthM: r.cuttingLengthM,
      standardLengthM: standardLengthOf(lengths, r.drumCode, r.cuttingLengthM),
    })),
  });
}

/**
 * The quotation version Costing works on before Costing done, for a Costing user: the same rule as the Costing done
 * button (the current version, with Costing). Used by the cost preview and by the BOM scrap choice.
 */
export async function loadVersionWithCosting(inquiryId: string, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.costing) throw new QuotationFlowError(COST_PREVIEW_ONLY_COSTING, 'FORBIDDEN');
  const version = await loadVersion(inquiryId);
  if (isVipInquiry(version)) throw new QuotationFlowError(VIP_NOT_ON_PATH, 'INVALID_STATE');
  if (!isV2InquiryMetadata(version.commercialMetadata)) throw new QuotationFlowError(COST_PREVIEW_NOT_V2, 'INVALID_STATE');
  const open = version.isCurrent && canJoinPath(version) && version.status !== 'CANCELLED' && version.status !== 'CLOSED';
  if (!open || !availableFlowActions(stateOf(version), who.id, who.roles).includes('costing_complete')) {
    throw new QuotationFlowError(COST_PREVIEW_NOT_AT_COSTING, 'INVALID_STATE');
  }
  return version;
}

/**
 * What Costing sees before and beside the cost: every cable's BOM (its own when the engine did not run), the price
 * and state of each material, both metals and the exchange rates, whether or not a cable can be costed.
 */
async function withRatesAndPrices(
  version: { id: string },
  metadata: Record<string, unknown>,
  lines: CostPreviewLine[],
  engine: { metals: CostPreviewMetal[]; exchangeRates: CostPreviewExchangeRate[]; bomVersionOf: ReadonlyMap<string, number | undefined> },
  actor: RequestActor
): Promise<{ rates: CostPreviewRateStrip; priceEntry: CostPreviewPriceEntry }> {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  const header = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: version.id }, select: { currency: true, inquiryDate: true } });
  // The costing's own date and currency (buildV2CostingRequestFromHandoff).
  const costingDate = new Date(normalizeCostingDate(header.inquiryDate));
  const currency = (header.currency || 'USD').toUpperCase();
  for (const line of lines) {
    if (line.bom?.length || !line.materialNumber || !line.lineId) continue;
    const own = await loadCableBom(line.materialNumber, line.lineId, costingDate, engine.bomVersionOf.get(line.lineId));
    line.bom = own.lines;
    line.bomCosted = false;
    line.warnings = Array.from(new Set([...line.warnings, ...own.notKg]));
  }
  const prices = await loadBomMaterialPrices(lines.flatMap((l) => (l.bom ?? []).map((b) => b.materialCode)), costingDate, await quotationPriceKeyOf(version.id));
  const own = await loadQuotationRates({ metadata, currency, costingDate, usedMetals: prices.metals, priceCurrencies: prices.currencies });
  const strip = rateStripWithEngine(own, engine.metals, engine.exchangeRates);
  for (const line of lines) line.bom = (line.bom ?? []).map((b) => ({ ...b, price: prices.priceOf(b.materialCode, strip) }));
  return { rates: strip, priceEntry: await quotationPriceEntry(version.id, costingDate, actor) };
}

export async function getCostingPreview(inquiryId: string, actor: RequestActor): Promise<CostPreview> {
  const version = await loadVersionWithCosting(inquiryId, actor);

  const checks = await dryRunCostingDone({ id: version.id, inquiryNumber: version.inquiryNumber }, actor);
  const lines = checks.lines.map((l) => previewLine(l, checks.inquiryMetadata ?? version.commercialMetadata));
  // R13-7A: the packing alarm of a line ("the chosen packing has no price") is a warning on its preview row; it does not stop Costing done.
  const prisma = getPrisma();
  if (prisma) {
    const lineIds = lines.map((l) => l.lineId).filter((id): id is string => Boolean(id));
    const packingNotes = await packingPreviewWarnings(prisma, lineIds);
    // R13-7B: the lagging alarms of a line (a missing lagged weight or size, and "Lagging is not priced") are warnings on its row too.
    const laggingNotes = await laggingPreviewWarnings(prisma, lineIds);
    for (const line of lines) {
      const notes = line.lineId ? [...(packingNotes.get(line.lineId) ?? []), ...(laggingNotes.get(line.lineId) ?? [])] : [];
      if (notes.length) line.warnings = Array.from(new Set([...line.warnings, ...notes]));
    }
  }
  const costed = checks.lines.filter((l) => l.computed && !l.reason).map((l) => l.computed!);
  const { total, complete } = costPreviewTotal(lines, checks.quotationRefusal);
  const metals = previewMetals(costed);
  const exchangeRates = previewExchangeRates(costed);
  const metadata = (checks.inquiryMetadata ?? version.commercialMetadata ?? {}) as Record<string, unknown>;
  const bomVersionOf = new Map(checks.lines.map((l) => [l.lineId, l.computed?.request.bomVersion]));
  const { rates, priceEntry } = await withRatesAndPrices(version, metadata, lines, { metals, exchangeRates, bomVersionOf }, actor);
  const freight = await loadCostPreviewFreight(version.id, checks.lines.some((l) => l.computed?.preview.freightIncluded === true));
  return {
    inquiryId: version.id,
    inquiryNumber: displayInquiryNumber(version),
    versionNo: version.versionNo,
    computedAt: new Date().toISOString(),
    currency: costed[0]?.request.currency ?? null,
    lines,
    total,
    freight,
    complete,
    costingDoneWouldPass: costingDoneWouldPass(checks.quotationRefusal, checks.lines.map((l) => l.reason)),
    quotationBlocker: checks.quotationRefusal,
    metals,
    exchangeRates,
    rates,
    priceEntry,
    scrapRules: scrapRuleNames(
      checks.lines.map((l) => l.computed?.preview.costSheet?.input).filter((i): i is NonNullable<typeof i> => Boolean(i))
    ),
  };
}
