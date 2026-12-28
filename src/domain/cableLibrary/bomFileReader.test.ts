import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readBomGrids, type BomGrid } from './bomFileReader';

/** Invented codes and cables. */
const KNOWN = new Set(['CR01', 'VI14', 'PT01', 'VS99', 'WS03', 'A-EC14']);
const A: Array<[string, number, string]> = [['CR01', 60, 'kg'], ['VI14', 10.8, 'kg'], ['VI14', 10.8, 'kg'], ['VI14', 10.8, 'kg'], ['PT01', 1.6, 'kg'], ['A-EC14', 2, 'PCS']];
const EXPECTED = [['CR01', 60, 'kg'], ['VI14', 32.4, 'kg'], ['PT01', 1.6, 'kg'], ['A-EC14', 2, 'pcs']];
const head = (no: string, weight: number | null, diameter = 12.1): unknown[][] => [['Cable Desc:', `Cable of ${no}`], ['Cable Material Number  : ', no], ...(weight === null ? [] : [['Total Cable Weight:', weight]]), ['Cable Diameter :', diameter]];
const lines = (rows: typeof A) => rows.map(([c, q, u]) => [c, q, u] as unknown[]);
const one = (g: BomGrid, known = KNOWN) => {
  const { cables } = readBomGrids([g], known);
  assert.equal(cables.length, 1);
  return cables[0];
};
const bom = (c: ReturnType<typeof one>) => c.lines.map((l) => [l.code, l.quantity, l.uom]);

describe('the C2 BOM file reader', () => {
  it('reads the cable, its figures and its materials, and adds up a repeated material', () => {
    const c = one([...head('10000001', 94), ['Component', 'Quantity', 'Unit'], ...lines(A)]);
    assert.deepEqual([c.materialNumber, c.description, c.weightKgKm, c.diameterMm, c.sumKg, c.status, c.reasons], ['10000001', 'Cable of 10000001', 94, 12.1, 94, 'READ', []]);
    assert.deepEqual(bom(c), EXPECTED);
  });

  it('gives the same materials whatever the column order, the titles, the language or a missing header row', () => {
    const layouts: BomGrid[] = [
      [['ENERGYA'], ...head('10000001', 94), [], ['Unit', 'Qty', 'Item'], ...A.map(([c, q, u]) => [u, q, c])],
      [...head('10000001', 94), ...A.map(([c, q, u], i) => [i + 1, c, 'text', q, u])],
      [['رقم الكابل', '10000001'], ['وزن الكابل', 94], ['القطر', 12.1], ['الكمية', 'الوحدة', 'كود الخامة'], ...A.map(([c, q, u]) => [q, u, c])],
      [...lines(A), ['Material No.', '10000001'], ['Weight kg/km', 94], ['O.D mm', 12.1]],
      [...head('10000001', 94), ...A.map(([c, q, u]) => [`${c} - some material`, q.toFixed(2), u])],
    ];
    for (const g of layouts) {
      const c = one(g);
      assert.deepEqual([c.status, c.diameterMm, bom(c)], ['READ', 12.1, EXPECTED]);
    }
  });

  it('never takes the row numbering, a price or a scrap column for the quantity', () => {
    // 10+20+30+40 = 100, exactly the written weight; the real quantities add up to 60.
    const rows = [['CR01', 40], ['VI14', 12], ['PT01', 5], ['VS99', 3]].map(([c, q], i) => [2.5 + i, c, '10000002', (i + 1) * 10, 'kg', q]);
    const c = one([...rows, ['Total Cable Weight:', null, 100]]);
    assert.deepEqual(c.lines.map((l) => l.quantity), [40, 12, 5, 3]);
    assert.equal(c.status, 'CHECK');
    const priced = one([...head('10000001', 94), ['Item', 'Price', 'Scrap %', 'Quantity', 'Unit'], ...A.map(([x, q, u]) => [x, 94 / A.length, 3, q, u])]);
    assert.deepEqual([priced.status, bom(priced)], ['READ', EXPECTED]);
  });

  it('keeps a code nobody loaded, marked new, with its description; also when no code at all is known', () => {
    const g = [...head('10000001', 94), ['Component', 'Description', 'Quantity', 'Unit'], ...A.map(([c, q, u]) => [c, `${c} words`, q, u])];
    const some = one(g, new Set(['CR01']));
    assert.deepEqual([some.status, bom(some), some.lines.map((l) => l.isNew)], ['READ', EXPECTED, [false, true, true, true]]);
    const none = one(g, new Set());
    assert.deepEqual([bom(none), none.lines.every((l) => l.isNew), none.lines[1].description], [EXPECTED, true, 'VI14 words']);
  });

  it('asks a person when the weight does not agree, and only notes a shortfall of m2 materials', () => {
    assert.equal(one([...head('10000001', 95.9), ...lines(A)]).status, 'READ');
    const off = one([...head('10000001', 98), ...lines(A)]);
    assert.deepEqual([off.status, off.reasons], ['CHECK', ['The kg materials add up to 94, the file says 98.']]);
    assert.equal(off.onlyWeightDiffers, true);
    // With a second figure column and no header, the weight was the only proof of which column it is.
    assert.equal(one([...head('10000001', 98), ...A.map(([c, q, u], i) => [c, q, (i * i + 1) * 7, u])]).onlyWeightDiffers, false);
    const m2 = one([...head('10000001', 105), ...lines([...A, ['WS03', 35, 'm2']])]);
    assert.deepEqual([m2.status, /m2/.test(m2.note ?? '')], ['READ', true]);
  });

  it('asks a person when there is no weight, no unit, or two columns that both fit', () => {
    assert.match(one([...head('10000001', null), ...lines(A)]).reasons.join(), /no cable weight/);
    assert.match(one([...head('10000001', 94), ...A.map(([c, q]) => [c, q])]).reasons.join(), /no unit/);
    assert.match(one([...head('10000001', 94), ...A.map(([c, q, u]) => [c, q, q * 1.01, u])]).reasons.join(), /Two columns/);
  });

  it('keeps the figures of each cable with that cable, over or under its materials, on one sheet or several', () => {
    const over = readBomGrids([[...head('10000001', 94, 12), ...lines(A), [], ...head('10000002', 61.6, 9), ...lines([['CR01', 60, 'kg'], ['PT01', 1.6, 'kg'], ['VS99', 0.01, 'kg']])]], KNOWN).cables;
    const flat = (no: string, rows: typeof A) => rows.map(([c, q, u]) => [no, c, q, u] as unknown[]);
    const under = readBomGrids([[...flat('10000001', A), ['Weight kg/km', 94], ['O.D mm', 12], ...flat('10000002', [['CR01', 60, 'kg'], ['PT01', 1.6, 'kg']]), ['Weight kg/km', 61.6], ['O.D mm', 9]]], KNOWN).cables;
    const sheets = readBomGrids([[...head('10000001', 94, 12), ...lines(A)], [...head('10000002', 61.6, 9), ...lines([['CR01', 60, 'kg'], ['PT01', 1.6, 'kg']])]], KNOWN).cables;
    for (const list of [over, under, sheets]) assert.deepEqual(list.map((c) => [c.materialNumber, c.weightKgKm, c.diameterMm, c.status]), [['10000001', 94, 12, 'READ'], ['10000002', 61.6, 9, 'READ']]);
    assert.deepEqual(over.map((c) => c.description), ['Cable of 10000001', 'Cable of 10000002']);
  });

  it('says why a file gave no cable', () => {
    assert.deepEqual(readBomGrids([[['hello'], [1, 2]]], KNOWN), { cables: [], notes: ['No materials were found.'] });
    assert.match(readBomGrids([lines(A)], KNOWN).notes[0], /8 digits/);
    assert.deepEqual(readBomGrids([[]], KNOWN), { cables: [], notes: [] });
  });
});

describe('A table header is not a cable description', () => {
  it('a "Raw Material Description" column does not give the cable the next header as its name', () => {
    const grid = [
      ['Material Number', 'Raw Material Code', 'Raw Material Description', 'Consumption (kg/km)', 'UOM', 'Stage', 'Notes'],
      ['10009489', 'CR01', 'Copper Rod 8mm', 310.5, 'KG', 'STRANDING', 'Conductor'],
      ['10009489', 'XLPE01', 'XLPE Insulation Compound', 42, 'KG', 'INSULATION', 'Natural'],
      ['10009489', 'LSHF01', 'LSHF Outer Sheath', 88, 'KG', 'SHEATHING', 'Black'],
    ];
    const [cable] = readBomGrids([grid], new Set()).cables;
    assert.equal(cable.lines.length, 3);
    assert.equal(cable.description, null);
  });
});
