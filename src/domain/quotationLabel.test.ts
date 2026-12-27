import assert from 'node:assert/strict';
import { it } from 'node:test';
import { quotationLabel } from './quotationLabel';

it('a quotation says its version once', () => {
  assert.equal(quotationLabel('QUO26-00018', 1), 'QUO26-00018 V1');
  assert.equal(quotationLabel('QUO26-00018-V2', 2), 'QUO26-00018 V2');
});
