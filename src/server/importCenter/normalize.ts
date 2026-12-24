// Import Center (generic import framework): cell value normalization.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 3.
//
// These are the only place raw cell values become canonical strings. Nothing else in the
// pipeline should re-derive a code, decimal, date or boolean from a raw cell.

export type CellValue = string | number | boolean | Date | null;

/**
 * Codes (material numbers, drum codes, component numbers, ...) must survive the round trip
 * through a spreadsheet library unchanged: a number like 10000001 must not become "10000001.0",
 * and a text code with leading zeros like "00123" must not lose them (it was read as text, so
 * it arrives here as a string already and is returned as-is).
 */
export function normalizeCode(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    // Integer-valued numeric codes (the overwhelmingly common case for C2 material/drum codes)
    // must not grow a trailing ".0"; a genuinely fractional code is not expected here, but is
    // still rendered losslessly rather than silently truncated.
    return Number.isInteger(v) ? String(v) : String(v);
  }
  if (v instanceof Date) return v.toISOString();
  const trimmed = String(v).trim();
  return trimmed.length ? trimmed : null;
}

/**
 * Returns a canonical decimal string with no trailing zeros and no floating-point noise
 * (76.90000000000001 -> "76.9"). Full precision is kept up to 10 significant decimal places,
 * which is far beyond what any C2 measurement needs but avoids rounding away a real value.
 */
export function normalizeDecimal(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  let n: number;
  if (typeof v === 'number') {
    n = v;
  } else if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed.length) return null;
    n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
  } else {
    return null;
  }
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 1e10) / 1e10;
  // Avoid exponential notation and strip trailing zeros / a trailing decimal point.
  let s = rounded.toFixed(10);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s.length ? s : '0';
}

export interface DateNormalizationResult {
  value: string | null;
  issue?: 'INVALID_DATE';
}

const EXCEL_EPOCH_UTC_MS = Date.UTC(1899, 11, 30); // Excel's 1900 date system, serial day 0.
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Accepts an ISO date string, a JS Date, or an Excel 1900-system serial number, and returns an
 * ISO calendar date (YYYY-MM-DD). Anything else (blank, unparsable text) returns { value: null,
 * issue: 'INVALID_DATE' } -- it is never coerced into the string "Invalid Date".
 */
export function normalizeDate(v: CellValue): DateNormalizationResult {
  if (v === null || v === undefined) return { value: null };
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { value: null, issue: 'INVALID_DATE' };
    return { value: v.toISOString().slice(0, 10) };
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { value: null, issue: 'INVALID_DATE' };
    const ms = EXCEL_EPOCH_UTC_MS + v * MS_PER_DAY;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return { value: null, issue: 'INVALID_DATE' };
    return { value: d.toISOString().slice(0, 10) };
  }
  const trimmed = String(v).trim();
  if (!trimmed.length) return { value: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) return { value: null, issue: 'INVALID_DATE' };
    return { value: trimmed };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return { value: null, issue: 'INVALID_DATE' };
  return { value: parsed.toISOString().slice(0, 10) };
}

const DEFAULT_TRUTHY = ['yes', 'y', 'true', '1', 'x'];

export function normalizeBoolean(v: CellValue, truthy: string[] = DEFAULT_TRUTHY): boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const trimmed = String(v).trim().toLowerCase();
  if (!trimmed.length) return null;
  return truthy.map((t) => t.toLowerCase()).includes(trimmed);
}
