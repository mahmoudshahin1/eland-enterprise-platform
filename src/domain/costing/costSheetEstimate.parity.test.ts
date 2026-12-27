/**
 * Parity test: the TypeScript CostSheet engine must reproduce OneFlow CostSheet.html bit-for-bit (1e-9 relative).
 * The legacy file is READ-ONLY: its calculation functions are extracted as text and run in a Node `vm`
 * sandbox with a stubbed state `S`. Set ONEFLOW_COSTSHEET_HTML to point at another copy.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { computeCostSheetEstimate } from './costSheetEstimate';
import { csAutoRule } from './costSheetScrap';
import { csInsCharged } from './costSheetShipping';
import type { CostSheetEstimateInput, CostSheetMaterial, CostSheetScrapRules } from './costSheetTypes';

const HTML_PATH =
  process.env.ONEFLOW_COSTSHEET_HTML ||
  'D:\\New folder (3)\\OneFlow_Server_4.8\\CostSheet_Docker\\public\\CostSheet.html';
const SEED_PATH = path.join(path.dirname(path.dirname(HTML_PATH)), 'seed_master.json');
const present = fs.existsSync(HTML_PATH) && fs.existsSync(SEED_PATH);
const skipReason = present
  ? false
  : `OneFlow CostSheet.html / seed_master.json not found at ${HTML_PATH}; set ONEFLOW_COSTSHEET_HTML to run the parity test.`;

// ---------------------------------------------------------------------------
// Extraction of the legacy functions (text + brace matching, never modified)
// ---------------------------------------------------------------------------

function extractFunction(src: string, marker: string): string {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error(`legacy marker not found: ${marker}`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces for ${marker}`);
}

function extractLine(src: string, prefix: string): string {
  const m = src.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*$`, 'm'));
  if (!m) throw new Error(`legacy line not found: ${prefix}`);
  return m[0];
}

interface Legacy {
  run<T>(state: unknown, expression: string): T;
}

function loadLegacy(): Legacy {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const code = [
    'const save=()=>{};',
    extractLine(html, 'const rate=c=>'),
    extractFunction(html, 'function curTier()'),
    extractFunction(html, 'function tierAdj()'),
    extractFunction(html, 'function mbFixed('),
    extractFunction(html, 'function matKg('),
    extractFunction(html, 'function scrap('),
    extractFunction(html, 'function calc()'),
    extractLine(html, 'const DEF_INS='),
    extractFunction(html, 'function insMap()'),
    extractFunction(html, 'function insCharged('),
    extractFunction(html, 'function autoRule('),
  ].join('\n');
  const ctx = vm.createContext({ S: null, JSON, Error, isFinite, Number, Object, String, Math });
  vm.runInContext(code, ctx);
  return {
    run<T>(state: unknown, expression: string): T {
      (ctx as { S: unknown }).S = state;
      return vm.runInContext(expression, ctx) as T;
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario model (CostSheet state shape) and adapter to the TS engine input
// ---------------------------------------------------------------------------

interface LegacyMat {
  code: string;
  desc: string;
  price: number;
  ccy: string;
  addon: number;
  clr: number;
  clrPct: number;
  factor: number;
  metal: string;
}
interface LegacyRulePart {
  k: string;
  v: number;
  g: string[];
}
interface LegacyBom {
  m: string;
  kg: number;
  rule: string;
  drum: boolean;
}
interface LegacyDrum {
  size: string;
  count: number;
  len: number;
  cut: number;
  price: number;
}
interface Scenario {
  name: string;
  basis?: 'sell' | 'buy';
  order: number;
  cut?: number;
  qccy: string;
  bom: LegacyBom[];
  drums?: LegacyDrum[];
  rules?: Record<string, LegacyRulePart[]>;
  moh?: number;
  fin?: number;
  ga?: number;
  margin?: number;
  mode?: 'margin_on_price' | 'markup';
  ship?: { c20: number; c40: number; r20: number | null; r40: number | null; term: string; ins: number };
  metalBase?: { mode: 'current' | 'fixed'; AL?: { v: number; ccy: string }; CU?: { v: number; ccy: string } };
  metal?: { AL: number; CU: number };
  fx?: Record<string, { sell: number; buy: number }>;
  expectError?: boolean;
  /** Owner decision, 21 Dec (deb26c15): an alarm, not a stop. The workbook still refuses; the application goes on. */
  tsAllows?: boolean;
}

const seed = present
  ? (JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as { mats: LegacyMat[]; rules: Record<string, LegacyRulePart[]> })
  : { mats: [] as LegacyMat[], rules: {} as Record<string, LegacyRulePart[]> };

const EXTRA_MATS: LegacyMat[] = [
  { code: 'CU01', desc: 'Copper Rod 8 mm', price: 0, ccy: 'USD', addon: 250, clr: 0, clrPct: 0, factor: 1, metal: 'CU' },
  { code: 'CUF', desc: 'Copper wire tinned', price: 0, ccy: 'EUR', addon: 120, clr: 40, clrPct: 0.015, factor: 1.02, metal: 'CU' },
  { code: 'PVC1', desc: 'PVC sheath compound', price: 1180, ccy: 'EUR', addon: 60, clr: 25, clrPct: 0.02, factor: 1.03, metal: '' },
  { code: 'SWA1', desc: 'Galvanized steel wire armour', price: 980, ccy: 'GBP', addon: 40, clr: 15, clrPct: 0.01, factor: 1, metal: '' },
];
const MATS: LegacyMat[] = [...seed.mats, ...EXTRA_MATS];
const TIERS = [
  { min: 5000, adj: -0.02 },
  { min: 20000, adj: -0.04 },
  { min: 50000, adj: -0.06 },
];
const FX = {
  USD: { sell: 50.1, buy: 49.9 },
  EUR: { sell: 58.3, buy: 57.9 },
  GBP: { sell: 66.05, buy: 65.4 },
};
const DEF_INS_MAP: Record<string, number> = { EXW: 0, 'EX WORK': 0, FOB: 0, FCA: 0, CFR: 0, CIF: 1, CIP: 1, DAP: 1, DDP: 1 };

const MV_AL_BOM: LegacyBom[] = [
  { m: 'AR01', kg: 1200, rule: 'CONDUCTOR', drum: false },
  { m: 'SC01', kg: 40, rule: 'SEMICON', drum: false },
  { m: 'XL02', kg: 180, rule: 'XLPE', drum: false },
  { m: 'SC02', kg: 30, rule: 'SEMICON', drum: false },
  { m: 'AFS80', kg: 12, rule: 'CU_TAPE', drum: false },
  { m: 'HF02', kg: 250, rule: 'SHEATH', drum: false },
  { m: 'HF03', kg: 15, rule: 'SHEATH', drum: false },
  { m: 'GLUE', kg: 3, rule: 'OTHER', drum: false },
  { m: 'WS03', kg: 20, rule: 'OTHER', drum: false },
];
const MIXED_BOM: LegacyBom[] = [
  { m: 'CU01', kg: 900, rule: 'CONDUCTOR', drum: false },
  { m: 'CUF', kg: 55, rule: 'AL_WIRE', drum: false },
  { m: 'XL02', kg: 140, rule: 'XLPE', drum: false },
  { m: 'SC01', kg: 35, rule: 'SEMICON', drum: false },
  { m: 'SWA1', kg: 310, rule: 'SWA', drum: false },
  { m: 'PVC1', kg: 210, rule: 'SHEATH', drum: false },
  { m: 'AFS105', kg: 8, rule: 'CU_TAPE', drum: false },
];
const DRUMS: LegacyDrum[] = [
  { size: 'D-1800', count: 2, len: 2500, cut: 2500, price: 28000 },
  { size: 'D-1400', count: 1, len: 2000, cut: 2000, price: 19500 },
];
const SHIP_CIF = { c20: 0, c40: 1, r20: 2200, r40: 3400, term: 'CIF', ins: 0.003 };

const base = (over: Partial<Scenario> & Pick<Scenario, 'name'>): Scenario => ({
  order: 5000,
  cut: 1500,
  qccy: 'USD',
  bom: MV_AL_BOM,
  drums: DRUMS,
  moh: 0.03,
  fin: 0.01,
  ga: 0.02,
  margin: 0.12,
  mode: 'margin_on_price',
  ship: SHIP_CIF,
  ...over,
});

const customRule = (k: string, v: number, g: string[] = []): Record<string, LegacyRulePart[]> => ({
  ...seed.rules,
  CONDUCTOR: [{ k, v, g }],
  XLPE: [{ k, v, g }],
  SEMICON: [{ k, v, g }],
});

const SCENARIOS: Scenario[] = [
  base({ name: 'tier boundary 4999 m (below first tier)', order: 4999 }),
  base({ name: 'tier boundary 5000 m (first tier), CIF 1x40ft', order: 5000 }),
  base({ name: 'tier boundary 20000 m, CIF 1x40ft', order: 20000 }),
  base({ name: 'tier boundary 50000 m, CIF 1x40ft', order: 50000 }),
  base({ name: 'scrap kind percent only', rules: customRule('percent', 0.0125) }),
  base({ name: 'scrap kind fixed_length_m only', rules: customRule('fixed_length_m', 85) }),
  base({ name: 'scrap kind per_cut_m only (cut 1500 m)', rules: customRule('per_cut_m', 2.5), cut: 1500 }),
  base({ name: 'scrap kind fixed_mass_kg only (material group sum)', rules: customRule('fixed_mass_kg', 150, ['SC01', 'XL02', 'SC02']) }),
  base({
    name: 'drum-based scrap ON for conductor, insulation and screens',
    bom: MV_AL_BOM.map((b) => (['AR01', 'XL02', 'SC01', 'SC02'].includes(b.m) ? { ...b, drum: true } : b)),
    drums: [
      { size: 'D-2000', count: 2, len: 2400, cut: 2500, price: 26000 },
      { size: 'D-1400', count: 1, len: 1900, cut: 2000, price: 19500 },
    ],
  }),
  base({ name: 'drum-based scrap OFF (rule scrap) with different drum plan', drums: [{ size: 'D-2200', count: 3, len: 1700, cut: 1700, price: 41000 }] }),
  base({ name: 'AL metal current LME, EUR/USD materials, quote EUR, SELL basis', qccy: 'EUR' }),
  base({ name: 'BUY basis, quote EUR, markup mode', basis: 'buy', qccy: 'EUR', mode: 'markup', margin: 0.18 }),
  base({
    name: 'CU and AL metals, clr / clrPct / factor materials, GBP armour, quote USD',
    bom: [...MIXED_BOM, { m: 'AR01', kg: 100, rule: 'CONDUCTOR', drum: false }],
    metal: { AL: 2970.2491405996134, CU: 9812.5 },
  }),
  base({
    name: 'fixed metal base (AL EUR, CU USD)',
    bom: [...MIXED_BOM, { m: 'AR01', kg: 100, rule: 'CONDUCTOR', drum: false }],
    metalBase: { mode: 'fixed', AL: { v: 2725.5, ccy: 'EUR' }, CU: { v: 9100, ccy: 'USD' } },
  }),
  base({ name: 'overheads zero, margin on price 0', moh: 0, fin: 0, ga: 0, margin: 0 }),
  base({ name: 'quote currency EGP (rate 1), no shipping', qccy: 'EGP', ship: { c20: 0, c40: 0, r20: null, r40: null, term: 'EXW', ins: 0.003 } }),
  base({ name: 'FOB 2x20ft + 1x40ft: freight without insurance', ship: { c20: 2, c40: 1, r20: 1800, r40: 3100, term: 'FOB', ins: 0.003 } }),
  base({ name: 'CIF Alexandria (prefix match) 20ft only, insurance 0.5 %', ship: { c20: 1, c40: 0, r20: 2050, r40: null, term: 'cif alexandria', ins: 0.005 } }),
  base({ name: 'unknown incoterm is charged insurance', ship: { c20: 0, c40: 2, r20: null, r40: 3300, term: 'XYZ', ins: 0.003 } }),
  base({ name: 'EX WORK longest-prefix wins over EXW semantics, GBP quote', qccy: 'GBP', ship: { c20: 1, c40: 1, r20: 1500, r40: 2600, term: 'EX WORK', ins: 0.003 } }),
  base({ name: 'DDP with markup, quote GBP, BUY basis', qccy: 'GBP', basis: 'buy', mode: 'markup', margin: 0.25, ship: { ...SHIP_CIF, term: 'DDP', c20: 1, c40: 1, r20: 1900, r40: 3000 } }),
  base({ name: 'ERROR margin on price >= 100 %', margin: 1, expectError: true }),
  base({ name: 'ERROR empty drum plan', tsAllows: true, drums: [], expectError: true }),
  base({ name: 'ERROR missing AL LME price', tsAllows: true, metal: { AL: 0, CU: 0 }, expectError: true }),
  base({ name: 'ERROR missing EUR exchange rate', tsAllows: true, fx: { USD: FX.USD, GBP: FX.GBP }, expectError: true }),
  base({ name: 'ERROR missing shipping rate for used container', tsAllows: true, ship: { c20: 1, c40: 0, r20: null, r40: null, term: 'CIF', ins: 0.003 }, expectError: true }),
];

function legacyState(sc: Scenario) {
  return {
    basis: sc.basis ?? 'sell',
    fx: { ...(sc.fx ?? FX), date: '2026-11-26' },
    tiers: TIERS,
    rules: sc.rules ?? seed.rules,
    metal: sc.metal ?? { AL: 2970.2491405996134, CU: 9812.5 },
    mats: MATS,
    insMap: DEF_INS_MAP,
    insVer: 2,
    cs: {
      order: sc.order,
      cut: sc.cut ?? 1500,
      qccy: sc.qccy,
      bom: sc.bom,
      drums: sc.drums ?? [],
      moh: sc.moh ?? 0,
      fin: sc.fin ?? 0,
      ga: sc.ga ?? 0,
      margin: sc.margin ?? 0,
      mode: sc.mode ?? 'margin_on_price',
      ship: sc.ship ?? { c20: 0, c40: 0, r20: null, r40: null, term: '', ins: 0.003 },
      metalBase: sc.metalBase ?? { mode: 'current', AL: { v: 0, ccy: 'EUR' }, CU: { v: 0, ccy: 'EUR' } },
    },
  };
}

function tsInput(sc: Scenario): CostSheetEstimateInput {
  const st = legacyState(sc);
  const fx: Record<string, { sell: number; buy: number }> = {};
  for (const [k, v] of Object.entries(st.fx)) if (typeof v === 'object') fx[k] = v as { sell: number; buy: number };
  const rules: CostSheetScrapRules = Object.fromEntries(
    Object.entries(st.rules).map(([name, parts]) => [
      name,
      parts.map((p) => ({ kind: p.k as 'percent', value: p.v, group: p.g })),
    ])
  );
  const materials: CostSheetMaterial[] = MATS.map((m) => ({
    code: m.code,
    description: m.desc,
    price: m.price,
    currency: m.ccy,
    addon: m.addon,
    clr: m.clr,
    clrPct: m.clrPct,
    factor: m.factor,
    metal: m.metal as '' | 'AL' | 'CU',
  }));
  return {
    orderMeters: st.cs.order,
    cutMeters: st.cs.cut,
    quoteCurrency: st.cs.qccy,
    basis: st.basis === 'buy' ? 'BUY' : 'SELL',
    fx,
    lme: { AL: st.metal.AL, CU: st.metal.CU },
    metalBase: st.cs.metalBase,
    materials,
    rules,
    tiers: TIERS,
    bom: sc.bom.map((b) => ({ materialCode: b.m, kg: b.kg, rule: b.rule, drum: b.drum })),
    drums: st.cs.drums,
    mohPct: st.cs.moh,
    finPct: st.cs.fin,
    gaPct: st.cs.ga,
    margin: st.cs.margin,
    marginMode: st.cs.mode === 'margin_on_price' ? 'MARGIN_ON_PRICE' : 'MARKUP_ON_COST',
    shipping: st.cs.ship,
    insuranceMap: Object.fromEntries(Object.entries(DEF_INS_MAP).map(([k, v]) => [k, !!v])),
  };
}

interface LegacyCalc {
  ok: boolean;
  message?: string;
  dk?: number;
  matq?: number;
  cq?: number;
  pr?: number;
  tp?: number;
  tc?: number;
  ship?: number;
  gp?: number;
  gc?: number;
  km?: number;
  q?: number;
  mk?: number;
  s?: number[];
  v?: number[];
  matKg?: Array<number | null>;
  tierMin?: number | null;
  tierAdj?: number;
}

const LEGACY_EXPR = `(() => { try { const r = calc(); return { ok: true, dk: r.dk, matq: r.matq, cq: r.cq, pr: r.pr, tp: r.tp, tc: r.tc, ship: r.ship, gp: r.gp, gc: r.gc, km: r.km, q: r.q, mk: r.mk,
  s: r.L.map(l => l.s), v: r.L.map(l => l.v),
  matKg: S.mats.map(m => { try { return matKg(m); } catch (e) { return null; } }),
  tierMin: curTier() ? +curTier().min : null, tierAdj: tierAdj() }; } catch (e) { return { ok: false, message: e.message }; } })()`;

function close(actual: number, expected: number, label: string) {
  const tol = 1e-9 * Math.max(1, Math.abs(expected));
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: TS ${actual} differs from CostSheet.html ${expected} (tolerance ${tol})`
  );
}

test('CostSheet parity: scenario count', { skip: skipReason }, () => {
  assert.ok(SCENARIOS.length >= 12, `need at least 12 scenarios, have ${SCENARIOS.length}`);
});

test('CostSheet parity: calc() matches CostSheet.html on every scenario', { skip: skipReason }, () => {
  const legacy = loadLegacy();
  let compared = 0;
  let maxRel = 0;
  for (const sc of SCENARIOS) {
    const old = legacy.run<LegacyCalc>(legacyState(sc), LEGACY_EXPR);
    const out = computeCostSheetEstimate(tsInput(sc));
    if (sc.expectError) {
      assert.equal(old.ok, false, `${sc.name}: legacy should fail`);
      assert.equal(out.ok, Boolean(sc.tsAllows), `${sc.name}: TS (legacy said: ${old.message})`);
      continue;
    }
    assert.equal(old.ok, true, `${sc.name}: legacy failed: ${old.message}`);
    assert.equal(out.ok, true, `${sc.name}: TS failed: ${out.ok === false ? JSON.stringify(out.errors) : ''}`);
    const r = (out as Extract<typeof out, { ok: true }>).result;
    const pairs: Array<[string, number, number]> = [
      ['drum cost per km', r.drumCostPerKm, old.dk as number],
      ['materials + drums per km (quote)', r.materialPerKmQuote, old.matq as number],
      ['cost per km', r.costPerKm, old.cq as number],
      ['price per km', r.pricePerKm, old.pr as number],
      ['total price', r.totalPrice, old.tp as number],
      ['total cost', r.totalCost, old.tc as number],
      ['shipping + insurance', r.shipping, old.ship as number],
      ['grand price', r.grandPrice, old.gp as number],
      ['grand cost', r.grandCost, old.gc as number],
      ['km', r.km, old.km as number],
      ['quote rate', r.quoteRate, old.q as number],
      ['markup', r.markup, old.mk as number],
      ['tier adj', r.tierAdj, old.tierAdj as number],
    ];
    r.lines.forEach((line, i) => {
      pairs.push([`line ${line.materialCode} scrap`, line.scrapFraction, (old.s as number[])[i]]);
      pairs.push([`line ${line.materialCode} value`, line.lineValue, (old.v as number[])[i]]);
    });
    assert.equal(r.lines.length, (old.s as number[]).length, `${sc.name}: BOM line count`);
    assert.equal(r.tier ? r.tier.min : null, old.tierMin, `${sc.name}: tier`);
    for (const [label, a, e] of pairs) {
      close(a, e, `${sc.name} / ${label}`);
      if (e !== 0) maxRel = Math.max(maxRel, Math.abs(a - e) / Math.abs(e));
      compared++;
    }
    console.log(
      `  PASS ${sc.name}: cost/km ${r.costPerKm.toFixed(4)} ${sc.qccy}, price/km ${r.pricePerKm.toFixed(4)}, ship ${r.shipping.toFixed(2)} (legacy ${(old.ship as number).toFixed(2)})`
    );
  }
  const okScenarios = SCENARIOS.filter((s) => !s.expectError).length;
  console.log(
    `  parity: ${SCENARIOS.length} scenarios (${okScenarios} numeric, ${SCENARIOS.length - okScenarios} error), ${compared} values compared, max relative difference ${maxRel}`
  );
});

test('CostSheet parity: matKg() per material incl. metals and tiers', { skip: skipReason }, () => {
  const legacy = loadLegacy();
  for (const order of [4999, 5000, 20000, 50000]) {
    const sc = base({ name: `matKg ${order}`, order });
    const old = legacy.run<LegacyCalc>(legacyState(sc), LEGACY_EXPR);
    const out = computeCostSheetEstimate({ ...tsInput(sc), bom: [{ materialCode: 'AR01', kg: 1, rule: '', drum: false }] });
    assert.equal(out.ok, true);
    if (out.ok) {
      const idx = MATS.findIndex((m) => m.code === 'AR01');
      close(out.result.lines[0].costPerKg, (old.matKg as number[])[idx], `AR01 EGP/kg at ${order} m`);
    }
  }
});

test('CostSheet parity: insCharged() and autoRule() match', { skip: skipReason }, () => {
  const legacy = loadLegacy();
  const state = legacyState(base({ name: 'x' }));
  const insMap = Object.fromEntries(Object.entries(DEF_INS_MAP).map(([k, v]) => [k, !!v]));
  for (const term of ['CIF', 'cif', ' FOB ', 'CIF Alexandria', 'EXW', 'EX WORK', 'EX WORKS', 'FCA Cairo', 'DDP', 'DAP Port Said', 'XYZ', '', 'CFRX']) {
    const expected = legacy.run<boolean>(state, `insCharged(${JSON.stringify(term)})`);
    assert.equal(csInsCharged(insMap, term), expected, `insCharged("${term}")`);
  }
  const rules = tsInput(base({ name: 'x' })).rules;
  for (const m of MATS) {
    const expected = legacy.run<string>(state, `autoRule(${JSON.stringify(m.code)})`);
    assert.equal(csAutoRule({ description: m.desc, metal: m.metal }, m.code, rules), expected, `autoRule(${m.code})`);
  }
});
