/**
 * Targeted Arabic-script input validation for user-facing text entry (Phase 1).
 *
 * Enforces the English-only requirement without silently translating or
 * transliterating input, while preserving Latin characters (including accented
 * Latin names), digits, punctuation, and technical symbols.
 */

export const ENGLISH_ONLY_ERROR_STATUS = 422 as const;
export const ENGLISH_ONLY_ERROR_CODE = 'VALIDATION_FAILED' as const;
export const ENGLISH_ONLY_ERROR_MESSAGE =
  'English-only input is required. Arabic characters are not permitted.';

const ARABIC_UNICODE_BLOCKS: ReadonlyArray<readonly [number, number]> = [
  [0x0600, 0x06ff], // Arabic
  [0x0750, 0x077f], // Arabic Supplement
  [0x08a0, 0x08ff], // Arabic Extended-A
  [0xfb50, 0xfdff], // Arabic Presentation Forms-A
  [0xfe70, 0xfeff], // Arabic Presentation Forms-B
];

export function isArabicCodePoint(cp: number): boolean {
  for (const [start, end] of ARABIC_UNICODE_BLOCKS) {
    if (cp >= start && cp <= end) return true;
  }
  return false;
}

export function containsArabicScript(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const cp = value.codePointAt(i);
    if (cp !== undefined) {
      if (isArabicCodePoint(cp)) return true;
      if (cp > 0xffff) i += 1;
    }
  }
  return false;
}

export interface EnglishOnlyValidationSuccess {
  ok: true;
  value: string;
}

export interface EnglishOnlyValidationFailure {
  ok: false;
  status: typeof ENGLISH_ONLY_ERROR_STATUS;
  code: typeof ENGLISH_ONLY_ERROR_CODE;
  message: string;
  field?: string;
}

export type EnglishOnlyValidationResult =
  | EnglishOnlyValidationSuccess
  | EnglishOnlyValidationFailure;

export function validateEnglishOnlyText(
  value: unknown,
  fieldLabel?: string
): EnglishOnlyValidationResult {
  const str = typeof value === 'string' ? value : value == null ? '' : String(value);
  if (containsArabicScript(str)) {
    const prefix = fieldLabel ? `${fieldLabel}: ` : '';
    return {
      ok: false,
      status: ENGLISH_ONLY_ERROR_STATUS,
      code: ENGLISH_ONLY_ERROR_CODE,
      message: `${prefix}${ENGLISH_ONLY_ERROR_MESSAGE}`,
      ...(fieldLabel ? { field: fieldLabel } : {}),
    };
  }
  return { ok: true, value: str };
}

export type EnglishOnlyValidationError = Error & {
  status: typeof ENGLISH_ONLY_ERROR_STATUS;
  statusCode: typeof ENGLISH_ONLY_ERROR_STATUS;
  code: typeof ENGLISH_ONLY_ERROR_CODE;
  details?: { field: string };
};

export function assertEnglishOnlyText(value: unknown, fieldLabel?: string): string {
  const res = validateEnglishOnlyText(value, fieldLabel);
  if (res.ok === false) {
    const err = new Error(res.message) as EnglishOnlyValidationError;
    err.status = ENGLISH_ONLY_ERROR_STATUS;
    err.statusCode = ENGLISH_ONLY_ERROR_STATUS;
    err.code = ENGLISH_ONLY_ERROR_CODE;
    if (fieldLabel) err.details = { field: fieldLabel };
    throw err;
  }
  return res.value;
}
