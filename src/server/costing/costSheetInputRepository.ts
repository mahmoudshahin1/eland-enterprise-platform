/**
 * Loads everything the CostSheet estimate engine needs for one inquiry line and assembles its input.
 * Repository layer: reads only. The calculation itself lives in src/domain/costing.
 */
import { getPrisma } from '../db';
import { priceForQuotation, type QuotationPriceRecord } from '../../domain/costing/quotationPrice';
import { quotationPriceKeyOf } from './quotationPriceKeyRepository';
import { canonicalizePriceUom } from '../../domain/priceUom';
import { isExcludedFromDirectRawMaterialCost } from '../../domain/rawMaterialClassification';
import type { FxConversionContext } from '../../domain/currencyConversion';
import type { InquiryMetalPricing } from '../../domain/inquiryMetalPricing';
import type { StructuredCostingRequest } from '../../services/costingRequestService';
import { csAutoRule, scrapRuleOverlapAlarms } from '../../domain/costing/costSheetScrap';
import { bomLineKgPerKm, bomUnitNotKgError, isBomSquareMetreUnit, readBomScrapChoices, resolveBomLineScrap } from '../../domain/costing/costSheetBomScrap';
import { drumScrapZeroWarnings, type CostSheetPlanDrumRow } from '../../domain/costing/costSheetDrumStandardLength';
import type {
  CostSheetBomLine,
  CostSheetEstimateInput,
  CostSheetGateError,
  CostSheetMaterial,
  CostSheetMetalBase,
  CostSheetScrapRules,
} from '../../domain/costing/costSheetTypes';
import type { CostingContainerStudyPinSuccess } from '../costingContainerStudyPinService';
import {
  ACTIVE_WORKFLOW,
  lmeUsdPerTonne,
  loadDrumPlan,
  loadInsuranceMap,
  loadMargin,
  loadShipping,
  resolveFxTable,
} from './costSheetReferenceLoaders';
import { pinnedBomVersionAlarm, resolveEffectiveBomVersion } from '../bomVersionRepository';
import { loadPinnedCableVersion } from '../cableVersions/cableVersionService';
import { approximateTapeText, tapeWeightOf } from '../../domain/costing/tapeWeight';
import { loadTapeApproximation } from './squareMetreMaterials';
import { cableFamilyForCosting } from '../cableVersions/cableFamilyForCosting';

export interface CostSheetLoadArgs {
  request: StructuredCostingRequest;
  costingDate: Date;
  inquiryId?: string;
  inquiryLineId?: string;
  drumPlanId?: string | null;
  /** The drum rows of a drum plan not yet in the database (Costing done); used instead of reading drumPlanId. */
  drumPlanRows?: CostSheetPlanDrumRow[];
  csPin: CostingContainerStudyPinSuccess | null;
  inquiryMetalPricing: InquiryMetalPricing;
  fxContext: FxConversionContext;
}

export interface CostSheetLoadResult {
  /** Null when no usable BOM was found (the engine cannot run). */
  input: CostSheetEstimateInput | null;
  loadErrors: CostSheetGateError[];
  warnings: string[];
  assumedDrumPlan: boolean;
  drumPriceMissing: boolean;
  drumSource: 'V2_DRUM_PLAN' | 'DEFAULT_PLAN';
  freightIncluded: boolean;
  bomSource: 'GOVERNED' | 'SOURCE' | 'NONE';
  marginSource: string;
  incoterm: string | null;
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

const effectiveOn = (r: { effectiveFrom: Date | null; effectiveTo: Date | null }, d: Date) =>
  (!r.effectiveFrom || r.effectiveFrom <= d) && (!r.effectiveTo || r.effectiveTo >= d);

export function metalOf(rm: { metalType: string; pricingCategory: string; code?: string | null; description?: string | null }): 'AL' | 'CU' | '' {
  const t = (rm.metalType || '').toUpperCase();
  if (t === 'ALUMINIUM' || rm.pricingCategory === 'MARKET_METAL_ALUMINIUM') return 'AL';
  if (t === 'COPPER' || rm.pricingCategory === 'MARKET_METAL_COPPER') return 'CU';
  const code = String(rm.code || '').trim().toUpperCase();
  const desc = String(rm.description || '').toLowerCase();
  if (/^CR\d/.test(code) || /\bcopper\s*(rod|wire|conductor)\b/.test(desc)) return 'CU';
  if (/^AR\d/.test(code) || /\balumini?um\s*(rod|wire|conductor)\b/.test(desc)) return 'AL';
  return '';
}

function readMetalBase(meta: Record<string, unknown>): CostSheetMetalBase {
  const mb = meta.metalBase as Record<string, unknown> | undefined;
  if (!mb || mb.mode !== 'fixed') return { mode: 'current' };
  const pick = (k: 'AL' | 'CU') => {
    const x = mb[k] as { v?: unknown; ccy?: unknown } | undefined;
    return x && Number(x.v) > 0 ? { v: Number(x.v), ccy: String(x.ccy || 'USD') } : undefined;
  };
  return { mode: 'fixed', AL: pick('AL'), CU: pick('CU') };
}

export async function loadCostSheetInput(args: CostSheetLoadArgs): Promise<CostSheetLoadResult> {
  const prisma = prismaOrThrow();
  const { request, costingDate } = args;
  const matNo = request.materialNumber.trim();
  const meta = (request.commercialMetadata || {}) as Record<string, unknown>;
  const warnings: string[] = [];
  const loadErrors: CostSheetGateError[] = [];
  const empty = (bomSource: CostSheetLoadResult['bomSource']): CostSheetLoadResult => ({
    input: null, loadErrors, warnings, assumedDrumPlan: false, drumPriceMissing: false, drumSource: 'DEFAULT_PLAN',
    freightIncluded: false, bomSource, marginSource: 'NONE', incoterm: null,
  });
  // R13-10A: a line pinned to a cable version is costed with that version's BOM version and its design and weight as they were.
  const pinnedCable = await loadPinnedCableVersion(matNo, request.cableVersionId);
  const effectiveBomVersion = await resolveEffectiveBomVersion(matNo, costingDate, pinnedCable?.bomVersionNo ?? request.bomVersion);
  const pinnedAlarm = pinnedCable ? await pinnedBomVersionAlarm(matNo, pinnedCable.bomVersionNo) : null;
  if (pinnedAlarm) warnings.push(pinnedAlarm);

  const [cable, mapping, governed, source, settingRow] = await Promise.all([
    prisma.cableMaster.findUnique({ where: { materialNumber: matNo } }),
    prisma.cableEngineeringMapping.findFirst({ where: { materialNumber: matNo, isCurrent: true } }),
    prisma.governedBomLine.findMany({ where: { cableMaterialNumber: matNo, status: 'APPROVED', ...(effectiveBomVersion != null ? { bomVersion: effectiveBomVersion } : {}) } }),
    prisma.cableBomLine.findMany({ where: { cableMaterialNumber: matNo, ...(effectiveBomVersion != null ? { bomVersion: effectiveBomVersion } : {}) } }),
    prisma.costingEstimateSetting.findFirst({
      where: { status: 'ACTIVE', isCurrent: true, workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
      orderBy: { versionNo: 'desc' },
    }),
  ]);
  const bomSource = governed.length > 0 ? 'GOVERNED' : source.length > 0 ? 'SOURCE' : 'NONE';
  const rawBom = governed.length > 0 ? governed : source;
  if (rawBom.length === 0) return empty('NONE');
  if (!settingRow) {
    loadErrors.push({ code: 'SETTINGS_MISSING', message: 'No ACTIVE Costing Estimate Setting (overheads, insurance, FX basis).' });
    return empty(bomSource);
  }

  const codes = Array.from(new Set(rawBom.map((b) => b.rawMaterialCode)));
  const [rawMaterials, params, priceRows, ruleRows, tierRows] = await Promise.all([
    prisma.rawMaterial.findMany({ where: { code: { in: codes } } }),
    prisma.rawMaterialCostParameter.findMany({
      where: { rawMaterialCode: { in: codes }, status: 'ACTIVE', isCurrent: true, workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
    }),
    prisma.rawMaterialPrice.findMany({ where: { rawMaterialCode: { in: codes }, status: 'ACTIVE', isCurrent: true } }),
    prisma.costingScrapRule.findMany({
      where: { ruleName: { not: null }, status: 'ACTIVE', isCurrent: true, workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
      include: { parts: { orderBy: { sortOrder: 'asc' } } },
    }),
    prisma.costingVolumeTier.findMany({
      where: { status: 'ACTIVE', isCurrent: true, workflowStatus: { in: [...ACTIVE_WORKFLOW] } },
    }),
  ]);
  const rmByCode = new Map(rawMaterials.map((r) => [r.code.toUpperCase(), r]));
  const paramByCode = new Map(params.filter((p) => effectiveOn(p, costingDate)).map((p) => [p.rawMaterialCode.toUpperCase(), p]));
  const quotationKey = await quotationPriceKeyOf(args.inquiryId);
  const prices: QuotationPriceRecord[] = priceRows.map((p) => ({
    id: p.id, rawMaterialCode: p.rawMaterialCode, price: p.price != null ? Number(p.price) : null, currency: p.currency,
    uom: p.uom, effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo, supplier: p.supplier, source: p.source,
    priceBasis: p.priceBasis, workflowStatus: p.workflowStatus, isCurrent: p.isCurrent, revision: p.revision,
    temporalStatus: p.temporalStatus, quotationKey: p.quotationKey,
  }));

  const rules: Record<string, CostSheetScrapRules[string]> = {};
  const effectiveRules = ruleRows.filter((x) => effectiveOn(x, costingDate));
  for (const r of effectiveRules) {
    rules[r.ruleName as string] = r.parts.map((p) => ({
      kind: p.kind.toLowerCase() as 'percent', value: Number(p.value), group: p.materialGroup,
    }));
  }
  const tiers = tierRows.filter((t) => effectiveOn(t, costingDate)).map((t) => ({ min: Number(t.minMeters), adj: Number(t.adjFraction) }));

  // BOM: kg per km (an m2 line by the weight of its m2), duplicates summed. A line in another unit is left out of the cost and blocks the costing
  // (OneFlow: such a line is "not in the cost" and the quotation cannot be marked ready).
  const kgByCode = new Map<string, number>();
  const notKg = new Map<string, CostSheetGateError>();
  const approximation = await loadTapeApproximation();
  const approximateTapes = new Map<string, string>();
  for (const b of rawBom) {
    const rm = rmByCode.get(b.rawMaterialCode.toUpperCase());
    const consumption = Number(b.consumption);
    // An end cap (or any excluded item) is left out by its code / unit even without a raw material record.
    if (isExcludedFromDirectRawMaterialCost(b.rawMaterialCode, rm?.description, b.uom)) continue;
    const tape = isBomSquareMetreUnit(b.uom) ? tapeWeightOf(rm && { kgPerM2: rm.kgPerM2 == null ? null : Number(rm.kgPerM2), description: rm.description }, approximation) : null;
    if (tape?.approximate) approximateTapes.set(b.rawMaterialCode, approximateTapeText(b.rawMaterialCode, tape.kgPerM2));
    const kg = bomLineKgPerKm({ uom: b.uom, consumption }, tape?.kgPerM2);
    if (kg === null) {
      const key = `${b.rawMaterialCode.toUpperCase()}|${String(b.uom || '').toLowerCase()}`;
      if (!notKg.has(key)) notKg.set(key, bomUnitNotKgError(b.rawMaterialCode, rm?.description ?? null, b.uom));
      continue;
    }
    if (!(kg > 0)) continue;
    kgByCode.set(b.rawMaterialCode, (kgByCode.get(b.rawMaterialCode) || 0) + kg);
  }
  loadErrors.push(...notKg.values());
  warnings.push(...approximateTapes.values());
  const materials: CostSheetMaterial[] = [];
  const bom: CostSheetBomLine[] = [];
  const scrapChoices = readBomScrapChoices(meta, args.inquiryLineId);
  const currencies = new Set<string>([request.currency, 'USD', 'EUR', 'GBP']);
  for (const [code, kg] of kgByCode) {
    const rm = rmByCode.get(code.toUpperCase());
    if (!rm) {
      bom.push({ materialCode: code, kg, rule: '', drum: false });
      continue; // engine reports MATERIAL_NOT_FOUND
    }
    const metal = metalOf(rm);
    const p = paramByCode.get(code.toUpperCase());
    let pricePerTonne: number | null = null;
    let currency = rm.currency || 'USD';
    let used: { priceId: string; priceApproved: boolean } | null = null;
    if (!metal) {
      // R13-14.5: an approved price, else one typed in this quotation and not approved yet (it counts, with an alarm).
      const v = priceForQuotation(code, costingDate, prices, quotationKey);
      if (v.code === 'PRICE_VALID' && v.price != null && v.priceRecord) {
        const uom = canonicalizePriceUom(v.priceRecord.uom);
        // MT and kg convert; any other unit is applied per unit at factor 1 (the engine divides by 1000).
        pricePerTonne = uom === 'MT' ? v.price : v.price * 1000;
        if (uom !== 'MT' && uom !== 'KG') {
          warnings.push(
            `Price for ${code} is per ${v.priceRecord.uom || 'unknown unit'}; applied at a conversion factor of 1, please review.`
          );
        }
        currency = v.currency || currency;
        used = { priceId: v.priceRecord.id, priceApproved: !v.waiting };
        if (v.waiting) {
          warnings.push(v.message);
          loadErrors.push({ code: 'PRICE_NOT_APPROVED', message: v.message, materialCode: code });
        }
      } else {
        // A missing price never stops the selling price: the material is costed at 0 and flagged (R13-0 item 6:
        // the flag also reaches the cost gates, as loadErrors does for every other non-fatal engine condition).
        pricePerTonne = 0;
        warnings.push(`Missing price: ${code}. Costed at 0; please add an approved price.`);
        loadErrors.push({ code: 'MISSING_PRICE', message: `Missing price: ${code}.`, materialCode: code });
      }
    }
    currencies.add(currency);
    materials.push({
      code, description: rm.description, price: pricePerTonne, currency, metal,
      addon: p ? Number(p.addon) : 0, clr: p ? Number(p.clearance) : 0,
      clrPct: p ? Number(p.clearancePct) : 0, factor: p ? Number(p.factor) : 1,
      ...(used ?? {}),
    });
    // Costing's scrap choice for this BOM line (kept by material code when the cable is loaded again), else the automatic rule.
    const scrap = resolveBomLineScrap(code, csAutoRule({ description: rm.description, metal }, code, rules), scrapChoices);
    bom.push({ materialCode: code, kg, rule: scrap.rule, drum: scrap.drum });
  }
  warnings.push(...scrapRuleOverlapAlarms(effectiveRules, bom.map((b) => b.rule)));

  const orderMeters = Number(request.lengthMeters) * Number(request.quantity);
  const line = args.inquiryLineId
    ? await prisma.commercialInquiryLine.findUnique({ where: { id: args.inquiryLineId }, select: { drumType: true, cableTolerancePercent: true } })
    : null;
  const diameter = Number(pinnedCable ? pinnedCable.snapshot.diameter : cable?.diameter);
  const weight = Number(pinnedCable ? pinnedCable.snapshot.weight : cable?.weight);
  const drumPlan = await loadDrumPlan({
    drumPlanId: args.drumPlanId,
    rows: args.drumPlanRows,
    orderMeters,
    cable: { diameterMm: diameter > 0 ? diameter : null, weightKgKm: weight > 0 ? weight : null },
    preferredDrumCode: line?.drumType || (typeof meta.drumType === 'string' ? meta.drumType : null),
    cableTolerancePercent: line?.cableTolerancePercent != null ? Number(line.cableTolerancePercent) : null,
  });
  warnings.push(...drumPlan.warnings);
  warnings.push(...drumScrapZeroWarnings(bom, drumPlan.rows));
  drumPlan.rows.forEach((d) => d.priceCurrency && currencies.add(d.priceCurrency));

  const basis = settingRow.fxBasis === 'BUY' ? 'BUY' : 'SELL';
  const buyMissing: string[] = [];
  const fx = resolveFxTable(currencies, args.fxContext, buyMissing);
  const lme = lmeUsdPerTonne(args.inquiryMetalPricing, fx);
  lme.errors.forEach((message) => loadErrors.push({ code: 'FX_NOT_CONFIGURED', message }));
  const shipping = await loadShipping({ csPin: args.csPin, inquiryId: args.inquiryId, fx });
  warnings.push(...shipping.warnings);
  const term = shipping.incoterm || String(meta.incoterms || meta.incoterm || '');
  // A line pinned to a cable version is costed with that version's family (its margin rule), not today's mapping or cable.
  const family = cableFamilyForCosting(pinnedCable, mapping, cable);
  const margin = await loadMargin({
    inquiryId: args.inquiryId, materialNumber: matNo, cableFamily: family, quoteCurrency: request.currency, costingDate,
    setting: { marginMode: settingRow.marginMode, defaultMarginPct: settingRow.defaultMarginPct != null ? Number(settingRow.defaultMarginPct) : null },
  });
  warnings.push(...margin.warnings);
  const usedCurrencies = new Set(
    [
      request.currency,
      ...materials.map((m) => (m.metal ? 'USD' : m.currency)),
      ...drumPlan.rows.map((d) => d.priceCurrency || ''),
      shipping.c20 + shipping.c40 > 0 ? 'USD' : '',
    ].map((c) => String(c).trim().toUpperCase())
  );
  const buyMissingUsed = buyMissing.filter((c) => usedCurrencies.has(c));
  if (settingRow.fxBasis === 'BUY' && buyMissingUsed.length > 0) {
    warnings.push(`FX basis is BUY but no buy rate is stored for ${buyMissingUsed.join(', ')}; the sell rate was used.`);
  }

  const input: CostSheetEstimateInput = {
    orderMeters,
    cutMeters: Number(request.lengthMeters),
    quoteCurrency: request.currency,
    basis,
    fx,
    lme: { AL: lme.AL, CU: lme.CU },
    metalBase: readMetalBase(meta),
    materials,
    rules,
    tiers,
    bom,
    drums: drumPlan.rows,
    mohPct: Number(settingRow.mohPct),
    finPct: Number(settingRow.finPct),
    gaPct: Number(settingRow.gaPct),
    margin: margin.margin,
    marginMode: margin.marginMode,
    shipping: { c20: shipping.c20, c40: shipping.c40, r20: shipping.r20, r40: shipping.r40, term, ins: Number(settingRow.insuranceRate) },
    insuranceMap: await loadInsuranceMap(),
  };
  return {
    input, loadErrors, warnings,
    assumedDrumPlan: drumPlan.assumedDrumPlan, drumPriceMissing: drumPlan.priceMissing, drumSource: drumPlan.source,
    freightIncluded: shipping.freightIncluded, bomSource, marginSource: margin.source, incoterm: term || null,
  };
}
