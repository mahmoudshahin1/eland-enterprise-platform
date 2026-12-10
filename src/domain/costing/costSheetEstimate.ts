/**
 * CostSheet cost estimate engine: port of OneFlow CostSheet.html calc().
 * Pure domain code. Plain JS number math in the same operation order as the original, so results match
 * bit-for-bit; rounding is a display / persistence concern and never happens here.
 */
import { csCurTier, csMatKg, csRate, csTierAdj, isBaseCurrency, type CostSheetMaterialContext } from './costSheetMaterial';
import { csScrap } from './costSheetScrap';
import { csShipping } from './costSheetShipping';
import type {
  CostSheetEstimateInput,
  CostSheetEstimateOutcome,
  CostSheetGateError,
  CostSheetLineBreakdown,
} from './costSheetTypes';

function fail(errors: CostSheetGateError[]): CostSheetEstimateOutcome {
  return { ok: false, errors };
}

export function computeCostSheetEstimate(input: CostSheetEstimateInput): CostSheetEstimateOutcome {
  const o = +input.orderMeters;
  const cut = +input.cutMeters;
  if (!(o > 0)) {
    return fail([{ code: 'INVALID_ORDER', message: 'Order quantity must be greater than zero.' }]);
  }
  const rateCtx = { basis: input.basis, fx: input.fx };
  const q = csRate(rateCtx, input.quoteCurrency);
  if (!Number.isFinite(q)) {
    return fail([{ code: 'FX_NOT_CONFIGURED', message: `Missing exchange rate for ${input.quoteCurrency}.` }]);
  }

  const drums = input.drums;
  const priceBase = (d: (typeof drums)[number]): number => {
    if (!d.priceCurrency || isBaseCurrency(d.priceCurrency)) return d.price;
    return d.price * csRate(rateCtx, d.priceCurrency);
  };
  const dl = drums.reduce((a, d) => a + d.len * d.count, 0);
  if (!(dl > 0)) {
    return fail([{ code: 'NO_DRUMS', message: 'The drum plan has no length.' }]);
  }
  const dk = (drums.reduce((a, d) => a + priceBase(d) * d.count, 0) / dl) * 1000;
  if (!Number.isFinite(dk)) {
    return fail([{ code: 'FX_NOT_CONFIGURED', message: 'Missing exchange rate for the drum price currency.' }]);
  }

  const matCtx: CostSheetMaterialContext = {
    ...rateCtx,
    orderMeters: o,
    tiers: input.tiers,
    lme: input.lme,
    metalBase: input.metalBase,
  };
  const kg: Record<string, number> = {};
  input.bom.forEach((b) => {
    kg[b.materialCode] = +b.kg;
  });

  const errors: CostSheetGateError[] = [];
  const lines: CostSheetLineBreakdown[] = [];
  let tot = 0;
  for (const b of input.bom) {
    const m = input.materials.find((x) => x.code === b.materialCode);
    if (!m) {
      errors.push({ code: 'MATERIAL_NOT_FOUND', message: `Material not found: ${b.materialCode}`, materialCode: b.materialCode });
      continue;
    }
    let s = 0;
    let scrapSource: CostSheetLineBreakdown['scrapSource'] = 'NONE';
    if (b.drum) {
      const lost = drums.reduce((a, d) => a + (b.kg / 1000) * (d.cut - d.len) * d.count, 0);
      s = lost / ((b.kg * o) / 1000);
      scrapSource = 'DRUM_PLAN';
      if (!Number.isFinite(s)) {
        errors.push({ code: 'INVALID_BOM_LINE', message: `BOM line ${b.materialCode} needs kg/km greater than zero for drum-based scrap.`, materialCode: b.materialCode });
        continue;
      }
    } else if (b.rule) {
      if (!input.rules[b.rule]) {
        errors.push({ code: 'SCRAP_RULE_NOT_FOUND', message: `Scrap rule not found: ${b.rule}`, materialCode: b.materialCode });
        continue;
      }
      const sc = csScrap(input.rules, b.rule, o, cut, kg);
      if (sc.ok === false) {
        errors.push({ ...sc.error, materialCode: b.materialCode });
        continue;
      }
      s = sc.value;
      scrapSource = 'RULE';
    }
    const mk = csMatKg(matCtx, m);
    if (mk.ok === false) {
      errors.push(mk.error);
      continue;
    }
    const v = b.kg * (1 + s) * mk.value;
    tot += v;
    lines.push({
      materialCode: b.materialCode,
      description: m.description,
      kgPerKm: b.kg,
      scrapFraction: s,
      scrapSource,
      rule: b.rule,
      costPerKg: mk.value,
      lineValue: v,
    });
  }
  if (errors.length > 0) return fail(errors);

  const mat = tot + dk;
  const cost = mat * (1 + +input.mohPct + +input.finPct + +input.gaPct);
  const cq = cost / q;
  const mg = +input.margin;
  let pr: number;
  if (input.marginMode === 'MARGIN_ON_PRICE') {
    if (!(mg < 1)) {
      return fail([{ code: 'MARGIN_INVALID', message: 'Margin on price must be below 100%.' }]);
    }
    pr = cq / (1 - mg);
  } else {
    pr = cq * (1 + mg);
  }

  const km = o / 1000;
  const tp = pr * km;
  const tc = cq * km;
  const usd = csRate(rateCtx, 'USD');
  const needsUsd = input.shipping.c20 + input.shipping.c40 > 0;
  if (needsUsd && !Number.isFinite(usd)) {
    return fail([{ code: 'FX_NOT_CONFIGURED', message: 'Missing exchange rate for USD (needed for shipping).' }]);
  }
  const sh = csShipping(input.shipping, input.insuranceMap, usd, q, tp);
  if (sh.ok === false) return fail([sh.error]);

  const tier = csCurTier(input.tiers, o);
  const ratesUsed: Record<string, number> = {};
  const noteRate = (code: string) => {
    const c = String(code).trim().toUpperCase();
    if (!isBaseCurrency(c)) ratesUsed[c] = csRate(rateCtx, c);
  };
  noteRate(input.quoteCurrency);
  input.materials.forEach((m) => {
    if (input.bom.some((b) => b.materialCode === m.code)) noteRate(m.metal ? 'USD' : m.currency);
  });
  if (needsUsd) noteRate('USD');

  return {
    ok: true,
    result: {
      lines,
      drumCostPerKm: dk,
      materialPerKmQuote: mat / q,
      materialPerKmBase: mat,
      overheadFraction: +input.mohPct + +input.finPct + +input.gaPct,
      costPerKm: cq,
      pricePerKm: pr,
      km,
      totalPrice: tp,
      totalCost: tc,
      shipping: sh.ship,
      insuranceCharged: sh.insuranceCharged,
      grandPrice: tp + sh.ship,
      grandCost: tc + sh.ship,
      markup: input.marginMode === 'MARGIN_ON_PRICE' ? mg / (1 - mg) : mg,
      quoteRate: q,
      usdRate: usd,
      tier,
      tierAdj: csTierAdj(input.tiers, o),
      basis: input.basis,
      quoteCurrency: input.quoteCurrency,
      marginMode: input.marginMode,
      margin: mg,
      ratesUsed,
    },
  };
}
