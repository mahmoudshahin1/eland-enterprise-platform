import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PACKING_ALARM } from './packingAlarms';
import { distributePacking, manualPackingPlan, piecesPerLayer } from './packingDistribution';
import { readSheetRows, SHEET_PALLET, sheetRules } from './packingSheetTestRules';
import type { PackingCable, PackingRule, PalletSettingView } from './packingTypes';

const cable: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: null, cores: '1', conductorSize: '2.5', weightKgPerKm: 30 };
const codes = (p: { alarms: Array<{ code: string }> }) => p.alarms.map((a) => a.code);

describe('R13-7A automatic distribution (positive)', () => {
  const rules = sheetRules();
  it('5000 m of 1x2.5 cut at 500 m is 10 plywood spools PWD02 on 1 pallet', () => {
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, rules, SHEET_PALLET);
    assert.equal(plan.rows.length, 1);
    const row = plan.rows[0];
    assert.equal(row.code, 'PWD02');
    assert.equal(row.coilType, 'PLYWOOD_SPOOL');
    assert.equal(row.pieces, 10);
    assert.equal(row.piecesPerPallet, 48);
    assert.equal(row.pallets, 1);
    assert.equal(row.fullPallets, 0);
    assert.equal(row.lastPalletPieces, 10);
    assert.equal(row.loadedHeightFullMm, null, 'no full pallet, so none is measured');
    assert.equal(row.loadedHeightLastMm, 2 * 150, '10 pieces: 2 layers of 8 and 2');
    assert.equal(plan.totalPieces, 10);
    assert.equal(plan.totalPallets, 1);
  });
  it('1x2.5 cut at 100 m is the carton spool CSP03 at 210 a pallet (the first 100 m row in sheet order, not the air coil)', () => {
    const plan = distributePacking({ totalLengthM: 21000, cuttingLengthM: 100, cable }, rules, SHEET_PALLET);
    assert.equal(plan.rows[0].code, 'CSP03');
    assert.equal(plan.rows[0].pieces, 210);
    assert.equal(plan.rows[0].piecesPerPallet, 210);
    assert.equal(plan.rows[0].pallets, 1);
    assert.equal(plan.rows[0].lastPalletPieces, 0);
  });
  it('a cutting length that is not listed uses the longest listed piece length that divides it exactly', () => {
    const plan = distributePacking({ totalLengthM: 3000, cuttingLengthM: 300, cable }, rules, SHEET_PALLET);
    assert.equal(plan.rows[0].pieceLengthM, 100);
    assert.equal(plan.rows[0].code, 'CSP03');
    assert.equal(plan.rows[0].pieces, 30);
    const plan1000 = distributePacking({ totalLengthM: 5000, cuttingLengthM: 1000, cable }, rules, SHEET_PALLET);
    assert.equal(plan1000.rows[0].pieceLengthM, 500);
    assert.equal(plan1000.rows[0].pieces, 10);
  });
  it('shows the last, partly loaded pallet', () => {
    const plan = distributePacking({ totalLengthM: 30000, cuttingLengthM: 500, cable }, rules, SHEET_PALLET);
    const row = plan.rows[0];
    assert.equal(row.pieces, 60);
    assert.equal(row.pallets, 2);
    assert.equal(row.fullPallets, 1);
    assert.equal(row.lastPalletPieces, 12);
    assert.equal(row.loadedHeightFullMm, 6 * 150);
    assert.equal(row.loadedHeightLastMm, 2 * 150);
  });
  it('keeps a shorter last piece and says so; the ordered length is never changed', () => {
    const plan = distributePacking({ totalLengthM: 5200, cuttingLengthM: 500, cable }, rules, SHEET_PALLET);
    assert.equal(plan.rows[0].pieces, 11);
    assert.equal(plan.rows[0].lastPieceLengthM, 200);
    assert.ok(codes(plan).includes(PACKING_ALARM.LAST_PIECE_SHORT));
  });
  it('lists the weights it knows and marks the total incomplete while the empty weights are missing', () => {
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, rules, SHEET_PALLET);
    assert.equal(plan.cableWeightKg, 150);
    assert.equal(plan.weightComplete, false);
    assert.ok(codes(plan).includes(PACKING_ALARM.ITEM_WEIGHT_MISSING));
    assert.ok(codes(plan).includes(PACKING_ALARM.PALLET_WEIGHT_MISSING));
    assert.ok(codes(plan).includes(PACKING_ALARM.PALLET_HEIGHT_MISSING));
  });
  it('adds the cable, packing and pallet weights when they are all entered', () => {
    const full = sheetRules({ PWD02: 2 });
    const pallet: PalletSettingView = { ...SHEET_PALLET, emptyWeightKg: 20, ownHeightMm: 100 };
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, full, pallet);
    assert.equal(plan.cableWeightKg, 150);
    assert.equal(plan.packingWeightKg, 20);
    assert.equal(plan.palletWeightKg, 20);
    assert.equal(plan.totalWeightKg, 190);
    assert.equal(plan.weightComplete, true);
    assert.equal(plan.rows[0].loadedHeightLastMm, 2 * 150 + 100, 'the one pallet holds 10 pieces: 2 layers, and the pallet\'s own height is added');
  });
});

describe('R13-7A automatic distribution (negative)', () => {
  const rules = sheetRules();
  it('a cutting length that fits no listed piece length gives no result and an alarm, and changes nothing', () => {
    const plan = distributePacking({ totalLengthM: 1500, cuttingLengthM: 150, cable }, rules, SHEET_PALLET);
    assert.equal(plan.rows.length, 0);
    assert.equal(plan.totalPieces, null);
    assert.deepEqual(codes(plan), [PACKING_ALARM.NO_PIECE_LENGTH]);
  });
  it('a cable with no rule gives no result and the alarm "No packing rule for this cable size"', () => {
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable: { ...cable, conductorSize: '300' } }, rules, SHEET_PALLET);
    assert.equal(plan.rows.length, 0);
    assert.equal(plan.alarms[0].message, 'No packing rule for this cable size');
  });
  it('no cutting length is an alarm, not a guess', () => {
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: null, cable }, rules, SHEET_PALLET);
    assert.equal(plan.rows.length, 0);
    assert.deepEqual(codes(plan), [PACKING_ALARM.NO_CUTTING_LENGTH]);
  });
  it('a missing cable weight is an alarm and an incomplete total, never a refusal', () => {
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable: { ...cable, weightKgPerKm: null } }, rules, SHEET_PALLET);
    assert.equal(plan.rows.length, 1);
    assert.equal(plan.refusals.length, 0);
    assert.ok(codes(plan).includes(PACKING_ALARM.CABLE_WEIGHT_MISSING));
    assert.equal(plan.cableWeightKg, null);
  });
  it('a loaded pallet over the 1 m limit is a notice, and the pallet height is counted in it', () => {
    const tall = readSheetRows()
      .map((r, i) => ({ r, i }))
      .find(({ r }) => Math.ceil(r.piecesPerPallet / ((1200 / r.outerDiameterMm | 0) * (800 / r.outerDiameterMm | 0))) * r.heightMm === 1000);
    assert.ok(tall, 'the sheet has a row whose layers reach exactly 1000 mm before the pallet');
    const ruleAll = sheetRules();
    const rule: PackingRule = { ...ruleAll[tall.i], sourceTable: null, sizeLabel: tall.r.size, construction: null };
    const without = distributePacking({ totalLengthM: tall.r.pieceLengthM * tall.r.piecesPerPallet, cuttingLengthM: tall.r.pieceLengthM, cable: { ...cable, cores: tall.r.size.split('x')[0], conductorSize: tall.r.size.split('x')[1] } }, [rule], SHEET_PALLET);
    assert.ok(!codes(without).includes(PACKING_ALARM.PALLET_OVER_HEIGHT));
    const withPallet = distributePacking({ totalLengthM: tall.r.pieceLengthM * tall.r.piecesPerPallet, cuttingLengthM: tall.r.pieceLengthM, cable: { ...cable, cores: tall.r.size.split('x')[0], conductorSize: tall.r.size.split('x')[1] } }, [rule], { ...SHEET_PALLET, ownHeightMm: 150 });
    assert.ok(codes(withPallet).includes(PACKING_ALARM.PALLET_OVER_HEIGHT));
    assert.equal(withPallet.rows[0].loadedHeightFullMm, 1150);
  });
  it('a pallet that would carry more than its known payload is refused', () => {
    const plan = distributePacking({ totalLengthM: 30000, cuttingLengthM: 500, cable }, rules, { ...SHEET_PALLET, maxPayloadKg: 100 });
    assert.equal(plan.refusals.length, 1);
    assert.match(plan.refusals[0], /PWD02/);
    const ok = distributePacking({ totalLengthM: 30000, cuttingLengthM: 500, cable }, rules, { ...SHEET_PALLET, maxPayloadKg: 5000 });
    assert.equal(ok.refusals.length, 0);
  });
  it('a plan resting on a pending footprint is never final; it can be final only on an approved footprint with nothing open', () => {
    const weights = sheetRules({ PWD02: 2 });
    const approved: PalletSettingView = { ...SHEET_PALLET, footprintStatus: 'APPROVED', emptyWeightKg: 20, ownHeightMm: 100 };
    const pending = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, weights, { ...approved, footprintStatus: 'PENDING_APPROVAL' });
    assert.equal(pending.finality, 'PROVISIONAL');
    assert.ok(codes(pending).includes(PACKING_ALARM.FOOTPRINT_PENDING));
    const final = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, weights, approved);
    assert.equal(final.finality, 'FINAL');
    const open = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, sheetRules(), approved);
    assert.equal(open.finality, 'PROVISIONAL');
  });
  it('without a footprint, layers and height are not worked out and an alarm says why', () => {
    const plan = distributePacking({ totalLengthM: 5000, cuttingLengthM: 500, cable }, rules, { ...SHEET_PALLET, footprintLengthMm: null, footprintWidthMm: null });
    assert.equal(plan.rows[0].loadedHeightFullMm, null);
    assert.ok(codes(plan).includes(PACKING_ALARM.FOOTPRINT_MISSING));
  });
});

describe('R13-7A pieces per layer', () => {
  it('works from the footprint and the piece diameter, and is null when either is missing', () => {
    assert.equal(piecesPerLayer(SHEET_PALLET, 152), 35);
    assert.equal(piecesPerLayer(SHEET_PALLET, 300), 8);
    assert.equal(piecesPerLayer(SHEET_PALLET, 2000), null);
    assert.equal(piecesPerLayer({ ...SHEET_PALLET, footprintWidthMm: null }, 300), null);
  });
  it('44 of the 45 sheet counts fill whole layers on 1200 x 800; the exception is the 2x1 air coil (42 a pallet)', () => {
    const odd = readSheetRows().filter((r) => {
      const per = piecesPerLayer(SHEET_PALLET, r.outerDiameterMm) as number;
      return r.piecesPerPallet % per !== 0;
    });
    assert.deepEqual(odd.map((r) => `${r.size} ${r.packingType} ${r.piecesPerPallet}`), ['2x1 AIR_COIL 42']);
  });
});

describe('R13-7A packing chosen by hand', () => {
  const rules = sheetRules();
  const items = [...new Map(rules.map((r) => [r.item!.code, r.item!])).values()];
  it('can mix spools and a drum on one line; pieces per pallet comes only from a listed rule', () => {
    const plan = manualPackingPlan(
      { totalLengthM: 5200, cuttingLengthM: 500, cable },
      [
        { packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 10 },
        { packingKind: 'DRUM', code: 'D-100', pieceLengthM: 200, pieces: 1 },
      ],
      { rules, items },
      SHEET_PALLET
    );
    assert.equal(plan.source, 'MANUAL');
    assert.equal(plan.rows.length, 2);
    assert.equal(plan.rows[0].piecesPerPallet, 48);
    assert.equal(plan.rows[0].pallets, 1);
    assert.equal(plan.rows[1].packingKind, 'DRUM');
  });
  it('a spool with no listed pieces per pallet is kept, pallets are not counted, and an alarm says so', () => {
    const plan = manualPackingPlan({ totalLengthM: 2400, cuttingLengthM: 300, cable }, [{ packingKind: 'COIL', code: 'PWD01', pieceLengthM: 300, pieces: 8 }], { rules, items }, SHEET_PALLET);
    assert.equal(plan.rows[0].pallets, null);
    assert.ok(codes(plan).includes(PACKING_ALARM.PIECES_PER_PALLET_MISSING));
  });
  it('notes when the packed length differs from the ordered length, without changing the order', () => {
    const plan = manualPackingPlan({ totalLengthM: 5000, cuttingLengthM: 500, cable }, [{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 9 }], { rules, items }, SHEET_PALLET);
    assert.ok(codes(plan).includes(PACKING_ALARM.LENGTH_DIFFERS));
  });
});

describe('R13-7A packing by hand takes pieces per pallet from this cable\'s own rules (review item 1)', () => {
  const rules = sheetRules();
  const items = [...new Map(rules.map((r) => [r.item!.code, r.item!])).values()];
  const c16: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: null, cores: '1', conductorSize: '16', weightKgPerKm: 160 };
  const c4x25: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: 'PVC', cores: '4', conductorSize: '2.5', weightKgPerKm: 150 };
  it('1x16 with plywood spool PWD04 at 100 m is 56 a pallet (its own row), not the 72 of the 1x10 row', () => {
    const plan = manualPackingPlan({ totalLengthM: 5600, cuttingLengthM: 100, cable: c16 }, [{ packingKind: 'COIL', code: 'PWD04', pieceLengthM: 100, pieces: 56 }], { rules, items }, SHEET_PALLET);
    assert.equal(plan.rows[0].piecesPerPallet, 56);
    assert.equal(plan.rows[0].pallets, 1);
    assert.ok(!codes(plan).includes(PACKING_ALARM.PIECES_PER_PALLET_MISSING));
  });
  it('4x2.5 with air coil AIR-400x130 at 100 m is 36 a pallet, not the 42 of the 3x2.5 row', () => {
    const plan = manualPackingPlan({ totalLengthM: 3600, cuttingLengthM: 100, cable: c4x25 }, [{ packingKind: 'COIL', code: 'AIR-400x130', pieceLengthM: 100, pieces: 36 }], { rules, items }, SHEET_PALLET);
    assert.equal(plan.rows[0].piecesPerPallet, 36);
    assert.equal(plan.rows[0].pallets, 1);
  });
  it('a spool that this cable does not list gets no count and the existing alarm, even when another size lists it at that length', () => {
    // PWD04 at 500 m is listed for 1x1.5 (64 a pallet) and not for 1x16.
    const plan = manualPackingPlan({ totalLengthM: 5000, cuttingLengthM: 500, cable: c16 }, [{ packingKind: 'COIL', code: 'PWD04', pieceLengthM: 500, pieces: 10 }], { rules, items }, SHEET_PALLET);
    assert.equal(plan.rows[0].piecesPerPallet, null);
    assert.equal(plan.rows[0].pallets, null);
    assert.ok(codes(plan).includes(PACKING_ALARM.PIECES_PER_PALLET_MISSING));
  });
  it('a cable with no matching rule at all gets no count for any chosen spool', () => {
    const none: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: 'PVC', cores: '3', conductorSize: '240' };
    const plan = manualPackingPlan({ totalLengthM: 500, cuttingLengthM: 500, cable: none }, [{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 1 }], { rules, items }, SHEET_PALLET);
    assert.equal(plan.rows[0].piecesPerPallet, null);
    assert.ok(codes(plan).includes(PACKING_ALARM.PIECES_PER_PALLET_MISSING));
  });
});

describe('R13-7A a hand choice with more than one row compares what it covers with the order (review item 5)', () => {
  const rules = sheetRules();
  const items = [...new Map(rules.map((r) => [r.item!.code, r.item!])).values()];
  const run = (rows: Parameters<typeof manualPackingPlan>[1]) => manualPackingPlan({ totalLengthM: 5000, cuttingLengthM: 500, cable }, rows, { rules, items }, SHEET_PALLET);
  it('8 spools of 500 m and a drum that holds no figures cover 4000 of 5000 m: the notice is raised', () => {
    const plan = run([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 }, { packingKind: 'DRUM', code: 'D-100' }]);
    assert.ok(codes(plan).includes(PACKING_ALARM.LENGTH_DIFFERS));
    assert.equal(plan.rows[0].pieces, 8);
  });
  it('the same spools and a drum that holds the 1000 m left cover the order: no notice', () => {
    const plan = run([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 }, { packingKind: 'DRUM', code: 'D-100', pieceLengthM: 1000, pieces: 1 }]);
    assert.ok(!codes(plan).includes(PACKING_ALARM.LENGTH_DIFFERS));
  });
  it('a drum that holds less than what is left is still a notice', () => {
    const plan = run([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 }, { packingKind: 'DRUM', code: 'D-100', pieceLengthM: 200, pieces: 1 }]);
    assert.ok(codes(plan).includes(PACKING_ALARM.LENGTH_DIFFERS));
  });
  it('with several rows a spool row that gives no pieces is not given the whole order (it would be counted twice)', () => {
    const plan = run([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500 }, { packingKind: 'DRUM', code: 'D-100', pieceLengthM: 1000, pieces: 1 }]);
    assert.equal(plan.rows[0].pieces, null);
  });
  it('a single spool row that gives no pieces still takes the whole order (as before)', () => {
    const plan = run([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500 }]);
    assert.equal(plan.rows[0].pieces, 10);
  });
});

describe('R13-7A the pallet payload is checked on the heaviest pallet that exists (review item 11)', () => {
  const heavy: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: null, cores: '1', conductorSize: '2.5', weightKgPerKm: 30 };
  const payload: PalletSettingView = { ...SHEET_PALLET, maxPayloadKg: 500 };
  const rules = sheetRules({ PWD02: 5 });
  it('two 500 m spools (15 kg of cable and 5 kg of spool each) on a 48-a-pallet rule are 40 kg, under a 500 kg payload: not refused (the old check counted 48)', () => {
    const plan = distributePacking({ totalLengthM: 1000, cuttingLengthM: 500, cable: heavy }, rules, payload);
    assert.deepEqual(plan.refusals, []);
  });
  it('a really full pallet over the payload is still refused', () => {
    const plan = distributePacking({ totalLengthM: 48 * 500, cuttingLengthM: 500, cable: heavy }, rules, payload);
    assert.equal(plan.refusals.length, 1);
    assert.match(plan.refusals[0], /full pallet/);
  });
  it('a part-loaded last pallet that is itself over the payload is refused too', () => {
    const lowPayload: PalletSettingView = { ...SHEET_PALLET, maxPayloadKg: 30 };
    const plan = distributePacking({ totalLengthM: 1000, cuttingLengthM: 500, cable: heavy }, rules, lowPayload);
    assert.equal(plan.refusals.length, 1);
    assert.match(plan.refusals[0], /pallet of 2 pieces/);
  });
});

