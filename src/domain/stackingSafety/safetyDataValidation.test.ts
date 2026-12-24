import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { containerVersionVerifyErrors, drumVersionVerifyErrors, isContainerTypeCode, validateContainerSafetyData, validateDrumSafetyData } from './safetyDataValidation';

describe('R13-7A drum safety data entry', () => {
  it('saves what is entered and leaves the rest empty (nothing is filled in)', () => {
    const r = validateDrumSafetyData({ manufacturer: ' Maker ', maxVerticalLoadKg: '1200', permittedOrientations: ['ON_SIDE'], canBeStackedOn: ['D1', '*'] });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.value.manufacturer, 'Maker');
      assert.equal(r.value.maxVerticalLoadKg, 1200);
      assert.equal(r.value.stackingPermitted, null);
      assert.equal(r.value.maxTiers, null);
      assert.equal(r.value.supportArrangement, null);
    }
  });
  it('refuses a zero, negative or text figure, a fractional tier count and an unknown orientation', () => {
    const r = validateDrumSafetyData({ maxVerticalLoadKg: 0, maxTiers: 2.5, permittedOrientations: ['DIAGONAL'], stackingPermitted: 'maybe' });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.errors.length, 4);
    assert.equal(validateDrumSafetyData({ maxVerticalLoadKg: -5 }).ok, false);
    assert.equal(validateDrumSafetyData({ maxVerticalLoadKg: 'abc' }).ok, false);
  });
  it('refuses a validity that ends before it starts', () => {
    assert.equal(validateDrumSafetyData({ validFrom: '2026-06-01', validTo: '2026-05-01' }).ok, false);
  });
  it('a version needs the manufacturer and the stacking instruction reference to be verified', () => {
    const empty = validateDrumSafetyData({});
    assert.ok(empty.ok && drumVersionVerifyErrors(empty.value).length === 2);
    const full = validateDrumSafetyData({ manufacturer: 'M', stackingInstructionRef: 'DOC-1' });
    assert.ok(full.ok && drumVersionVerifyErrors(full.value).length === 0);
  });
});

describe('R13-7A container safety data entry', () => {
  it('saves what is entered, with its units, and leaves the rest empty', () => {
    const r = validateContainerSafetyData({ payloadKg: 26000, floorUniformLoadUnit: 'KG_PER_M2', floorConcentratedLoadUnit: 'KG_PER_M', sourceRef: 'Spec 1' });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.value.payloadKg, 26000);
      assert.equal(r.value.internalHeightMm, null);
      assert.equal(r.value.floorConcentratedLoadRating, null);
    }
  });
  it('refuses figures that are not positive numbers and units it does not know', () => {
    assert.equal(validateContainerSafetyData({ payloadKg: -1 }).ok, false);
    assert.equal(validateContainerSafetyData({ doorHeightMm: 'tall' }).ok, false);
    assert.equal(validateContainerSafetyData({ floorUniformLoadUnit: 'PSI' }).ok, false);
    assert.equal(validateContainerSafetyData({ floorConcentratedLoadUnit: 'PSI' }).ok, false);
  });
  it('needs the source reference to be verified; the type codes are the four of the container study', () => {
    const none = validateContainerSafetyData({});
    assert.ok(none.ok && containerVersionVerifyErrors(none.value).length === 1);
    assert.ok(['20STD', '40STD', '40HQ', '40OT'].every(isContainerTypeCode));
    assert.equal(isContainerTypeCode('45HC'), false);
  });
});
