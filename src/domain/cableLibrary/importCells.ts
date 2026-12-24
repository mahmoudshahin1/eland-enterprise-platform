/**
 * Reading one cell of the cable import workbook (pure). R13-14.1.
 *
 * The workbook's REAL value is read, never the text Excel displays: a consumption of 1234.5 shown as "1,235" is 1234.5. A number typed as
 * text is read only when it can be read one way; "1,234" (1234 or 1.234) is refused, never guessed.
 */

export interface ImportCell {
  /** What the cell holds (null: empty, an Excel error, or a formula with no saved result). */
  value: string | number | boolean | null;
  /** What Excel displays. */
  text: string;
  formulaWithoutValue?: boolean;
  /** An Excel error cell (#N/A, #REF!); `text` names the error. */
  error?: boolean;
  /** A number cell whose format changes what was typed: Excel makes 6/10 a date. */
  format?: 'date' | 'percent';
  /** A number with no format of its own ("General"): Excel shows a long one as 1.23457E+11. */
  general?: boolean;
}

export type CellNumber = { ok: true; value: number | null } | { ok: false; reason: string; ambiguous?: boolean };

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A table cell as an ImportCell: plain strings and numbers (tables written in code and in tests) are accepted as they are. */
export function asImportCell(v: unknown): ImportCell {
  if (v === null || v === undefined) return { value: null, text: '' };
  if (typeof v === 'object' && 'value' in v && 'text' in v) return v as ImportCell;
  const value = typeof v === 'number' || typeof v === 'boolean' ? v : String(v);
  return { value, text: String(v) };
}

/** The number without the binary noise past 15 significant digits (what Excel itself keeps). */
const realNumber = (n: number) => Number(n.toPrecision(15));

/** The cell as text, for the text columns. A material number formatted "000000" keeps its leading zeros. */
export function cellText(raw: unknown): string {
  const cell = asImportCell(raw);
  if (cell.error || cell.formulaWithoutValue || cell.format === 'date' || cell.value === null) return '';
  if (typeof cell.value === 'number') {
    const shown = cell.text.trim();
    if (/^0\d+$/.test(shown) && Number(shown) === cell.value) return shown;
    return String(realNumber(cell.value));
  }
  if (typeof cell.value === 'boolean') return collapse(cell.text);
  return collapse(cell.value);
}

/** Whether nothing at all is in the cell (an error or a formula with no result is something). */
export function isBlankCell(raw: unknown): boolean {
  const cell = asImportCell(raw);
  return !cell.error && !cell.formulaWithoutValue && cell.format !== 'date' && cellText(cell) === '';
}

/** Why this cell cannot be read at all, or null. */
export function cellFault(raw: unknown): string | null {
  const cell = asImportCell(raw);
  if (cell.error) return `the cell holds the Excel error ${cell.text || '#VALUE!'}.`;
  if (cell.formulaWithoutValue) return 'the formula has no saved result. Open the file in Excel, save it and upload it again.';
  if (cell.format === 'date') return `the cell holds a date or a time${cell.text ? ` (shown as ${cell.text})` : ''}. Format the cell as Text and type the value again.`;
  return null;
}

/** An identifier typed as a number is taken only when it is shown as exactly its digits (leading zeros included); anything else is never guessed. */
export function identifierFault(raw: unknown): string | null {
  const cell = asImportCell(raw);
  if (typeof cell.value !== 'number') return null;
  // Excel keeps 15 digits of a number: a longer code has already lost some.
  if (cell.value >= 1e15) return `the code is a number of more than 15 digits, so Excel has already lost some of them. Format the cell as Text and type the code again.`;
  // A long whole number in no format of its own is shown shortened (1.23457E+11) but all its digits are there.
  if (cell.general && Number.isInteger(cell.value) && cell.value >= 1e11) return null;
  const shown = cell.text.trim();
  if (/^\d+$/.test(shown) && Number(shown) === cell.value) return null;
  return `the code is a number shown as "${shown}". Format the cell as Text and type the code as text.`;
}

function parseNumberText(s: string): number | null {
  const sign = s.startsWith('-') ? -1 : 1;
  const body = s.replace(/^[+-]/, '');
  const comma = body.lastIndexOf(',');
  const dot = body.lastIndexOf('.');
  let plain: string | null = null;
  if (comma >= 0 && dot >= 0) {
    // Both marks: the last one is the decimal mark, the other groups thousands.
    if (comma < dot) plain = /^\d{1,3}(,\d{3})+\.\d+$/.test(body) ? body.replace(/,/g, '') : null;
    else plain = /^\d{1,3}(\.\d{3})+,\d+$/.test(body) ? body.replace(/\./g, '').replace(',', '.') : null;
  } else if (comma >= 0) {
    if (body.indexOf(',') !== comma) plain = /^\d{1,3}(,\d{3})+$/.test(body) ? body.replace(/,/g, '') : null;
    else plain = /^\d*,\d+$/.test(body) ? body.replace(',', '.') : null;
  } else {
    plain = /^(\d+|\d*\.\d+)$/.test(body) ? body : null;
  }
  return plain === null ? null : sign * Number(plain);
}

/** The cell as a number, for the number columns. */
export function cellNumber(raw: unknown): CellNumber {
  const cell = asImportCell(raw);
  const fault = cellFault(cell);
  if (fault) return { ok: false, reason: fault };
  if (cell.format === 'percent') return { ok: false, ambiguous: true, reason: `the cell is formatted as a percentage (shown as ${cell.text}). Format it as a number and type the value again.` };
  if (typeof cell.value === 'number') return Number.isFinite(cell.value) ? { ok: true, value: realNumber(cell.value) } : { ok: false, reason: `"${cell.text}" is not a number.` };
  const s = cellText(cell);
  if (!s) return { ok: true, value: null };
  // One comma with exactly three digits after it and 1 to 3 (not all zero) before it: thousands or decimals, we cannot know.
  const two = /^[+-]?(\d{1,3}),(\d{3})$/.exec(s);
  if (two && Number(two[1]) !== 0) {
    return { ok: false, ambiguous: true, reason: `"${s}" can be read two ways (${two[1]}${two[2]} or ${two[1]}.${two[2]}). Type it as a number in Excel.` };
  }
  const n = parseNumberText(s);
  return n === null || !Number.isFinite(n) ? { ok: false, reason: `"${s}" is not a number.` } : { ok: true, value: n };
}
