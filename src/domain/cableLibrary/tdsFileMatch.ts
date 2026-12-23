/**
 * Which cable of an import a TDS PDF belongs to, from its file name alone (pure). R13-14.2.
 *
 * A wrong TDS can reach a customer, so when in doubt the file is left unmatched, with the reason, for a person to choose. The name without
 * ".pdf" is compared with the Material No. and the C2 No. of EVERY row of the batch, decided ones included (spaces, underscores and dashes
 * read alike, whatever the letter case). Matched only when
 *   - the whole name is the number; or
 *   - the number stands in the name as a whole word of at least six characters with a digit, no number group continues it through
 *     - _ . , + ~ & or a middle dot, no single letter is joined to it by a dash, and the name holds no number of another cable (of this
 *     batch or of the Cable Master) and no other group of six digits or more (a date written YYYYMMDD apart).
 * Invisible characters are dropped first, and the copy mark a browser adds at the end ("(1)", "copy (2)") is not read.
 * Never the designation. A name that fits more than one row, or a row already decided, is not matched.
 */

/** The largest TDS PDF that is taken. */
export const TDS_MAX_BYTES = 10 * 1024 * 1024;

export interface TdsMatchRow {
  id: string;
  materialNumber: string;
  c2No: string | null;
  /** The row's state; absent means waiting. */
  status?: string;
}

/** A cable of the Cable Master whose number may stand in the name. */
export interface TdsMasterCable {
  materialNumber: string;
  itemCode: string | null;
}

export type TdsMatch = { rowId: string; why: null } | { rowId: null; why: string };

const DASHES = /[\p{Pd}\u2212]/gu;
/** Characters that show nothing (direction marks, zero-width spaces, soft hyphens) would cut a number in two unseen. */
export const withoutInvisible = (text: string) => text.replace(/\p{Cf}/gu, '');
const upper = (text: string) => withoutInvisible(text).toUpperCase().replace(DASHES, '-');
const COPY_MARK = /(?:\s*[-_]?\s*COPY)?\s*\((?:[1-9]\d?)\)$/;
const DATE = /^(19|20)\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;

/** A number or a name with its separators read alike. */
export const tdsSquash = (text: string) => upper(text).replace(/[\s_\-]+/g, ' ').trim();

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Found {
  from: number;
  to: number;
  /** A number group, or a single letter after a dash, is joined to it: it is a part of a longer number. */
  continued: boolean;
  /** It follows "rev", "version" or "issue". */
  revision: boolean;
}

/** Where the number stands as a whole word in the name. `squashed` is the name with its separators read alike. */
function occurrences(name: string, squashed: string, number: string): Found[] {
  const text = tdsSquash(number);
  // Most numbers are not in the name at all: no expression is built for those (thousands of rows would hold up the server).
  if (!text || !squashed.includes(text)) return [];
  const parts = text.split(' ').map(escaped);
  const word = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${parts.join('[\\s_\\-]+')}(?![\\p{L}\\p{N}\\p{M}])`, 'gu');
  return [...name.matchAll(word)].map((m) => {
    const before = name.slice(0, m.index);
    const after = name.slice(m.index + m[0].length);
    return {
      from: m.index,
      to: m.index + m[0].length,
      continued:
        /\p{N}\s*[-_.,+~&\u00B7]+\s*$/u.test(before) || /^\s*[-_.,+~&\u00B7]+\s*\p{N}/u.test(after) ||
        /(?<![\p{L}\p{N}])\p{L}\s*-\s*$/u.test(before) || /^\s*-\s*\p{L}(?![\p{L}\p{N}])/u.test(after),
      revision: /(?<!\p{L})(REV|REVISION|VER|VERSION|V|ISSUE)[\s_.\-]*$/u.test(before),
    };
  });
}

/** Long enough to be looked for inside a name. */
const distinctive = (number: string) => tdsSquash(number).length >= 6 && /\p{N}/u.test(number);
const numbersOf = (r: TdsMatchRow) => [r.materialNumber, r.c2No ?? ''].filter(Boolean);
const no = (why: string): TdsMatch => ({ rowId: null, why });

export function matchTdsFile(fileName: string, rows: readonly TdsMatchRow[], master: readonly TdsMasterCable[] = []): TdsMatch {
  const full = upper(fileName).trim().replace(/\.PDF$/, '').trim();
  const waiting = (r: TdsMatchRow) => (r.status ?? 'PENDING_APPROVAL') === 'PENDING_APPROVAL';
  const one = (r: TdsMatchRow): TdsMatch => (waiting(r) ? { rowId: r.id, why: null } : no(`The file name is of ${r.materialNumber}, which is already decided in this import.`));
  const several = (found: readonly TdsMatchRow[]) => no(`The file name fits more than one cable: ${found.map((r) => r.materialNumber).join(', ')}.`);

  const wholly = (text: string) => rows.filter((r) => numbersOf(r).some((n) => tdsSquash(n) === tdsSquash(text)));
  // The name as it is first; only then without a browser's copy mark.
  const asItIs = wholly(full);
  const name = asItIs.length ? full : full.replace(COPY_MARK, '').trim();
  const squashed = tdsSquash(name);
  const exact = asItIs.length ? asItIs : wholly(name);
  if (exact.length === 1) return one(exact[0]);
  if (exact.length > 1) return several(exact);

  const inName = rows.map((row) => ({ row, hits: numbersOf(row).flatMap((n) => occurrences(name, squashed, n).map((at) => ({ ...at, n }))) })).filter((x) => x.hits.length > 0);
  const fitting = inName.filter((x) => x.hits.some((h) => distinctive(h.n) && !h.continued));
  if (fitting.length > 1) return several(fitting.map((x) => x.row));
  if (fitting.length === 0) {
    if (inName.length) return no(`A number of ${inName[0].row.materialNumber} is in the file name, but it is too short or part of a longer number to be sure.`);
    return no('No Material No. or C2 No. of a cable of this import is in the file name.');
  }
  const [{ row, hits }] = fitting;
  if (hits.some((h) => distinctive(h.n) && h.continued)) return no(`The number of ${row.materialNumber} also stands in the file name as part of a longer number.`);

  // Any other cable's number in the name, not inside the matched one, leaves it to a person.
  const itsOwn = (m: TdsMasterCable) => m.materialNumber.toUpperCase() === row.materialNumber.toUpperCase();
  const own = [...hits, ...master.filter(itsOwn).flatMap((m) => occurrences(name, squashed, m.itemCode ?? ''))].filter((h) => !h.continued);
  const within = (from: number, to: number) => own.some((o) => from >= o.from && to <= o.to);
  // Only a short number after "rev" or "issue" is a revision; a long one there is a cable's number.
  const elsewhere = (number: string) => occurrences(name, squashed, number).some((at) => !(at.revision && !distinctive(number)) && !within(at.from, at.to));
  const other =
    rows.find((r) => r.id !== row.id && numbersOf(r).some(elsewhere))?.materialNumber ??
    master.find((m) => !itsOwn(m) && [m.materialNumber, m.itemCode ?? ''].filter(Boolean).some(elsewhere))?.materialNumber;
  if (other) return no(`The file name also holds a number of another cable (${other}).`);
  const long = [...name.matchAll(/\p{N}{6,}/gu)].find((m) => !DATE.test(m[0]) && !within(m.index, m.index + m[0].length));
  if (long) return no(`The file name also holds another long number (${long[0]}).`);
  return one(row);
}
