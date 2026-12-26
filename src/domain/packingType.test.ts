import assert from 'node:assert/strict';
import { it } from 'node:test';
import { drumSizeText, packingTypeOf } from './packingType';

it('packing type and size come from the Drum Master, or are said to be missing', () => {
  const of = (drumCode: string, drumType: string | null = null, description: string | null = null) => packingTypeOf({ drumCode, drumType, description });
  assert.deepEqual([of('EWD630'), of('X1', 'Wood Reel 220'), of('X1', 'Wooden', 'Fumigated ISPM15'), of('ESD10'), of('X1', 'Steel Reel 160'), of('X1', 'Small'), of('PL5')], ['Wooden', 'Wooden', 'Wooden Fumigated', 'Steel', 'Steel', null, null]);
  assert.equal(drumSizeText({ flange: '1800', barrel: 1000, width: 1280.4 }), '1800 x 1000 x 1280');
  assert.deepEqual([drumSizeText({ flange: 1800, barrel: null, width: 1280 }), drumSizeText(null)], ['Not entered', 'Not entered']);
});
