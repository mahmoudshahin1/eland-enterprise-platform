/**
 * Which cable of an import a TDS PDF belongs to, from its file name alone (pure). R13-14.2.
 *
 * The name without ".pdf" is compared with the Material No. and the C2 No. of the batch's rows: trimmed, whatever the letter case, with
 * spaces, underscores and dashes read alike. The whole name first; else a number standing as a whole word inside it ("TDS 1000123 rev2").
 * Never a part of a number, never the designation, and never a guess: two possible cables, or none, is "not matched" with the reason.
 */

/** The largest TDS PDF that is taken. */
export const TDS_MAX_BYTES = 10 * 1024 * 1024;

export interface TdsMatchRow {
  id: string;
  materialNumber: string;
  c2No: string | null;
}

export type TdsMatch = { rowId: string; why: null } | { rowId: null; why: string };

const normal = (text: string) => text.toUpperCase().replace(/[\s_\-]+/g, ' ').trim();

export const tdsNameOf = (fileName: string) => normal(fileName.replace(/\.pdf$/i, ''));

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The number inside the name with no letter or digit touching it. */
const isWordIn = (name: string, number: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escaped(number)}($|[^\\p{L}\\p{N}])`, 'u').test(name);

export function matchTdsFile(fileName: string, rows: readonly TdsMatchRow[]): TdsMatch {
  const name = tdsNameOf(fileName);
  const numbersOf = (r: TdsMatchRow) => [r.materialNumber, r.c2No ?? ''].map(normal).filter(Boolean);
  let found = rows.filter((r) => numbersOf(r).includes(name));
  if (found.length === 0) found = rows.filter((r) => numbersOf(r).some((n) => isWordIn(name, n)));
  if (found.length === 1) return { rowId: found[0].id, why: null };
  if (found.length === 0) return { rowId: null, why: 'No Material No. or C2 No. of a waiting cable is in the file name.' };
  return { rowId: null, why: `The file name fits more than one cable: ${found.map((r) => r.materialNumber).join(', ')}.` };
}
