import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readLineLaggingState, readQuotationLaggingMode, withLineLaggingState, withQuotationLaggingMode, withoutLaggingState } from './laggingStorage';

describe('R13-7B where the lagging choices are kept', () => {
  it('a quotation is off until it is set on; OFF removes the key and keeps the rest of the metadata', () => {
    assert.equal(readQuotationLaggingMode(undefined), 'OFF');
    assert.equal(readQuotationLaggingMode({ other: 1 }), 'OFF');
    const on = withQuotationLaggingMode({ other: 1 }, 'ON');
    assert.deepEqual(on, { other: 1, laggingMode: 'ON' });
    assert.equal(readQuotationLaggingMode(on), 'ON');
    assert.deepEqual(withQuotationLaggingMode(on, 'OFF'), { other: 1 });
  });
  it('a cable and its drum rows: set, read back, and "inherit everywhere" removes the key; the other payload keys stay', () => {
    const state = { choice: 'OFF' as const, drumChoices: { 'D1@500': 'ON' as const } };
    const payload = withLineLaggingState({ cableSpec: { x: 1 } }, state);
    assert.deepEqual(payload, { cableSpec: { x: 1 }, lagging: { choice: 'OFF', drums: { 'D1@500': 'ON' } } });
    assert.deepEqual(readLineLaggingState(payload), state);
    assert.deepEqual(withLineLaggingState(payload, { choice: 'INHERIT', drumChoices: {} }), { cableSpec: { x: 1 } });
    assert.deepEqual(readLineLaggingState(null), { choice: 'INHERIT', drumChoices: {} });
    assert.deepEqual(readLineLaggingState({ lagging: { choice: 'sideways', drums: 'x' } }), { choice: 'INHERIT', drumChoices: {} });
  });
  it('a customer gets the payload without the lagging state; a payload with none is returned as it is', () => {
    const payload = { cableSpec: { x: 1 }, lagging: { choice: 'ON', drums: {} } };
    assert.deepEqual(withoutLaggingState(payload), { cableSpec: { x: 1 } });
    const plain = { cableSpec: { x: 1 } };
    assert.equal(withoutLaggingState(plain), plain);
    assert.equal(withoutLaggingState(null), null);
  });
});
