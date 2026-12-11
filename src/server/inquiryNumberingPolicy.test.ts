import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSequenceValue } from './numberSequenceService';

test('canonical standard inquiry format is yearly and collision-safe', () => {
  const value = formatSequenceValue('INQ{YY}-{#####}', 'INQ', 1, new Date('2026-12-11T12:00:00Z'));
  assert.equal(value, 'INQ26-00001');
  assert.match(value, /^INQ\d{2}-\d{5}$/);
});
