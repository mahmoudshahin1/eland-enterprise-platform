import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validatePackingItem, validatePackingRule, validatePalletSetting } from './packingInputValidation';

const coilRule = { packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', itemCode: 'PWD02', sizeLabel: '1x2.5', pieceLengthM: 500, piecesPerPallet: 48 };

describe('R13-7A packing rule entry', () => {
  it('saves a coil rule and a drum rule', () => {
    assert.equal(validatePackingRule(coilRule).ok, true);
    assert.equal(validatePackingRule({ packingKind: 'DRUM', drumCode: 'D-100', family: 'NYY' }).ok, true);
  });
  it('a coil packing without its coil type is refused', () => {
    const r = validatePackingRule({ ...coilRule, coilType: undefined });
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.errors.includes('A coil packing needs its coil type.'));
  });
  it('a coil packing needs its spool or coil code and its piece length; it has no drum code', () => {
    assert.equal(validatePackingRule({ ...coilRule, itemCode: undefined }).ok, false);
    assert.equal(validatePackingRule({ ...coilRule, pieceLengthM: undefined }).ok, false);
    assert.equal(validatePackingRule({ ...coilRule, drumCode: 'D1' }).ok, false);
  });
  it('a drum packing needs its drum code and has no coil type', () => {
    assert.equal(validatePackingRule({ packingKind: 'DRUM', family: 'NYY' }).ok, false);
    assert.equal(validatePackingRule({ packingKind: 'DRUM', drumCode: 'D1', coilType: 'AIR_COIL', family: 'NYY' }).ok, false);
  });
  it('refuses an unknown coil type, a bad size, a fractional pieces count and reversed ranges', () => {
    assert.equal(validatePackingRule({ ...coilRule, coilType: 'METAL_SPOOL' }).ok, false);
    assert.equal(validatePackingRule({ ...coilRule, sizeLabel: '2.5' }).ok, false);
    assert.equal(validatePackingRule({ ...coilRule, piecesPerPallet: 4.5 }).ok, false);
    assert.equal(validatePackingRule({ ...coilRule, sizeLabel: undefined, minConductorSizeMm2: 50, maxConductorSizeMm2: 10 }).ok, false);
  });
  it('a rule must say which cable it is for', () => {
    assert.equal(validatePackingRule({ ...coilRule, sizeLabel: undefined }).ok, false);
  });
});

describe('R13-7A packing item entry', () => {
  it('saves a spool and an air coil; the empty weight may stay empty', () => {
    assert.equal(validatePackingItem({ code: 'PWD09', itemType: 'PLYWOOD_SPOOL', outerDiameterMm: 300, barrelMm: 145, heightMm: 110 }).ok, true);
    const air = validatePackingItem({ code: 'AIR-230x40', itemType: 'AIR_COIL', outerDiameterMm: 230, heightMm: 40 });
    assert.ok(air.ok && air.value.emptyWeightKg === null);
  });
  it('refuses an air coil with a barrel, a barrel as big as the outer diameter, and a missing size', () => {
    assert.equal(validatePackingItem({ code: 'AIR-1', itemType: 'AIR_COIL', outerDiameterMm: 230, barrelMm: 100, heightMm: 40 }).ok, false);
    assert.equal(validatePackingItem({ code: 'PWD', itemType: 'PLYWOOD_SPOOL', outerDiameterMm: 300, barrelMm: 300, heightMm: 110 }).ok, false);
    assert.equal(validatePackingItem({ code: 'PWD', itemType: 'PLYWOOD_SPOOL', heightMm: 110 }).ok, false);
    assert.equal(validatePackingItem({ code: 'X', itemType: 'WOOD', outerDiameterMm: 1, heightMm: 1 }).ok, false);
  });
});

describe('R13-7A pallet setting entry', () => {
  it('saves a setting with the footprint pending; height and weight may stay empty', () => {
    const r = validatePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800 });
    assert.ok(r.ok && r.value.footprintStatus === 'PENDING_APPROVAL' && r.value.ownHeightMm === null && r.value.emptyWeightKg === null);
  });
  it('a footprint cannot be approved without its length and width, and needs both or neither', () => {
    assert.equal(validatePalletSetting({ maxStackHeightMm: 1000, footprintStatus: 'APPROVED' }).ok, false);
    assert.equal(validatePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200 }).ok, false);
    assert.equal(validatePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, footprintStatus: 'APPROVED' }).ok, true);
  });
  it('refuses a missing or non-positive stack height', () => {
    assert.equal(validatePalletSetting({}).ok, false);
    assert.equal(validatePalletSetting({ maxStackHeightMm: 0 }).ok, false);
  });
});

describe('R13-7A the packing alarm Costing records (from the resolved plan, never the stored columns)', () => {
  it('any coil row records "the chosen packing has no price": a coil-only plan, and a hand choice of a drum then a spool', async () => {
    const { costingPackingAlarmCodes } = await import('./packingAlarms');
    const { ALARM_PACKING_NOT_PRICED, isPricingAlarmApprovalRequired, isPricingAlarmHardBlock, pricingAlarmLabel } = await import('../pricingAlarms');
    assert.deepEqual(costingPackingAlarmCodes({ rows: [{ packingKind: 'COIL' }] }), ['PACKING_NOT_PRICED']);
    assert.deepEqual(costingPackingAlarmCodes({ rows: [{ packingKind: 'DRUM' }, { packingKind: 'COIL' }] }), ['PACKING_NOT_PRICED'], 'the first row is a drum, the second a spool');
    assert.deepEqual(costingPackingAlarmCodes({ rows: [{ packingKind: 'COIL' }, { packingKind: 'DRUM' }] }), ['PACKING_NOT_PRICED']);
    assert.equal(ALARM_PACKING_NOT_PRICED, 'PACKING_NOT_PRICED', 'the two vocabularies agree');
    assert.equal(isPricingAlarmHardBlock(ALARM_PACKING_NOT_PRICED), false, 'it never blocks');
    assert.equal(isPricingAlarmApprovalRequired(ALARM_PACKING_NOT_PRICED), false, 'it needs no approval');
    assert.match(pricingAlarmLabel(ALARM_PACKING_NOT_PRICED), /no price/);
  });
  it('drums only, no rows, Packing off (no plan) and nothing at all record none', async () => {
    const { costingPackingAlarmCodes } = await import('./packingAlarms');
    assert.deepEqual(costingPackingAlarmCodes({ rows: [{ packingKind: 'DRUM' }] }), []);
    assert.deepEqual(costingPackingAlarmCodes({ rows: [] }), []);
    assert.deepEqual(costingPackingAlarmCodes(null), []);
    assert.deepEqual(costingPackingAlarmCodes(undefined), []);
  });
});
