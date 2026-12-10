import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { explainCostWarnings } from './CostSheetBreakdownView';

describe('rc8 costing warnings are explained once, with the fix', () => {
  it('drops the duplicate "assumed drum plan" messages and explains missing drum prices', () => {
    const out = explainCostWarnings(true, [
      'Drum plan is assumed (no Technical Office drum plan on this line).',
      'Drum plan was assumed (no Technical Office drum plan on this line).',
      'No drum price for EWD800-9; packing was treated as 0.',
      'No drum price for EWD800-9; packing was treated as 0.',
    ]);
    assert.equal(out.length, 2);
    assert.match(out[0].text, /Drum plan assumed/);
    assert.match(out[1].text, /EWD800-9/);
    assert.match(out[1].fix || '', /Drum Master/);
  });
});
