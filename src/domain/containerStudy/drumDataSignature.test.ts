import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drumDataSignature, type DrumDataRow } from './drumDataSignature';

const row = (over: Partial<DrumDataRow> = {}): DrumDataRow => ({
  drumCode: 'EWD1000', flange: 1000, outerWidth: 860, emptyDrumNetWeightKg: 135, laggedEmptyDrumNetWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null, ...over,
});

describe('R13-8A drum data signature (what makes a saved container plan out of date when the Drum Master changes)', () => {
  it('is the same for the same values, whatever the order of the codes or the rows, and a code repeated', () => {
    const a = drumDataSignature(['EWD1000', 'EWD800'], [row(), row({ drumCode: 'EWD800', flange: 800 })]);
    const b = drumDataSignature(['EWD800', 'EWD1000', 'EWD800'], [row({ drumCode: 'EWD800', flange: 800 }), row()]);
    assert.equal(a, b);
  });
  it('changes when the empty weight, the flange or the width of a used drum changes (decimals as numbers: 135 and "135.00" are the same)', () => {
    const base = drumDataSignature(['EWD1000'], [row()]);
    assert.equal(drumDataSignature(['EWD1000'], [row({ emptyDrumNetWeightKg: '135.00' })]), base);
    for (const change of [{ emptyDrumNetWeightKg: 140 }, { flange: 1050 }, { outerWidth: 900 }]) {
      assert.notEqual(drumDataSignature(['EWD1000'], [row(change)]), base, JSON.stringify(change));
    }
  });
  it('the lagged values count only for a drum that is lagged now: changed while lagging is off they change nothing, changed while it is on they do', () => {
    const lagged = new Set(['EWD1000']);
    const off = drumDataSignature(['EWD1000'], [row()]);
    const on = drumDataSignature(['EWD1000'], [row()], lagged);
    assert.notEqual(on, off, 'turning lagging on is itself a change of what the plan reads');
    for (const change of [{ laggedEmptyDrumNetWeightKg: 20 }, { laggedOuterDiameterMm: 1100 }, { laggedOuterWidthMm: 920 }]) {
      assert.equal(drumDataSignature(['EWD1000'], [row(change)]), off, `lagging off: ${JSON.stringify(change)} changes nothing`);
      assert.notEqual(drumDataSignature(['EWD1000'], [row(change)], lagged), on, `lagging on: ${JSON.stringify(change)} is a change`);
    }
  });
  it('does not change for a drum the quotation does not use', () => {
    const base = drumDataSignature(['EWD1000'], [row()]);
    assert.equal(drumDataSignature(['EWD1000'], [row(), row({ drumCode: 'OTHER', emptyDrumNetWeightKg: 999 })]), base);
  });
  it('a used drum that is not in the Drum Master is "missing", and adding it later changes the signature', () => {
    const missing = drumDataSignature(['EWD1000', 'NEW'], [row()]);
    assert.match(missing, /NEW\|missing/);
    assert.notEqual(drumDataSignature(['EWD1000', 'NEW'], [row(), row({ drumCode: 'NEW' })]), missing);
  });
  it('an empty value and a number that cannot be read are the same "not entered"', () => {
    assert.equal(drumDataSignature(['EWD1000'], [row({ laggedEmptyDrumNetWeightKg: undefined })]), drumDataSignature(['EWD1000'], [row({ laggedEmptyDrumNetWeightKg: 'abc' })]));
  });
});
