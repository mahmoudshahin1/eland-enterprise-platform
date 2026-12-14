import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertEnglishOnlyText,
  containsArabicScript,
  ENGLISH_ONLY_ERROR_CODE,
  ENGLISH_ONLY_ERROR_STATUS,
  validateEnglishOnlyText,
} from './englishOnlyValidation';

describe('englishOnlyValidation', () => {
  it('detects Arabic-script characters across Unicode blocks', () => {
    const basicArabic = String.fromCodePoint(0x0627, 0x0644, 0x0639, 0x0631, 0x0628, 0x064a, 0x0629);
    const supplementArabic = String.fromCodePoint(0x0750);
    const extendedArabic = String.fromCodePoint(0x08a0);
    const presFormA = String.fromCodePoint(0xfb50);
    const presFormB = String.fromCodePoint(0xfe70);

    assert.equal(containsArabicScript(basicArabic), true);
    assert.equal(containsArabicScript(`Order ref ${basicArabic}`), true);
    assert.equal(containsArabicScript(supplementArabic), true);
    assert.equal(containsArabicScript(extendedArabic), true);
    assert.equal(containsArabicScript(presFormA), true);
    assert.equal(containsArabicScript(presFormB), true);
  });

  it('allows pure English, numbers, symbols, and accented Latin names', () => {
    for (const valid of [
      '',
      'ELAND Cables — CU/XLPE/SWA/PVC 4x95mm2',
      'Joséphine François-Müller',
      '18/30 kV · $14,970/MT · €12.50',
      'Standard Cable Request — awaiting Technical Office review',
    ]) {
      assert.equal(containsArabicScript(valid), false);
      const res = validateEnglishOnlyText(valid, 'Reason');
      assert.deepEqual(res, { ok: true, value: valid });
      assert.equal(assertEnglishOnlyText(valid, 'Reason'), valid);
    }
  });

  it('returns status 422 and English message without translating Arabic input', () => {
    const sample = `Test ${String.fromCodePoint(0x0643, 0x0627, 0x0628, 0x0644)}`;
    const res = validateEnglishOnlyText(sample, 'Rejection reason');
    assert.equal(res.ok, false);
    if (res.ok === false) {
      assert.equal(res.status, 422);
      assert.equal(res.status, ENGLISH_ONLY_ERROR_STATUS);
      assert.equal(res.code, ENGLISH_ONLY_ERROR_CODE);
      assert.equal(res.field, 'Rejection reason');
      assert.match(res.message, /English-only input is required/i);
      assert.equal(containsArabicScript(res.message), false);
    }

    assert.throws(
      () => assertEnglishOnlyText(sample, 'Cancellation reason'),
      (err: unknown) => {
        const e = err as { status?: number; statusCode?: number; code?: string; message?: string; details?: { field?: string } };
        return (
          e.status === 422 &&
          e.statusCode === 422 &&
          e.code === 'VALIDATION_FAILED' &&
          e.details?.field === 'Cancellation reason' &&
          Boolean(e.message && !containsArabicScript(e.message) && e.message.includes('Cancellation reason'))
        );
      }
    );
  });
});
