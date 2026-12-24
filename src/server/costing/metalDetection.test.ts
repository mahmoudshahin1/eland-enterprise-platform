/**
 * Rule 12 (R13-0): metalOf() already detects CR-prefixed/AR-prefixed raw-material codes as Copper/Aluminium metal
 * lines, on top of the explicit metalType/pricingCategory fields and the description-based fallback. No code
 * change — tests only, confirming the existing behavior and guarding it against regression.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { metalOf } from './costSheetInputRepository';

test('metalOf: explicit metalType wins', () => {
  assert.equal(metalOf({ metalType: 'COPPER', pricingCategory: '', code: 'XYZ-1', description: 'anything' }), 'CU');
  assert.equal(metalOf({ metalType: 'ALUMINIUM', pricingCategory: '', code: 'XYZ-2', description: 'anything' }), 'AL');
});

test('metalOf: explicit pricingCategory wins', () => {
  assert.equal(metalOf({ metalType: '', pricingCategory: 'MARKET_METAL_COPPER', code: 'XYZ-3' }), 'CU');
  assert.equal(metalOf({ metalType: '', pricingCategory: 'MARKET_METAL_ALUMINIUM', code: 'XYZ-4' }), 'AL');
});

test('metalOf: CR* code prefix detects Copper', () => {
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'CR1001', description: 'Copper rod 8mm' }), 'CU');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'cr2002' }), 'CU');
});

test('metalOf: AR* code prefix detects Aluminium', () => {
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'AR1001', description: 'Aluminium rod 8mm' }), 'AL');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'ar9009' }), 'AL');
});

test('metalOf: description fallback for copper/aluminium rod, wire, conductor', () => {
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'X-1', description: 'Copper wire 2.5mm' }), 'CU');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'X-2', description: 'copper conductor strand' }), 'CU');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'X-3', description: 'Aluminum conductor' }), 'AL');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'X-4', description: 'Aluminium Rod' }), 'AL');
});

test('metalOf: a non-metal raw material (negative) is never classified as a metal', () => {
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'XLPE-100', description: 'XLPE insulation compound' }), '');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'PVC-200', description: 'PVC sheath compound' }), '');
  // A code that merely starts with the letter C or A, but not the CR*/AR* prefix, is not a metal.
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: 'CA-500', description: 'Cable armour tape' }), '');
  assert.equal(metalOf({ metalType: '', pricingCategory: '', code: '', description: '' }), '');
});
