import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PackingRow } from '../packing/packingDistribution';
import { buildLoadUnits, type DrumMasterFacts, type LineFacts, type PalletFacts } from './loadUnitBuilder';

const drums = new Map<string, DrumMasterFacts>([
  ['EWD1000', { code: 'EWD1000', flangeMm: 1000, outerWidthMm: 860, emptyWeightKg: 135 }],
  ['NOSIZE', { code: 'NOSIZE', flangeMm: null, outerWidthMm: null, emptyWeightKg: null }],
]);
const pallet: PalletFacts = { footprintLengthMm: 1200, footprintWidthMm: 800, footprintApproved: true, emptyWeightKg: 25, ownHeightMm: 144 };
const line = (over: Partial<LineFacts> = {}): LineFacts => ({
  id: 'L1',
  lineNumber: 1,
  cableDescription: 'H07V-K 1x2.5',
  cableCode: 'MAT-1',
  kgPerKm: 30,
  scheduleRows: [{ drumCode: 'EWD1000', noOfDrums: 2, cuttingLengthM: 500 }],
  lagging: new Map(),
  packing: null,
  ...over,
});
const coilRow = (over: Partial<PackingRow> = {}): PackingRow => ({
  packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', code: 'PWD02', label: 'PWD02', pieceLengthM: 500, pieces: 10, lastPieceLengthM: null, piecesPerPallet: 8,
  pallets: 2, fullPallets: 1, lastPalletPieces: 2, piecesPerLayer: 8, loadedHeightFullMm: 300, loadedHeightLastMm: 150, itemEmptyWeightKg: 5, ...over,
});

describe('R13-8A drums as load units', () => {
  it('one unit per drum with a stable id, the Drum Master size and the gross weight (empty drum + cable on it)', () => {
    const r = buildLoadUnits([line()], drums, pallet);
    assert.deepEqual(r.units.map((u) => u.id), ['L1:EWD1000@500#1', 'L1:EWD1000@500#2']);
    const u = r.units[0];
    assert.deepEqual([u.kind, u.lengthMm, u.widthMm, u.heightMm, u.grossWeightKg, u.missing], ['DRUM', 1000, 860, 1000, 150, []]);
    assert.equal(u.display?.cuttingLengthM, 500);
  });
  it('a drum not in the Drum Master has no size or weight, says so, and is placed with the standard size only', () => {
    const r = buildLoadUnits([line({ scheduleRows: [{ drumCode: 'NOSIZE', noOfDrums: 1, cuttingLengthM: 500 }] })], drums, pallet);
    const u = r.units[0];
    assert.deepEqual([u.lengthMm, u.widthMm, u.grossWeightKg], [null, null, null]);
    assert.equal(u.missing.length, 2);
    assert.ok(u.fallback && u.fallback.lengthMm > 0, 'a placing size exists');
  });
  it('a cable with no weight leaves the drum weight unknown and the line is listed', () => {
    const r = buildLoadUnits([line({ kgPerKm: null })], drums, pallet);
    assert.equal(r.units[0].grossWeightKg, null);
    assert.deepEqual(r.linesWithoutWeight, [1]);
    assert.ok(r.units[0].missing.some((m) => /has no weight/.test(m)));
  });
  it('a lagged row uses the lagged size and weight; a missing lagged value is listed', () => {
    const lagging = new Map([['EWD1000@500', { lagged: true, emptyWeightKg: 180, outerDiameterMm: 1100, outerWidthMm: 900, issueMessages: [] }]]);
    const lagged = buildLoadUnits([line({ lagging })], drums, pallet).units[0];
    assert.deepEqual([lagged.lagged, lagged.lengthMm, lagged.widthMm, lagged.grossWeightKg], [true, 1100, 900, 195]);
    const understated = new Map([['EWD1000@500', { lagged: true, emptyWeightKg: 135, outerDiameterMm: 1000, outerWidthMm: 860, issueMessages: ['The lagged weight of drum EWD1000 is not entered.'] }]]);
    const u = buildLoadUnits([line({ lagging: understated })], drums, pallet).units[0];
    assert.ok(u.lagged && u.missing.includes('The lagged weight of drum EWD1000 is not entered.'));
  });
  it('a line with no drums is listed and adds no unit', () => {
    const r = buildLoadUnits([line({ scheduleRows: [] })], drums, pallet);
    assert.deepEqual([r.units.length, r.linesWithoutDrums], [0, [1]]);
    assert.deepEqual(r.notes, ['Line 1: it has no drums or packing yet, so it is not in the containers.'], 'it is also a note, so every plan that leaves the cable out stays PRELIMINARY');
  });
});

describe('R13-8A pallets as load units', () => {
  const packed = (row: PackingRow, extra: PackingRow[] = []) => line({ packing: { rows: [row, ...extra] } });
  it('a line packed in spools gives its pallets (the full ones and the part-loaded last one) and no drums of its schedule', () => {
    const r = buildLoadUnits([packed(coilRow())], drums, pallet);
    assert.deepEqual(r.units.map((u) => [u.id, u.kind]), [['L1:pallet:0:1', 'PALLET'], ['L1:pallet:0:2', 'PALLET']]);
    const [full, last] = r.units;
    assert.deepEqual([full.lengthMm, full.widthMm, full.heightMm], [1200, 800, 300]);
    // 8 pieces x (500 m x 30 kg/km = 15 kg + 5 kg spool) + 25 kg pallet = 185; the last pallet has 2 pieces: 65.
    assert.deepEqual([full.grossWeightKg, last.grossWeightKg, last.heightMm], [185, 65, 150]);
    assert.deepEqual([full.missing, last.missing], [[], []]);
  });
  it('a pending footprint, a missing pallet or spool weight and a missing height are listed on the pallet', () => {
    const r = buildLoadUnits([packed(coilRow({ itemEmptyWeightKg: null, loadedHeightFullMm: null }))], drums, { ...pallet, footprintApproved: false, emptyWeightKg: null });
    const u = r.units[0];
    assert.equal(u.grossWeightKg, null);
    const text = u.missing.join(' | ');
    for (const need of [/footprint is waiting for approval/, /empty weight of the pallet/, /empty weight of the spool or coil PWD02/, /loaded height of the pallet/]) assert.match(text, need);
  });
  it('spools that cannot be counted into pallets, or a pallet with no footprint, are noted and put no unit in the containers', () => {
    const none = buildLoadUnits([packed(coilRow({ pallets: null, piecesPerPallet: null }))], drums, pallet);
    assert.equal(none.units.length, 0);
    assert.match(none.notes.join(' '), /not counted into pallets/);
    const noFootprint = buildLoadUnits([packed(coilRow())], drums, { ...pallet, footprintLengthMm: null });
    assert.equal(noFootprint.units.length, 0);
    assert.match(noFootprint.notes.join(' '), /footprint is not set/);
    assert.deepEqual(none.linesWithoutDrums, [], 'the line is not "without drums": its packing is noted instead');
  });
  it('a hand choice of a spool and a drum gives the pallets and the plan’s drum (from the schedule when it gives no figures)', () => {
    const drumRow: PackingRow = { ...coilRow(), packingKind: 'DRUM', coilType: null, code: 'EWD1000', label: 'Drum EWD1000', pieces: null, pieceLengthM: null, pallets: null, fullPallets: null, lastPalletPieces: null, piecesPerPallet: null };
    const r = buildLoadUnits([packed(coilRow({ pieces: 8, pallets: 1, fullPallets: 1, lastPalletPieces: 0 }), [drumRow])], drums, pallet);
    assert.deepEqual(r.units.map((u) => u.kind), ['PALLET', 'DRUM', 'DRUM']);
  });
  it('Packing on with a plan of drums only: the containers hold the plan\'s drums, not the schedule\'s (a drum chosen by hand wins)', () => {
    const drumsPlus = new Map(drums).set('EWD800', { code: 'EWD800', flangeMm: 800, outerWidthMm: 700, emptyWeightKg: 90 });
    const chosen: PackingRow = { ...coilRow(), packingKind: 'DRUM', coilType: null, code: 'EWD800', label: 'Drum EWD800', pieces: 3, pieceLengthM: 400, pallets: null, fullPallets: null, lastPalletPieces: null, piecesPerPallet: null };
    const r = buildLoadUnits([line({ packing: { rows: [chosen] } })], drumsPlus, pallet);
    assert.deepEqual(r.units.map((u) => [u.kind, u.id]), [['DRUM', 'L1:EWD800@400#1'], ['DRUM', 'L1:EWD800@400#2'], ['DRUM', 'L1:EWD800@400#3']], 'three drums of the plan, none of the schedule\'s EWD1000');
    assert.deepEqual([r.units[0].heightMm, r.units[0].grossWeightKg], [800, 102], 'the size from the Drum Master, 90 kg empty + 400 m x 30 kg/km');
    assert.deepEqual(r.notes, []);
  });
  it('Packing off (no plan): the schedule\'s drums, as before', () => {
    const r = buildLoadUnits([line({ packing: { rows: [] } })], drums, pallet);
    assert.deepEqual(r.units.map((u) => u.id), ['L1:EWD1000@500#1', 'L1:EWD1000@500#2']);
  });
  it('a drum of the plan with no number or length (and none in the schedule) is not placed and is named in the notes', () => {
    const lost: PackingRow = { ...coilRow(), packingKind: 'DRUM', coilType: null, code: 'EWD800', label: 'Drum EWD800', pieces: null, pieceLengthM: null, pallets: null, fullPallets: null, lastPalletPieces: null, piecesPerPallet: null };
    const r = buildLoadUnits([line({ packing: { rows: [lost] } })], drums, pallet);
    assert.equal(r.units.length, 0, 'nothing is guessed');
    assert.match(r.notes.join(' '), /Line 1: the drum EWD800 chosen in the packing has no number or length/);
    assert.deepEqual(r.linesWithoutDrums, [], 'the line is explained by the note, not listed as "without drums"');
  });
  it('drums and pallets of different lines can share a plan', () => {
    const r = buildLoadUnits([line(), packed(coilRow(), []) as LineFacts].map((l, i) => ({ ...l, id: `L${i + 1}`, lineNumber: i + 1 })), drums, pallet);
    assert.equal(r.units.filter((u) => u.kind === 'DRUM').length, 2);
    assert.equal(r.units.filter((u) => u.kind === 'PALLET').length, 2);
  });
});

describe('R13-8A review fix 2: a pallet with no own height is listed', () => {
  it('an approved footprint and known weights are not enough: the pallet\'s own height missing is listed on every pallet', () => {
    const full = buildLoadUnits([line({ packing: { rows: [coilRow()] } })], drums, pallet);
    assert.ok(full.units.filter((u) => u.kind === 'PALLET').every((u) => !u.missing.some((m) => /own height/.test(m))), 'with the height entered nothing about it is listed');
    for (const noHeight of [{ ...pallet, ownHeightMm: undefined }, { ...pallet, ownHeightMm: null }, { ...pallet, ownHeightMm: 0 }]) {
      const r = buildLoadUnits([line({ packing: { rows: [coilRow()] } })], drums, noHeight);
      const pallets = r.units.filter((u) => u.kind === 'PALLET');
      assert.ok(pallets.length > 0);
      assert.ok(pallets.every((u) => u.missing.includes("The pallet's own height is not entered (the load height counts the spools only).")), JSON.stringify(noHeight));
    }
  });
});

