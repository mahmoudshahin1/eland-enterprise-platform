// The hand calculation: every figure the flow check compares, worked out from data.mjs with plain arithmetic.
// It imports nothing from the application on purpose, so a change of the application's formulas shows as a difference.
import { CABLES, DRUMS, FREIGHT, FX, LME, MATERIALS, PARAMETERS, RULE_OF, SCRAP, SETTINGS } from './data.mjs';

export const round2 = (x) => Math.round(x * 100 + 1e-6) / 100; // half up; 1e-6 undoes the binary error of a figure like 1452205.875
export const cableOf = (materialNumber) => CABLES.find((c) => c.materialNumber === materialNumber);
const drumOf = (code) => DRUMS.find((d) => d.code === code);

/** Metres of the cable one drum can hold: what its size holds or what its load carries, the smaller, down to 10 m. */
export function drumHolds(drum, cable) {
  const d = cable.diameter;
  const clearance = d > 50 ? d : drum.clearance;
  const turns = Math.floor(drum.inner / (d * 1.03));
  const layers = Math.floor((drum.flange - drum.barrel - 2 * clearance) / (2 * d));
  if (turns <= 0 || layers <= 0) return 0;
  const bySize = (turns * layers * Math.PI * (drum.barrel + layers * d)) / 1000;
  const byLoad = drum.maxLoad / (cable.weight / 1000);
  return Math.floor(Math.min(bySize, byLoad) / 10) * 10;
}

/** The longest piece production makes of a cable in one run, metres (the owner's figures, by size, weight and voltage). */
export const productionLimit = ({ diameter, weight, voltage = '' }) => {
  const kv = Math.max(0, ...[...voltage.matchAll(/[\d.]+/g)].map((m) => Number(m[0])));
  if (diameter > 50 || weight > 4000) return 1500;
  if (kv > 1 || diameter > 30 || weight > 2000) return 2500;
  return diameter > 18 || weight > 800 ? 4000 : 6000;
};
/** The drums the automatic choice should give, no piece longer than production makes: a full drum of the one that takes most, then the rest. [{ code, metres, count }] */
export function chooseDrums(cable, metres, tolerancePct = 1) {
  const withTolerance = (m) => Math.round(m * (1 + tolerancePct / 100));
  const limit = productionLimit(cable);
  const holds = DRUMS.map((drum) => ({ drum, max: drumHolds(drum, cable) })).filter((x) => x.max > 0);
  /** How badly a drum is filled: empty length counts most, then empty load, then a smaller flange wins. */
  const waste = (x, m) => (100 - (m / x.max) * 100) * 1e5 + (100 - ((m * cable.weight) / 1000 / x.drum.maxLoad) * 100) * 1e3 + x.drum.flange + x.drum.empty / 1e5;
  const out = [];
  let left = metres;
  while (left > 0) {
    const whole = left <= limit && holds.filter((x) => x.max >= withTolerance(left)).sort((a, b) => waste(a, left) - waste(b, left))[0];
    if (whole) { out.push({ code: whole.drum.code, metres: left, count: 1 }); break; }
    const longest = (x) => { let m = Math.floor(x.max / (1 + tolerancePct / 100)) + 2; while (withTolerance(m) > x.max) m -= 1; return m; };
    const best = holds.map((x) => ({ ...x, cut: Math.min(left, limit, longest(x)) })).sort((a, b) => b.cut - a.cut || waste(a, a.cut) - waste(b, b.cut))[0];
    const count = Math.max(1, Math.floor(left / best.cut));
    out.push({ code: best.drum.code, metres: best.cut, count });
    left -= best.cut * count;
  }
  return out;
}
export const drumWeight = (cable, d) => Math.round(drumOf(d.code).empty + Math.round((d.metres * cable.weight) / 1000));

/** Containers of one layer. units: [{ code, kg }]. Drums roll in: length = flange, width = outer width. */
export const CONTAINERS = { '20STD': { length: 5900, height: 2390 }, '40STD': { length: 12000, height: 2390 }, '40HQ': { length: 12000, height: 2700 } };
const WIDTH = 2350;
const PAYLOAD = 26000;
export function packContainers(units, length = 12000) {
  const sorted = units.map((u) => ({ ...u, ...drumOf(u.code) })).sort((a, b) => b.flange - a.flange || b.outer - a.outer);
  const boxes = [];
  for (const u of sorted) {
    let placed = false;
    for (const b of [...boxes, null]) {
      const box = b ?? { rows: [], kg: 0 };
      if (box.kg + u.kg > PAYLOAD) continue;
      const beside = [2, 1].map((n) => box.rows.find((r) => r.drums.length === n && WIDTH - r.width >= u.outer)).find(Boolean);
      const used = box.rows.reduce((a, r) => a + r.length, 0);
      if (!beside && used + u.flange > length) continue;
      if (beside) { beside.drums.push(u); beside.width += u.outer; } else box.rows.push({ length: u.flange, width: u.outer, drums: [u] });
      box.kg += u.kg;
      if (!b) boxes.push(box);
      placed = true;
      break;
    }
    if (!placed) throw new Error(`${u.code} fits no container`);
  }
  return boxes.map((b) => {
    const used = b.rows.reduce((a, r) => a + r.length, 0);
    const tallest = Math.max(...b.rows.flatMap((r) => r.drums.map((d) => d.flange)));
    return { type: tallest >= 2300 ? '40HQ' : used <= 5900 ? '20STD' : '40STD', drums: b.rows.reduce((a, r) => a + r.drums.length, 0), kg: b.kg, usedMm: used };
  });
}

/** What Costing types for the freight, in the quotation's currency: a rate per container type, and the total of all containers. boxes: packContainers' answer. */
export function freightOf(boxes, currency) {
  const rates = {};
  for (const { type } of boxes) rates[type] = round2((FREIGHT.rates.find(([, , types]) => types.includes(type))[1] * FX.USD) / FX[currency]);
  return { rates, total: round2(boxes.reduce((a, b) => a + rates[b.type], 0)) };
}

const rate = (currency) => (currency === 'LE' ? 1 : FX[currency]);
/** LE per kg of one material, before scrap. A price per kg is used as it is; a metal is LME plus the add-on, per tonne. */
export function pricePerKg(code, prices = {}) {
  const m = MATERIALS.find((x) => x.code === code);
  const p = PARAMETERS.find((x) => x.code === code) ?? { addon: 0, clearancePct: 0 };
  if (m.metal) return ((LME[m.metal === 'COPPER' ? 'CU' : 'AL'] + p.addon) * (1 + p.clearancePct / 100) * FX.USD) / 1000;
  const price = prices[code] ?? m.price;
  return price == null ? 0 : price * rate(m.currency);
}
/** Scrap as a fraction of the material: percent + metres lost per order + metres lost at each cut (one cut per drum). */
export function scrapOf(code, metres, cuts) {
  const r = SCRAP.find((x) => x.name === RULE_OF[code]);
  return r.percent / 100 + (r.fixedM ?? 0) / metres + ((r.perCutM ?? 0) * cuts) / metres;
}
/**
 * The cost of a line in LE: metal, other materials, scrap, drums, overheads and the total, for all its metres.
 * drums: [{ code, metres, count }]; options.prices / drumPrices: figures entered later; options.bom: a BOM entered later.
 */
export function lineCost(cable, drums, { prices, drumPrices = {}, bom = cable.bom, cutsAsOne = false } = {}) {
  const metres = drums.reduce((a, d) => a + d.metres * d.count, 0);
  const cuts = cutsAsOne ? 1 : drums.reduce((a, d) => a + d.count, 0);
  const km = metres / 1000;
  let metal = 0; let other = 0; let scrap = 0;
  for (const [code, kgPerKm] of bom ?? []) {
    const value = kgPerKm * km * pricePerKg(code, prices);
    if (MATERIALS.find((x) => x.code === code).metal) metal += value; else other += value;
    scrap += value * scrapOf(code, metres, cuts);
  }
  const packing = drums.reduce((a, d) => a + (drumPrices[d.code] ?? drumOf(d.code).price ?? 0) * d.count, 0);
  const base = metal + other + scrap + packing;
  const overheads = base * ((SETTINGS.moh + SETTINGS.fin + SETTINGS.ga) / 100);
  return { metres, metal, other, scrap, drums: packing, overheads, total: base + overheads, perKm: (base + overheads) / km };
}
/** The selling price of a line: margin on the price, then the discount, each rounded to 2 decimals. */
export function linePrice(cost, marginPct, discountPct = 0) {
  const before = round2(round2(cost) / (1 - marginPct / 100));
  return round2(before - round2((before * discountPct) / 100));
}
