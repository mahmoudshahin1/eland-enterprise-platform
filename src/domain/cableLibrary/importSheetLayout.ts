/** What a sheet's layout does to the reading (pure): merged cells and hidden rows. R13-14.1. */
import { headerOf, keyOf } from './cableImport';
import { cellText, isBlankCell } from './importCells';

/** A merged range, rows and columns counted from 0 as in the table. */
export interface SheetMerge {
  s: { r: number; c: number };
  e: { r: number; c: number };
}

const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const address = (at: { r: number; c: number }) => `${column(at.c)}${at.r + 1}`;

/**
 * A merged range holds one value for several cells, so which row or column it belongs to cannot be known. Refused when it takes in a data
 * cell of a template column together with any other cell; a merge above the header, or outside the template columns, changes nothing.
 */
export function mergedCellProblems(table: ReadonlyArray<readonly unknown[]>, merges: readonly SheetMerge[], columns: readonly string[], sheet: string): string[] {
  const { header, at } = headerOf(table);
  const known = new Set(columns.map(keyOf));
  const template = header.flatMap((h, i) => (known.has(keyOf(cellText(h))) ? [i] : []));
  const lastRow = table.length - 1;
  return merges
    .filter((m) => {
      const from = Math.max(m.s.r, at + 1);
      const to = Math.min(m.e.r, lastRow);
      const taken = template.filter((c) => c >= m.s.c && c <= m.e.c).length;
      if (from > to || taken === 0) return false;
      return (to - from + 1) * taken > 1 || m.e.c > m.s.c || m.s.r <= at;
    })
    .map((m) => `Sheet "${sheet}": the cells ${address(m.s)}:${address(m.e)} are merged. Unmerge them and write the value in each row.`);
}

/** Hidden rows are read like the others; the approver is told how many, since they were not on the uploader's screen. */
export function hiddenRowNotes(table: ReadonlyArray<readonly unknown[]>, hiddenRows: readonly number[], sheet: string): string[] {
  const { at } = headerOf(table);
  const n = hiddenRows.filter((r) => r > at && (table[r] ?? []).some((c) => !isBlankCell(c))).length;
  return n ? [`${n} hidden row${n === 1 ? '' : 's'} on the "${sheet}" sheet ${n === 1 ? 'was' : 'were'} read and will be imported.`] : [];
}
