/**
 * Prisma loaders for the CostSheet estimate that are not the BOM / material block:
 * FX rates, LME, drum plan, shipping + incoterm insurance, margin. Repository layer: reads only.
 */
import { getPrisma } from '../db';
import { resolveFxRate, type FxConversionContext } from '../../domain/currencyConversion';
import { resolvePricingRule, type StoredPricingRule } from '../../domain/commercialPricingEngine';
import { buildDefaultDrumPlan, type DefaultDrumCandidate } from '../../domain/costing/defaultDrumPlan';
import { drumCutLength, type CostSheetPlanDrumRow } from '../../domain/costing/costSheetDrumStandardLength';
import { canonicalizePriceUom } from '../../domain/priceUom';
import { isBaseCurrency } from '../../domain/costing/costSheetMaterial';
import { salesPricingApprovalApplies } from '../../domain/salesPricingApproval';
import {
  COST_SHEET_BASE_CURRENCY,
  type CostSheetDrumRow,
  type CostSheetFxRate,
  type CostSheetMarginMode,
} from '../../domain/costing/costSheetTypes';
import type { CostingContainerStudyPinSuccess } from '../costingContainerStudyPinService';
import type { InquiryMetalPricing } from '../../domain/inquiryMetalPricing';
import { formatNoDrumPriceWarning } from '../../domain/costing/drumPriceWarning';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

const ACTIVE_WORKFLOW = ['ACTIVE', 'APPROVED'] as const;
export { ACTIVE_WORKFLOW };

/**
 * Base-currency-per-unit rates for every currency code, through the governed table / inquiry rule. A rate-table row
 * that stores the CBE buy side gives a real BUY rate; any other rate (no buy side stored, or a rate typed on the
 * quotation) uses its one rate for both sides, and its code is added to `buyMissing` when given.
 */
export function resolveFxTable(
  currencies: Iterable<string>,
  fxContext: FxConversionContext,
  buyMissing?: string[]
): Record<string, CostSheetFxRate> {
  const fx: Record<string, CostSheetFxRate> = {};
  for (const raw of new Set(Array.from(currencies, (c) => String(c || '').trim().toUpperCase()).filter(Boolean))) {
    if (isBaseCurrency(raw)) continue;
    const r = resolveFxRate(raw, COST_SHEET_BASE_CURRENCY, fxContext);
    if (!r.ok) continue;
    const buy = r.resolution.buyRate;
    if (buy == null && buyMissing) buyMissing.push(raw);
    fx[raw] = { sell: r.resolution.rate, buy: buy ?? r.resolution.rate };
  }
  return fx;
}

/** LME cash USD per tonne from the inquiry / published metal pricing. 0 = missing. */
export function lmeUsdPerTonne(
  pricing: InquiryMetalPricing,
  fx: Record<string, CostSheetFxRate>
): { AL: number; CU: number; errors: string[] } {
  const errors: string[] = [];
  const conv = (price: number | null, uom: string | null, ccy: string | null, label: string): number => {
    if (price == null || !(Number(price) > 0)) return 0;
    const perTonne = canonicalizePriceUom(uom) === 'KG' ? Number(price) * 1000 : Number(price);
    const c = String(ccy || 'USD').trim().toUpperCase();
    if (c === 'USD') return perTonne;
    const from = isBaseCurrency(c) ? 1 : fx[c]?.sell;
    const usd = fx.USD?.sell;
    if (!from || !usd) {
      errors.push(`Cannot convert the ${label} price from ${c} to USD: exchange rate is not configured.`);
      return 0;
    }
    return (perTonne * from) / usd;
  };
  return {
    AL: conv(pricing.aluminiumPrice, pricing.aluminiumPriceUom, pricing.aluminiumPriceCurrency, 'aluminium'),
    CU: conv(pricing.copperPrice, pricing.copperPriceUom, pricing.copperPriceCurrency, 'copper'),
    errors,
  };
}

export interface LoadedDrumPlan {
  rows: CostSheetDrumRow[];
  assumedDrumPlan: boolean;
  priceMissing: boolean;
  warnings: string[];
  source: 'V2_DRUM_PLAN' | 'DEFAULT_PLAN';
}

export async function loadDrumPlan(args: {
  drumPlanId?: string | null;
  /** The plan's drum rows when the plan is not in the database yet; read instead of drumPlanId. */
  rows?: CostSheetPlanDrumRow[];
  orderMeters: number;
  cable: { diameterMm: number | null; weightKgKm: number | null };
  preferredDrumCode?: string | null;
  cableTolerancePercent?: number | null;
}): Promise<LoadedDrumPlan> {
  const prisma = prismaOrThrow();
  const drums = await prisma.drumMaster.findMany({ where: { status: 'ACTIVE' } });
  const byCode = new Map(drums.map((d) => [d.drumCode.toUpperCase(), d]));
  const priceOf = (code: string) => {
    const d = byCode.get(code.toUpperCase());
    return d?.unitPrice != null ? { price: Number(d.unitPrice), currency: d.priceCurrency || undefined } : null;
  };

  // R13-7A: an explicit empty list (a line packed in spools or coils only) is "no drums to price", not "find a drum plan".
  if (args.rows !== undefined && args.rows.length === 0) {
    return { rows: [], assumedDrumPlan: false, priceMissing: false, warnings: [], source: 'V2_DRUM_PLAN' };
  }
  if (args.rows?.length || args.drumPlanId) {
    const lines: Array<{ drumCode: string; numberOfDrums: number; cuttingLengthM: unknown; standardProductionLengthM?: unknown }> =
      args.rows?.length
        ? args.rows
        : // standardProductionLengthM: column of migration 20261219130000, read untyped until the client is generated again.
          ((await prisma.v2DrumPlanLine.findMany({ where: { drumPlanId: args.drumPlanId! }, orderBy: { lineNo: 'asc' } })) as Array<
            { drumCode: string; numberOfDrums: number; cuttingLengthM: unknown } & Record<string, unknown>
          >);
    if (lines.length > 0) {
      const unpriced = new Set<string>();
      const rows = lines.map((l): CostSheetDrumRow => {
        const p = priceOf(l.drumCode);
        if (!p) unpriced.add(l.drumCode);
        const len = Number(l.cuttingLengthM);
        const standard = l.standardProductionLengthM == null ? null : Number(l.standardProductionLengthM);
        // OneFlow `cut`: the drum's standard production length when Costing entered one, else the drum length (no scrap).
        const cut = drumCutLength(len, standard);
        return { size: l.drumCode, count: l.numberOfDrums, len, cut, price: p?.price ?? 0, priceCurrency: p?.currency };
      });
      const warnings = unpriced.size ? [formatNoDrumPriceWarning(unpriced)] : [];
      return { rows, assumedDrumPlan: false, priceMissing: unpriced.size > 0, warnings, source: 'V2_DRUM_PLAN' };
    }
  }

  const candidates: DefaultDrumCandidate[] = drums.map((d) => ({
    id: d.id,
    drumCode: d.drumCode,
    drumType: d.drumType,
    description: d.description,
    flange: Number(d.flange),
    barrel: Number(d.barrel),
    innerWidth: Number(d.innerWidth),
    outerWidth: Number(d.outerWidth),
    capacity: d.capacity != null ? Number(d.capacity) : null,
    clearanceMm: d.clearanceMm != null ? Number(d.clearanceMm) : null,
    maxWeight: d.maxWeight != null ? Number(d.maxWeight) : null,
    emptyDrumNetWeightKg: d.emptyDrumNetWeightKg != null ? Number(d.emptyDrumNetWeightKg) : null,
    status: d.status,
    unitPrice: d.unitPrice != null ? Number(d.unitPrice) : null,
    priceCurrency: d.priceCurrency,
  }));
  const plan = buildDefaultDrumPlan({
    orderMeters: args.orderMeters,
    cable: args.cable,
    drums: candidates,
    cableTolerancePercent: args.cableTolerancePercent,
    preferredDrumCode: args.preferredDrumCode,
  });
  return { rows: plan.rows, assumedDrumPlan: true, priceMissing: plan.priceMissing, warnings: plan.warnings, source: 'DEFAULT_PLAN' };
}

export interface LoadedShipping {
  c20: number;
  c40: number;
  r20: number | null;
  r40: number | null;
  incoterm: string | null;
  /** True when the container-study freight is carried by this line (single-line coverage). */
  freightIncluded: boolean;
  warnings: string[];
}

/** Freight from the pinned container study (ShipmentCostSnapshot lines, ShippingCostRate rates), in USD per container. */
export async function loadShipping(args: {
  csPin: CostingContainerStudyPinSuccess | null;
  inquiryId?: string;
  fx: Record<string, CostSheetFxRate>;
}): Promise<LoadedShipping> {
  const none: LoadedShipping = { c20: 0, c40: 0, r20: null, r40: null, incoterm: null, freightIncluded: false, warnings: [] };
  const snapshotId = args.csPin?.shipping?.shipmentCostSnapshot?.id;
  if (!snapshotId) return none;
  const prisma = prismaOrThrow();
  const snap = await prisma.shipmentCostSnapshot.findUnique({
    where: { id: snapshotId },
    include: { lines: true, shipmentGroup: { include: { memberLines: true } } },
  });
  if (!snap) return none;
  const result: LoadedShipping = { ...none, incoterm: snap.incotermCode };

  const lineCount = args.inquiryId ? await prisma.commercialInquiryLine.count({ where: { inquiryId: args.inquiryId } }) : 1;
  const group = snap.shipmentGroup;
  const covered =
    group.deliveryAllocationMode === 'ENTIRE_INQUIRY'
      ? lineCount
      : group.memberLines.length || (group.inquiryLineId ? 1 : lineCount);
  if (covered > 1) {
    result.warnings.push(
      'The shipment group covers several inquiry lines; its freight stays in the financial offer and is not allocated to this line.'
    );
    return result;
  }

  const bucket = { c20: { qty: 0, usd: 0 }, c40: { qty: 0, usd: 0 } };
  for (const l of snap.lines) {
    const type = l.containerTypeCode.toUpperCase();
    const key = type.includes('20') ? 'c20' : type.includes('40') ? 'c40' : null;
    const ccy = l.currencyCode.toUpperCase();
    const toUsd = usdPerUnit(ccy, args.fx);
    if (!key || !Number.isFinite(toUsd)) {
      result.warnings.push(`Freight line ${l.containerTypeCode} (${ccy}) cannot be mapped to a 20/40 ft rate in USD; its freight stays in the financial offer.`);
      return { ...none, incoterm: snap.incotermCode, warnings: result.warnings };
    }
    bucket[key].qty += l.containerQuantity;
    bucket[key].usd += l.containerQuantity * Number(l.rateAmount) * toUsd;
  }
  result.c20 = bucket.c20.qty;
  result.c40 = bucket.c40.qty;
  result.r20 = bucket.c20.qty > 0 ? bucket.c20.usd / bucket.c20.qty : null;
  result.r40 = bucket.c40.qty > 0 ? bucket.c40.usd / bucket.c40.qty : null;
  result.freightIncluded = result.c20 + result.c40 > 0;
  return result;
}

/** USD per one unit of `ccy` (NaN when a rate is missing). */
function usdPerUnit(ccy: string, fx: Record<string, CostSheetFxRate>): number {
  if (ccy === 'USD') return 1;
  const usd = fx.USD?.sell;
  const from = isBaseCurrency(ccy) ? 1 : fx[ccy]?.sell;
  return usd && from ? from / usd : NaN;
}

export async function loadInsuranceMap(): Promise<Record<string, boolean>> {
  const rows = await prismaOrThrow().incoterm.findMany({ select: { code: true, insuranceCharged: true } });
  const map: Record<string, boolean> = {};
  for (const r of rows) if (r.insuranceCharged != null) map[r.code.trim().toUpperCase()] = r.insuranceCharged;
  return map;
}

export interface LoadedMargin {
  margin: number;
  marginMode: CostSheetMarginMode;
  source: 'PRICING_RULE' | 'ESTIMATE_SETTING' | 'NONE';
  warnings: string[];
}

export async function loadMargin(args: {
  inquiryId?: string;
  materialNumber: string;
  cableFamily: string | null;
  quoteCurrency: string;
  costingDate: Date;
  setting: { marginMode: string; defaultMarginPct: number | null };
}): Promise<LoadedMargin> {
  const prisma = prismaOrThrow();
  try {
    const inquiry = args.inquiryId
      ? await prisma.commercialInquiry.findUnique({
          where: { id: args.inquiryId },
          select: { id: true, customerId: true, customerMasterId: true, commercialMetadata: true },
        })
      : null;
    const rows = await prisma.commercialPricingRule.findMany({ where: { isCurrent: true, workflowStatus: 'APPROVED' } });
    const rules: StoredPricingRule[] = rows.map((r) => ({
      id: r.id,
      ruleCode: r.ruleCode,
      ruleName: r.ruleName,
      scope: r.scope,
      ruleType: r.ruleType,
      customerId: r.customerId,
      customerGroupId: r.customerGroupId,
      customerTierCode: r.customerTierCode,
      cableMaterialNumber: r.cableMaterialNumber,
      cableFamily: r.cableFamily,
      percentageValue: Number(r.percentageValue),
      currency: r.currency,
      priority: r.priority,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      workflowStatus: r.workflowStatus,
      isCurrent: r.isCurrent,
      revision: r.revision,
      minMarginThreshold: r.minMarginThreshold != null ? Number(r.minMarginThreshold) : null,
      maxDiscountAllowed: r.maxDiscountAllowed != null ? Number(r.maxDiscountAllowed) : null,
    }));
    const resolved = resolvePricingRule(
      {
        materialNumber: args.materialNumber,
        customerId: inquiry?.customerMasterId || inquiry?.customerId || undefined,
        cableFamily: args.cableFamily || undefined,
        currency: args.quoteCurrency,
        pricingDate: args.costingDate,
        exactCurrency: Boolean(inquiry && !salesPricingApprovalApplies(inquiry)),
      },
      rules
    );
    if (resolved.code === 'PRICING_RULE_FOUND' && resolved.rule) {
      const pct = Number(resolved.rule.percentageValue) / 100;
      return {
        margin: pct,
        marginMode: resolved.rule.ruleType === 'MARKUP' ? 'MARKUP_ON_COST' : 'MARGIN_ON_PRICE',
        source: 'PRICING_RULE',
        warnings: [],
      };
    }
  } catch {
    // Fall through to the estimate setting default.
  }
  const mode: CostSheetMarginMode = args.setting.marginMode === 'MARKUP_ON_COST' ? 'MARKUP_ON_COST' : 'MARGIN_ON_PRICE';
  if (args.setting.defaultMarginPct != null) {
    return { margin: args.setting.defaultMarginPct, marginMode: mode, source: 'ESTIMATE_SETTING', warnings: [] };
  }
  return {
    margin: 0,
    marginMode: mode,
    source: 'NONE',
    warnings: ['No margin is configured; the indicative selling price equals cost.'],
  };
}
