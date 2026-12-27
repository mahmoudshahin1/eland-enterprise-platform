/**
 * CostSheet cost estimate engine: port of OneFlow CostSheet.html calc().
 * Pure domain code. Plain JS number math in the same operation order as the original, so results match
 * bit-for-bit; rounding is a display / persistence concern and never happens here.
 */
import { csCurTier, csMatKg, csRate, csTierAdj, isBaseCurrency, type CostSheetMaterialContext } from './costSheetMaterial';
import { csScrap } from './costSheetScrap';
import { csShipping } from './costSheetShipping';
import { quoteRateMissingText } from '../pricingAlarms';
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
  const qRaw = csRate(rateCtx, input.quoteCurrency);
  const quoteRateFound = Number.isFinite(qRaw) && qRaw > 0;
  const q = quoteRateFound ? qRaw : 1;

  const drums = input.drums;
  const priceBase = (d: (typeof drums)[number]): number => {
    if (!d.priceCurrency || isBaseCurrency(d.priceCurrency)) return Number.isFinite(d.price) ? d.price : 0;
    const r = csRate(rateCtx, d.priceCurrency);
    return Number.isFinite(r) && Number.isFinite(d.price) ? d.price * r : 0;
  };
  const dl = drums.reduce((a, d) => a + d.len * d.count, 0);
  const dkRaw = dl > 0 ? (drums.reduce((a, d) => a + priceBase(d) * d.count, 0) / dl) * 1000 : 0;
  const dk = Number.isFinite(dkRaw) ? dkRaw : 0;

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

  const lines: CostSheetLineBreakdown[] = [];
  const priceAlarms: CostSheetGateError[] = [];
  // The figures stay as they are worked out (converted at 1); the alarm says so.
  if (!quoteRateFound) priceAlarms.push({ code: 'QUOTE_FX_NOT_CONFIGURED', message: quoteRateMissingText(input.quoteCurrency) });
  // A drum priced in a currency with no rate counts as 0: the same alarm a material in that currency raises.
  const drumCurrencies = new Set(drums.filter((d) => d.price > 0 && d.priceCurrency && !isBaseCurrency(d.priceCurrency)).map((d) => d.priceCurrency!.trim().toUpperCase()));
  for (const code of drumCurrencies) {
    if (!Number.isFinite(csRate(rateCtx, code))) priceAlarms.push({ code: 'FX_NOT_CONFIGURED', message: `Missing exchange rate for ${code}: the drums priced in it are not in the cost.` });
  }
  let tot = 0;
  for (const b of input.bom) {
    const m = input.materials.find((x) => x.code === b.materialCode);
    if (!m) {
      // Missing material in master: treat as 0 and continue (alarm emitted via gates/warnings).
      continue;
    }
    let s = 0;
    let scrapSource: CostSheetLineBreakdown['scrapSource'] = 'NONE';
    if (b.drum) {
      const lost = drums.reduce((a, d) => a + (b.kg / 1000) * (d.cut - d.len) * d.count, 0);
      const calcS = lost / ((b.kg * o) / 1000);
      if (Number.isFinite(calcS) && calcS >= 0) {
        s = calcS;
        scrapSource = 'DRUM_PLAN';
      }
    } else if (b.rule && input.rules[b.rule]) {
      const sc = csScrap(input.rules, b.rule, o, cut, kg);
      if (sc.ok) {
        s = sc.value;
        scrapSource = 'RULE';
      }
    }
    const mk = csMatKg(matCtx, m);
    if (mk.ok === false) priceAlarms.push(mk.error);
    const costPerKg = mk.ok && Number.isFinite(mk.value) ? mk.value : 0;
    const v = b.kg * (1 + s) * costPerKg;
    tot += v;
    lines.push({
      materialCode: b.materialCode,
      description: m.description,
      kgPerKm: b.kg,
      scrapFraction: s,
      scrapSource,
      rule: b.rule,
      costPerKg,
      lineValue: v,
    });
  }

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
  const usdRaw = csRate(rateCtx, 'USD');
  const usd = Number.isFinite(usdRaw) && usdRaw > 0 ? usdRaw : 1;
  const needsUsd = input.shipping.c20 + input.shipping.c40 > 0;
  const shOutcome = csShipping(input.shipping, input.insuranceMap, usd, q, tp);
  const sh = shOutcome.ok ? shOutcome : { ok: true as const, ship: 0, insuranceCharged: false };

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
      priceAlarms,
    },
  };
}
