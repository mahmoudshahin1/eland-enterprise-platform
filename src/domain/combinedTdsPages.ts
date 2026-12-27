/**
 * Which pages of one combined TDS PDF belong to which cable, from the numbers printed on the pages (pure).
 *
 * A wrong TDS can reach a customer, so a page is given to a cable only when it names that cable's number and no other cable of the
 * quotation. A page without any number continues the cable of the page before it. A cable whose pages are not together, or that no page
 * names, is left to a person with the reason; so is a page of a cable that is not on the quotation. Only when no page names a number at
 * all (a scan, or sheets with a description alone) is the old proposal made, by line order, and marked ORDER: nothing was checked.
 */
import { tdsSquash } from './cableLibrary/tdsFileMatch';
import { defaultPageRanges, type PageRange } from './urgentRequest';

export interface CombinedTdsLine {
  lineId: string;
  lineNumber: number;
  materialNumber: string | null;
  /** Other numbers of the same cable (its item code). */
  otherNumbers?: string[];
}

export interface CombinedTdsPlan {
  /** TEXT: read from the pages. ORDER: no number was found, so the pages are only a guess by line order. */
  basis: 'TEXT' | 'ORDER';
  ranges: PageRange[];
  /** Cables without pages, and why. Always empty for ORDER. */
  unplaced: Array<{ lineId: string; lineNumber: number; why: string }>;
  /** Pages given to no cable; `number` is the number of another cable read on it. */
  otherPages: Array<{ page: number; number: string | null }>;
  /** Pages without a number, taken as the continuation of the page before. */
  continued: number[];
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}._\-/]*/gu;
const LABELLED = /(?:MATERIAL|CABLE|C2)\s*(?:NO|NUMBER|CODE)\b\.?\s*[:#]?\s*([\p{L}\p{N}][\p{L}\p{N}._\-/]*)/gu;
const clean = (word: string) => tdsSquash(word.replace(/[._\-/]+$/, ''));
/** Long enough to be a cable's number wherever it stands; a shorter one counts only after "Material No." and the like. */
const distinctive = (number: string) => number.length >= 6 && /\p{N}/u.test(number);

/** The words of a page that may be a cable's number, to look up in the Cable Master. */
export function numberWordsOf(text: string): string[] {
  return [...new Set([...text.toUpperCase().matchAll(WORD)].map((m) => m[0].replace(/[._\-/]+$/, '')).filter(distinctive))];
}

export function planCombinedTds(pages: readonly string[], lines: readonly CombinedTdsLine[], masterNumbers: readonly string[] = []): CombinedTdsPlan {
  const ordered = [...lines].sort((a, b) => a.lineNumber - b.lineNumber);
  const master = new Set(masterNumbers.map(tdsSquash));
  // Two lines of the same cable share its pages.
  const cableOf = new Map<string, string>();
  for (const l of ordered) {
    const key = tdsSquash(l.materialNumber ?? '');
    if (key) for (const n of [key, ...(l.otherNumbers ?? []).map(tdsSquash)]) if (n && !cableOf.has(n)) cableOf.set(n, key);
  }

  const read = pages.map((text) => {
    const upper = text.toUpperCase();
    const words = new Set([...upper.matchAll(WORD)].map((m) => clean(m[0])).filter(distinctive));
    const labelled = new Set([...upper.matchAll(LABELLED)].map((m) => clean(m[1])));
    const cables = new Set([...words, ...labelled].map((w) => cableOf.get(w)).filter((c): c is string => Boolean(c)));
    const stranger = [...labelled].find((w) => distinctive(w) && !cableOf.has(w)) ?? [...words].find((w) => master.has(w) && !cableOf.has(w)) ?? null;
    return { cables: [...cables], stranger };
  });

  if (!read.some((p) => p.cables.length || p.stranger)) {
    return { basis: 'ORDER', ranges: defaultPageRanges(ordered.map(({ lineId, lineNumber }) => ({ lineId, lineNumber })), pages.length), unplaced: [], otherPages: [], continued: [] };
  }

  const pagesOf = new Map<string, number[]>();
  const shared = new Map<string, number>();
  const otherPages: CombinedTdsPlan['otherPages'] = [];
  const continued: number[] = [];
  let current: string | null = null;
  read.forEach((p, i) => {
    const page = i + 1;
    const silent = p.cables.length === 0 && !p.stranger;
    if (p.cables.length > 1) for (const c of p.cables) shared.set(c, page);
    if (!silent) current = p.cables.length === 1 ? p.cables[0] : null;
    if (!current) {
      otherPages.push({ page, number: p.cables.length ? null : p.stranger });
      return;
    }
    if (silent) continued.push(page);
    pagesOf.set(current, [...(pagesOf.get(current) ?? []), page]);
  });

  const ranges: PageRange[] = [];
  const unplaced: CombinedTdsPlan['unplaced'] = [];
  for (const l of ordered) {
    const key = tdsSquash(l.materialNumber ?? '');
    const own = pagesOf.get(key) ?? [];
    const leave = (why: string) => unplaced.push({ lineId: l.lineId, lineNumber: l.lineNumber, why });
    if (!key) leave('The line has no material number.');
    else if (own.length === 0) leave(shared.has(key) ? `Page ${shared.get(key)} names more than one cable.` : `No page names ${l.materialNumber}.`);
    else if (own[own.length - 1] - own[0] + 1 !== own.length) leave(`Its pages are not together: ${own.join(', ')}.`);
    else ranges.push({ lineId: l.lineId, lineNumber: l.lineNumber, from: own[0], to: own[own.length - 1] });
  }
  return { basis: 'TEXT', ranges, unplaced, otherPages, continued };
}
