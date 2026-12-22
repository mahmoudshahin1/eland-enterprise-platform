import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packingDrumPricing, packingDrumPricingRows } from './packingCosting';

const schedule = [
  { drumCode: 'D18', numberOfDrums: 2, cuttingLengthM: 500, standardProductionLengthM: 520 },
  { drumCode: 'D14', numberOfDrums: 1, cuttingLengthM: 300 },
];

describe('R13-7A the drums Costing prices on a line packed in spools or coils', () => {
  it('a plan of coils only has no drum to price', () => {
    assert.deepEqual(packingDrumPricingRows([], schedule), []);
  });
  it('a drum row of the plan takes the drum schedule\'s count and length when it gives none; its standard length stays', () => {
    assert.deepEqual(packingDrumPricingRows([{ drumCode: 'D18', pieces: null, pieceLengthM: null }], schedule), [{ drumCode: 'D18', numberOfDrums: 2, cuttingLengthM: 500, standardProductionLengthM: 520 }]);
  });
  it('a drum row that states its own count and length is priced as stated', () => {
    assert.deepEqual(packingDrumPricingRows([{ drumCode: 'D18', pieces: 1, pieceLengthM: 1000 }], schedule), [{ drumCode: 'D18', numberOfDrums: 1, cuttingLengthM: 1000, standardProductionLengthM: 520 }]);
  });
  it('a drum the schedule does not have and the plan gives no figures for is left out: nothing is guessed', () => {
    assert.deepEqual(packingDrumPricingRows([{ drumCode: 'D99', pieces: null, pieceLengthM: null }], schedule), []);
    assert.deepEqual(packingDrumPricingRows([{ drumCode: 'D99', pieces: 2, pieceLengthM: 400 }], schedule), [{ drumCode: 'D99', numberOfDrums: 2, cuttingLengthM: 400, standardProductionLengthM: null }]);
  });
  it('a drum row that cannot be priced is named in skipped (so Costing records an alarm), the others are priced', () => {
    const r = packingDrumPricing([{ drumCode: 'D99', pieces: null, pieceLengthM: null }, { drumCode: 'D18', pieces: null, pieceLengthM: null }], schedule);
    assert.deepEqual(r.skipped, ['D99']);
    assert.deepEqual(r.rows.map((x) => x.drumCode), ['D18']);
    assert.deepEqual(packingDrumPricing([], schedule), { rows: [], skipped: [] });
  });
});

