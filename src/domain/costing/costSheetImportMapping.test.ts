import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mapEstimateSetting,
  mapFxRates,
  mapIncotermInsurance,
  mapMaterialCostParameter,
  mapScrapRules,
  mapVolumeTiers,
  matchDrumPrices,
  matchMaterialCodes,
  normalizeMaterialCode,
  parseDrumSize,
  scrapRuleCode,
  toElandCurrency,
} from './costSheetImportMapping';

test('material codes match exactly, then case/whitespace-normalised; the rest are unmapped', () => {
  const r = matchMaterialCodes(['AR01', 'hf 02', 'HF03', 'ZZ99'], ['AR01', 'HF02', 'SC01']);
  assert.deepEqual(
    r.matched.map((m) => [m.oneflowCode, m.elandCode, m.exact]),
    [
      ['AR01', 'AR01', true],
      ['hf 02', 'HF02', false],
    ]
  );
  assert.deepEqual(r.unmapped, ['HF03', 'ZZ99']);
  assert.equal(normalizeMaterialCode(' a-ec 01 '), 'A-EC01');
});

test('normalised collisions and duplicate OneFlow codes are reported, not guessed', () => {
  const r = matchMaterialCodes(['xl 02', 'XL02', 'xl02'], ['XL02']);
  assert.deepEqual(r.matched.map((m) => [m.oneflowCode, m.exact]), [['XL02', true]]);
  assert.deepEqual(r.ambiguous.map((a) => a.oneflowCode), ['xl 02', 'xl02']);
  assert.deepEqual(r.unmapped, []);
  const two = matchMaterialCodes(['AB1'], ['ab1', 'AB1 ']);
  assert.deepEqual(two.ambiguous, [{ oneflowCode: 'AB1', candidates: ['ab1', 'AB1 '] }]);
  assert.equal(two.matched.length, 0);
});

test('cost parameters default to addon 0 / clearance 0 / clearancePct 0 / factor 1 and normalise EGP to LE', () => {
  assert.deepEqual(mapMaterialCostParameter({ code: 'A', ccy: 'EGP' }, 'A'), {
    rawMaterialCode: 'A',
    addon: 0,
    addonCurrency: 'LE',
    clearance: 0,
    clearancePct: 0,
    factor: 1,
  });
  const full = mapMaterialCostParameter({ code: 'AFS80', ccy: 'USD', addon: '35', clr: 2, clrPct: 0.02, factor: 1.05 }, 'AFS80');
  assert.deepEqual(full, { rawMaterialCode: 'AFS80', addon: 35, addonCurrency: 'USD', clearance: 2, clearancePct: 0.02, factor: 1.05 });
  assert.equal(mapMaterialCostParameter({ code: 'X', factor: 0 }, 'X').factor, 1);
  assert.equal(mapMaterialCostParameter({ code: 'X', addon: 'abc' }, 'X').addon, 0);
  assert.equal(toElandCurrency(' eur '), 'EUR');
  assert.equal(toElandCurrency(''), null);
});

test('scrap rules map kinds, keep percent as a fraction and keep material groups for fixed mass only', () => {
  const [xlpe, bad] = mapScrapRules({
    XLPE: [
      { k: 'fixed_length_m', v: 110, g: [] },
      { k: 'fixed_mass_kg', v: 150, g: ['SC01', ' XL02 ', 'SC02'] },
      { k: 'percent', v: 0.002, g: [] },
      { k: 'per_cut_m', v: 2 },
    ],
    'Odd Rule': [
      { k: 'mystery', v: 1 },
      { k: 'percent', v: 'x' },
      { k: 'percent', v: -1 },
      { k: 'PERCENT', v: '0.01', g: ['AR01'] },
    ],
  });
  assert.equal(xlpe.code, 'OF-XLPE');
  assert.deepEqual(
    xlpe.parts.map((p) => [p.kind, p.value, p.materialGroup, p.sortOrder]),
    [
      ['FIXED_LENGTH_M', 110, [], 0],
      ['FIXED_MASS_KG', 150, ['SC01', 'XL02', 'SC02'], 1],
      ['PERCENT', 0.002, [], 2],
      ['PER_CUT_M', 2, [], 3],
    ]
  );
  assert.equal(bad.code, 'OF-ODD_RULE');
  assert.equal(bad.skipped.length, 3);
  assert.deepEqual(bad.parts.map((p) => [p.kind, p.value, p.materialGroup, p.sortOrder]), [['PERCENT', 0.01, [], 3]]);
  assert.equal(scrapRuleCode('CU_TAPE'), 'OF-CU_TAPE');
});

test('tiers are sorted by minimum metres and invalid rows dropped', () => {
  assert.deepEqual(
    mapVolumeTiers([
      { min: 20000, adj: -0.05 },
      { min: 5000, adj: '-0.02' },
      { min: 'n/a', adj: 1 },
    ]),
    [
      { minMeters: 5000, adjFraction: -0.02 },
      { minMeters: 20000, adjFraction: -0.05 },
    ]
  );
});

test('estimate settings fall back to zero overheads, 0.003 insurance, SELL basis and margin on price', () => {
  assert.deepEqual(mapEstimateSetting(null), {
    mohPct: 0,
    finPct: 0,
    gaPct: 0,
    insuranceRate: 0.003,
    fxBasis: 'SELL',
    marginMode: 'MARGIN_ON_PRICE',
    defaultMarginPct: null,
  });
  const s = mapEstimateSetting({ moh: 0.05, fin: 0.01, ga: 0.02, ins: 0.004, mode: 'markup', margin: 0.12 });
  assert.equal(s.mohPct, 0.05);
  assert.equal(s.insuranceRate, 0.004);
  assert.equal(s.marginMode, 'MARKUP_ON_COST');
  assert.equal(s.defaultMarginPct, 0.12);
});

test('incoterm insurance matches by code, treats EX WORK as an alias and lists unmatched keys', () => {
  const r = mapIncotermInsurance({ EXW: 0, 'EX WORK': 0, FOB: 0, CIF: 1, XYZ: 1 }, ['EXW', 'FOB', 'CIF', 'CPT']);
  assert.deepEqual(
    r.updates.map((u) => [u.elandCode, u.insuranceCharged]),
    [['EXW', false], ['FOB', false], ['CIF', true]]
  );
  assert.deepEqual(r.aliases, [{ oneflowKey: 'EX WORK', elandCode: 'EXW' }]);
  assert.deepEqual(r.unmatched, ['XYZ']);
  assert.deepEqual(r.notInOneflow, ['CPT']);
});

test('FX rows use the SELL rate against LE and skip missing or non-positive rates', () => {
  const rows = mapFxRates({ date: '2026-11-23', USD: { buy: 54.3, sell: 54.4 }, EUR: { buy: 59, sell: 0 }, GBP: { sell: 71.3 } });
  assert.deepEqual(
    rows.map((r) => [r.code, r.fromCurrency, r.toCurrency, r.rate]),
    [['FX-USD-LE', 'USD', 'LE', 54.4], ['FX-GBP-LE', 'GBP', 'LE', 71.3]]
  );
  // C1 (coordinator item 9): the buy side never goes into rate; BUY is refused (the buy rate is stored as buyRate).
  assert.throws(() => mapFxRates({ USD: { buy: 50, sell: 54 } }, 'BUY'), /buyRate/);
  assert.deepEqual(mapFxRates(null), []);
});

test('drum prices apply only when the size resolves to exactly one Eland drum code', () => {
  assert.deepEqual(parseDrumSize('1800X1000X900'), { flange: 1800, barrel: 1000, width: 900 });
  assert.equal(parseDrumSize('big drum'), null);
  const catalog = [
    { code: 'D-A', flange: 1800, barrel: 1000, width: 900 },
    { code: 'D-B', flange: 1400, barrel: 700, width: 900 },
    { code: 'D-C', flange: 1400, barrel: 700, width: 900 },
    { code: 'D-D', flange: 630, barrel: 300, width: 400 },
  ];
  const r = matchDrumPrices(
    [
      { size: '1800X1000X900', price: 100 },
      { size: '1400X700X900', price: 50 },
      { size: '630X300X400', price: 10 },
      { size: '630X300X400', price: 11 },
      { size: '999X1X1', price: 5 },
      { size: 'weird', price: 5 },
    ],
    catalog,
    ['D-A', 'D-B', 'D-C']
  );
  const by = Object.fromEntries(r.map((x) => [x.size, x]));
  assert.equal(by['1800X1000X900'].status, 'MATCHED');
  assert.equal(by['1800X1000X900'].elandCode, 'D-A');
  assert.equal(by['1400X700X900'].status, 'AMBIGUOUS');
  assert.equal(by['630X300X400'].status, 'CONFLICTING_PRICES');
  assert.equal(by['999X1X1'].status, 'UNMATCHED');
  assert.equal(by.weird.status, 'UNPARSEABLE_SIZE');
});
