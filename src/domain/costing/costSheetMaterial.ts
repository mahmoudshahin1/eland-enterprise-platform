/**
 * CostSheet material costing: rate(), curTier(), tierAdj(), matKg().
 * Ported 1:1 from OneFlow CostSheet.html (read-only reference); same operation order so the floats match.
 */
import {
  COST_SHEET_BASE_CURRENCY,
  type CostSheetFxBasis,
  type CostSheetFxRate,
  type CostSheetGateError,
  type CostSheetMaterial,
  type CostSheetMetalBase,
  type CostSheetTier,
} from './costSheetTypes';

export interface CostSheetRateContext {
  basis: CostSheetFxBasis;
  fx: Readonly<Record<string, CostSheetFxRate>>;
}

export interface CostSheetMaterialContext extends CostSheetRateContext {
  orderMeters: number;
  tiers: readonly CostSheetTier[];
  lme: { AL: number; CU: number };
  metalBase: CostSheetMetalBase;
}

export function isBaseCurrency(code: string | null | undefined): boolean {
  const c = String(code ?? '').trim().toUpperCase();
  return c === COST_SHEET_BASE_CURRENCY || c === 'EGP';
}

/** Base currency per unit of `code` (NaN when no rate is configured). */
export function csRate(ctx: CostSheetRateContext, code: string): number {
  if (isBaseCurrency(code)) return 1;
  const row = ctx.fx[String(code).trim().toUpperCase()];
  if (!row) return NaN;
  return +(ctx.basis === 'BUY' ? row.buy : row.sell);
}

export function csCurTier(tiers: readonly CostSheetTier[], orderMeters: number): CostSheetTier | null {
  const o = +orderMeters;
  let t: CostSheetTier | null = null;
  for (const x of tiers) if (+x.min <= o && (!t || +x.min > +t.min)) t = x;
  return t;
}

export function csTierAdj(tiers: readonly CostSheetTier[], orderMeters: number): number {
  const t = csCurTier(tiers, orderMeters);
  return t ? +t.adj || 0 : 0;
}

export type CostSheetMatKgOutcome = { ok: true; value: number } | { ok: false; error: CostSheetGateError };

/** Base currency per kg for one material (EGP/kg in the original). */
export function csMatKg(ctx: CostSheetMaterialContext, m: CostSheetMaterial): CostSheetMatKgOutcome {
  const fail = (code: CostSheetGateError['code'], message: string): CostSheetMatKgOutcome => ({
    ok: false,
    error: { code, message, materialCode: m.code },
  });

  let fixed: { v: number; ccy: string } | null = null;
  if (m.metal && ctx.metalBase.mode === 'fixed') {
    const x = ctx.metalBase[m.metal];
    if (!x || !(+x.v > 0)) {
      return fail('FIXED_METAL_BASE_MISSING', `Fixed metal base for ${m.metal} is missing.`);
    }
    fixed = x;
  }
  if (m.metal && !fixed && !(+ctx.lme[m.metal] > 0)) {
    return fail('MISSING_LME', `Missing LME ${m.metal} cash price (USD per tonne).`);
  }

  const ccy = m.metal ? 'USD' : m.currency;
  const rateCcy = csRate(ctx, ccy);
  const fixedValue = fixed ? (+fixed.v * csRate(ctx, fixed.ccy)) / csRate(ctx, 'USD') : 0;
  if (!Number.isFinite(rateCcy) || (fixed && !Number.isFinite(fixedValue))) {
    const missing = fixed && !Number.isFinite(fixedValue) ? fixed.ccy : ccy;
    return fail('FX_NOT_CONFIGURED', `Missing exchange rate for ${missing}.`);
  }
  if (!m.metal && (m.price == null || !Number.isFinite(+m.price))) {
    return fail('MISSING_PRICE', `Missing price: ${m.code}`);
  }

  const p = m.metal ? (fixed ? fixedValue : +ctx.lme[m.metal]) : +(m.price as number);
  const b = p + +m.addon * (1 + csTierAdj(ctx.tiers, ctx.orderMeters));
  const t = ((b + +m.clr + b * m.clrPct) * m.factor * rateCcy) / 1000;
  if (!Number.isFinite(t)) return fail('MISSING_PRICE', `Missing price: ${m.code}`);
  return { ok: true, value: t };
}
