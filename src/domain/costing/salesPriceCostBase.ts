/**
 * The cost a Sales price is built on (owner decision, OneFlow CostSheet.html calc()): materials + drums with the
 * overheads, (materials + drums) x (1 + MOH + finance + G&A), in the quotation currency for the whole line.
 *
 * A costing run of the CostSheet engine stores exactly that as manufacturingCost (the engine's totalCost, without
 * freight); its materialCost is materials + drums only. A run of any other engine keeps its materialCost as the base,
 * because its manufacturingCost means something else.
 *
 * Freight (OneFlow: grand price = total price + ship): when the CostSheet costing included the container-study
 * freight, that freight is added to the price after the margin and the discount, at cost (it carries no profit); its
 * insurance part follows the final price (freightForPrice), as OneFlow insures the price. The financial offer then adds nothing for that shipment group (costSheetFreightPolicy), so the freight is in the
 * offer exactly once. Pure domain.
 */

import { Prisma } from '@prisma/client';
import { costingIncludesFreight } from './costSheetFreightPolicy';
import { normalizeCostingCurrency } from '../currencyConversion';
import type { CommercialPriceCalculationResult } from '../commercialPricingEngine';

export const COSTSHEET_ENGINE_NAME = 'COSTSHEET';

export interface SalesPriceCostBase {
  /** The cost passed to the pricing rule. */
  cost: number;
  /** COSTSHEET_COST: materials + drums + overheads; MATERIAL_COST: the run's material cost (other engines). */
  basis: 'COSTSHEET_COST' | 'MATERIAL_COST';
  /**
   * Freight the CostSheet costing included (container study), in the quotation currency, added on top of the price
   * after the margin and the discount (withFreightOnTop). 0 when the costing did not include freight, and always 0 for
   * MATERIAL_COST (a line total copied from the inquiry already carries its freight in the cost).
   */
  freight: number;
  /**
   * The freight split as the costing recorded it, so the insurance follows the final price (OneFlow insures the
   * price: ship = containers x rate + price x insurance). null when the costing records no split (the frozen freight is
   * then used as is) and for MATERIAL_COST.
   */
  freightParts: CostingFreightParts | null;
}

/** The freight of a CostSheet costing: container freight and the insurance rate on the price (0 when not charged). */
export interface CostingFreightParts {
  /** Containers x rate, in the quotation currency. */
  container: number;
  /** Insurance as a fraction of the price; 0 when the incoterm charges none. */
  insuranceRate: number;
}

const codedError = (message: string, code: string) => Object.assign(new Error(message), { code });

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * The freight a CostSheet costing included (outputSnapshot.costSheet.result.shipping, already in the costing
 * currency), 0 when it did not include freight. The costing currency must be the quotation currency: no currency
 * conversion is made (PRICING_CURRENCY_MISMATCH). A costing that says freight is included but records no freight
 * amount is refused (PRICE_NOT_READY), so freight is never dropped without a word.
 */
export function costSheetFreight(
  outputSnapshot: unknown,
  costingCurrency: string | null | undefined,
  quotationCurrency: string | null | undefined
): number {
  if (!costingIncludesFreight(outputSnapshot)) return 0;
  const snapshot = record(outputSnapshot);
  const result = record(record(snapshot.costSheet).result);
  const shipping = result.shipping === null || result.shipping === undefined || result.shipping === '' ? NaN : Number(result.shipping);
  if (!Number.isFinite(shipping) || shipping < 0) {
    throw codedError('The costing of this line includes freight but records no freight amount. Cost the line again before pricing it.', 'PRICE_NOT_READY');
  }
  const wanted = normalizeCostingCurrency(quotationCurrency);
  if (wanted) {
    const costed = [costingCurrency, snapshot.resultCurrency, result.quoteCurrency]
      .filter((c): c is string => typeof c === 'string' && c.trim() !== '')
      .map((c) => normalizeCostingCurrency(c));
    const other = costed.find((c) => c !== wanted);
    if (other) {
      throw codedError(
        `The freight in this line's costing is in ${other}, but the quotation is in ${wanted}. No currency conversion is made: cost the line again in ${wanted}.`,
        'PRICING_CURRENCY_MISMATCH'
      );
    }
  }
  return round2(shipping);
}

/**
 * The split of the freight a CostSheet costing included (costSheetFreight must already have accepted it): the
 * container part is the recorded freight less the insurance the costing charged on its own price
 * (result.totalPrice x input.shipping.ins). null when the costing does not record the insurance rate or its price, so
 * no split can be made.
 */
export function costSheetFreightParts(outputSnapshot: unknown, freight: number): CostingFreightParts | null {
  if (!(freight > 0)) return null;
  const costSheet = record(record(outputSnapshot).costSheet);
  const result = record(costSheet.result);
  const shippingInput = record(record(costSheet.input).shipping);
  if (result.insuranceCharged === false) return { container: freight, insuranceRate: 0 };
  if (result.insuranceCharged !== true) return null;
  const rate = shippingInput.ins === null || shippingInput.ins === undefined || shippingInput.ins === '' ? NaN : Number(shippingInput.ins);
  const price = result.totalPrice === null || result.totalPrice === undefined || result.totalPrice === '' ? NaN : Number(result.totalPrice);
  if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(price) || price < 0) return null;
  const container = round2(freight - price * rate);
  if (container < 0) return null;
  return { container, insuranceRate: rate };
}

/**
 * The freight added on top of a price: the container freight plus the insurance on the final price before freight
 * (OneFlow insures the price, so a margin or a discount moves the insurance with it). Without a split the frozen
 * freight is used as is.
 */
export function freightForPrice(
  base: Pick<SalesPriceCostBase, 'freight' | 'freightParts'> | null | undefined,
  finalPriceBeforeFreight: number | string | null | undefined
): number {
  if (!base || !(base.freight > 0)) return 0;
  const parts = base.freightParts;
  const price = finalPriceBeforeFreight === null || finalPriceBeforeFreight === undefined || finalPriceBeforeFreight === '' ? NaN : Number(finalPriceBeforeFreight);
  if (!parts || !Number.isFinite(price)) return base.freight;
  if (!parts.insuranceRate) return round2(parts.container);
  return Number(
    new Prisma.Decimal(parts.container)
      .add(new Prisma.Decimal(price).mul(new Prisma.Decimal(parts.insuranceRate)))
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  );
}

/**
 * The freight inside a final price that withFreightOnTop already raised (read back for the screens, which keep only
 * the price with freight): the inverse of freightForPrice. With an insurance rate the freight depends on the price
 * before freight, so the 2 dp freight f is the one for which freightForPrice(base, final - f) === f.
 */
export function freightInFinalPrice(
  base: Pick<SalesPriceCostBase, 'freight' | 'freightParts'> | null | undefined,
  finalPriceWithFreight: number | string | null | undefined
): number {
  if (!base || !(base.freight > 0)) return 0;
  const parts = base.freightParts;
  const final = finalPriceWithFreight === null || finalPriceWithFreight === undefined || finalPriceWithFreight === '' ? NaN : Number(finalPriceWithFreight);
  if (!parts || !Number.isFinite(final)) return base.freight;
  if (!parts.insuranceRate) return round2(parts.container);
  const finalExact = new Prisma.Decimal(finalPriceWithFreight as number | string);
  // final = price + container + price x rate, so price = (final - container) / (1 + rate).
  const estimate = round2(final - (final - parts.container) / (1 + parts.insuranceRate));
  for (const step of [0, -1, 1, -2, 2]) {
    const candidate = round2(estimate + step / 100);
    if (freightForPrice(base, finalExact.sub(new Prisma.Decimal(candidate)).toFixed()) === candidate) return candidate;
  }
  return estimate;
}

/** The km a price per km is over: the same rule as calculateCommercialSellingPrice. */
function pricedKm(lengthMeters: number, quantity: number): number {
  const lengthKm = lengthMeters / 1000;
  if (!(lengthKm > 0)) return 1;
  return lengthMeters >= 1000 && quantity > 1 ? lengthKm : lengthKm * Math.max(1, quantity);
}

/**
 * The price with the freight on top (OneFlow gp = tp + ship): freight is added after the margin and the discount to
 * the base and the final selling price (and their exact values), and the price per km is worked out again. The margin,
 * the discount amount and the approval check stay on the price without freight. freight 0 returns the result as is.
 */
export function withFreightOnTop<T extends Pick<
  CommercialPriceCalculationResult,
  'baseSellingPrice' | 'baseSellingPriceExact' | 'finalSellingPrice' | 'finalSellingPriceExact' | 'unitSellingPrice' | 'lengthMeters' | 'quantity'
>>(calcResult: T, freight: number): T {
  if (!freight) return calcResult;
  if (calcResult.finalSellingPrice == null || calcResult.baseSellingPrice == null) return calcResult;
  const add = (exact: string | null | undefined, value: number) =>
    new Prisma.Decimal(exact && exact !== '' ? exact : value).add(new Prisma.Decimal(freight));
  const base = add(calcResult.baseSellingPriceExact, calcResult.baseSellingPrice);
  const final = add(calcResult.finalSellingPriceExact, calcResult.finalSellingPrice);
  const lengthMeters = Number(calcResult.lengthMeters);
  const unit =
    lengthMeters / 1000 > 0
      ? final.div(new Prisma.Decimal(pricedKm(lengthMeters, Number(calcResult.quantity)))).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : final;
  return {
    ...calcResult,
    baseSellingPrice: Number(base),
    baseSellingPriceExact: base.toFixed(),
    finalSellingPrice: Number(final),
    finalSellingPriceExact: final.toFixed(),
    unitSellingPrice: Number(unit),
  };
}

const positive = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function salesPriceCostBase(
  run: {
    materialCost?: unknown;
    manufacturingCost?: unknown;
    /** The engine of the run's costing calculation (outputSnapshot.costingEngine); null when unknown. */
    costingEngine?: string | null;
    /** The run's costing calculation outputSnapshot: says whether the costing included freight, and how much. */
    costingOutputSnapshot?: unknown;
    /** The run's currency (the costing currency). */
    currency?: string | null;
  },
  /** The quotation currency; the freight must be costed in it. */
  quotationCurrency?: string | null
): SalesPriceCostBase {
  const withOverheads = run.costingEngine === COSTSHEET_ENGINE_NAME ? positive(run.manufacturingCost) : null;
  if (withOverheads !== null) {
    const freight = costSheetFreight(run.costingOutputSnapshot, run.currency, quotationCurrency);
    return { cost: withOverheads, basis: 'COSTSHEET_COST', freight, freightParts: costSheetFreightParts(run.costingOutputSnapshot, freight) };
  }
  const material = Number(run.materialCost);
  return { cost: Number.isFinite(material) ? material : 0, basis: 'MATERIAL_COST', freight: 0, freightParts: null };
}

/** The costing engine recorded in a costing calculation's outputSnapshot (null when none). */
export function costingEngineOf(outputSnapshot: unknown): string | null {
  if (!outputSnapshot || typeof outputSnapshot !== 'object' || Array.isArray(outputSnapshot)) return null;
  const engine = (outputSnapshot as { costingEngine?: unknown }).costingEngine;
  return typeof engine === 'string' ? engine : null;
}

/** How a price's cost base is labelled on screen: the manufacturing cost (CostSheet run) or the material cost. */
export function costBaseLabel(basis: SalesPriceCostBase['basis']): string {
  return basis === 'COSTSHEET_COST' ? 'Cost base (manufacturing cost)' : 'Cost base (material cost)';
}

/** The note shown with a commercial pricing preview: what the price is built on. Nothing is costed again here. */
export function pricingBoundaryNote(basis: SalesPriceCostBase['basis']): string {
  return basis === 'COSTSHEET_COST'
    ? 'Commercial pricing is built on the frozen manufacturing cost of the costing run (materials and drums with the overheads); Direct RM is never recalculated here.'
    : 'Commercial pricing is built on the frozen material cost of the costing run; Direct RM is never recalculated here.';
}

/** The costing run a quotation line carries (by its costingRunId), as far as the cost base needs it. */
export interface LineCostingRun {
  materialCost?: unknown;
  manufacturingCost?: unknown;
  currency?: string | null;
  inquiryLineId?: string | null;
  materialNumber?: string | null;
}

/** The costing calculation a quotation line carries (by its costingCalculationId). */
export interface LineCostingCalculation {
  inquiryLineId?: string | null;
  materialNumber?: string | null;
  outputSnapshot?: unknown;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a) && Boolean(b) && String(a).trim().toUpperCase() === String(b).trim().toUpperCase();

/**
 * True when the run and the calculation a quotation line carries are one costing of the same inquiry line: the line
 * costing saves both together (persistInquiryLineCostingTx: same inquiry line, same cable) and writes both ids on the
 * line, which a quotation copies. A pair of another line or another cable is not.
 */
export function isRunOfCalculation(run: LineCostingRun | null | undefined, calculation: LineCostingCalculation | null | undefined): boolean {
  if (!run || !calculation) return false;
  if (!sameText(run.inquiryLineId, calculation.inquiryLineId)) return false;
  return !run.materialNumber || !calculation.materialNumber || sameText(run.materialNumber, calculation.materialNumber);
}

/**
 * The cost a quotation line is priced on, so every price path (V2 Price, the legacy quotation price) agrees: the
 * manufacturing cost of the CostSheet run the line carries, else the line's own material cost.
 *
 * The run is the line's own when it belongs to the costing calculation the line carries (isRunOfCalculation) and
 * that calculation was made by the CostSheet engine. The line's material cost is not compared with the run: a
 * quotation made by createQuotationFromInquiry copies the inquiry line's materialCost, which is the line total
 * (grandCost = manufacturing cost + freight), not the run's materials + drums. So the freight the costing included is
 * returned apart (freight) and added on top of the price (withFreightOnTop), as OneFlow does; when the line keeps its
 * own material cost as the base, that copied total already carries the freight, so freight is 0.
 */
export function quotationLineCostBase(
  lineMaterialCost: number,
  run: LineCostingRun | null | undefined,
  calculation: LineCostingCalculation | null | undefined,
  quotationCurrency?: string | null
): SalesPriceCostBase {
  const own: SalesPriceCostBase = { cost: lineMaterialCost, basis: 'MATERIAL_COST', freight: 0, freightParts: null };
  if (!run || !isRunOfCalculation(run, calculation)) return own;
  const base = salesPriceCostBase(
    {
      materialCost: lineMaterialCost,
      manufacturingCost: run.manufacturingCost,
      costingEngine: costingEngineOf(calculation?.outputSnapshot),
      costingOutputSnapshot: calculation?.outputSnapshot,
      currency: run.currency,
    },
    quotationCurrency
  );
  return base.basis === 'COSTSHEET_COST' ? base : own;
}
