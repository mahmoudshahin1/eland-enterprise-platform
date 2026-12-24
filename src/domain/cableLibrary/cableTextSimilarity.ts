/**
 * How alike two cable descriptions read (pure). R13-9: a score of its own, shown beside the parameter score and never mixed into it.
 * Both texts are cut into words (a size such as "4X240", a standard, a material word); the score is the Dice share of the words the two
 * have in common, 0 to 100. It is only a reading aid: a high text score with different parameters is a warning, not a match.
 */

/** Words that say nothing about the construction. */
const FILLER = new Set(['CABLE', 'CABLES', 'AND', 'THE', 'OF', 'WITH', 'FOR', 'TO', 'A', 'MM2', 'MM', 'SQMM', 'KV', 'V', 'NO', 'NOS', 'PCS', 'KM', 'M', 'TYPE']);

export function descriptionWords(text: string | null | undefined): string[] {
  const upper = String(text ?? '')
    .toUpperCase()
    .replace(/×/g, 'X')
    // A figure written with a decimal comma ("1,5") reads as one word.
    .replace(/(\d),(\d)/g, '$1.$2');
  const words = upper
    .split(/[^A-Z0-9./]+/)
    .map((w) => w.replace(/^[./]+|[./]+$/g, ''))
    .filter((w) => w.length > 0 && !FILLER.has(w));
  return [...new Set(words)];
}

/** 0 to 100: the share of words the two descriptions share (Dice). Two empty texts share nothing. */
export function textSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const wa = descriptionWords(a);
  const wb = descriptionWords(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  const inB = new Set(wb);
  const shared = wa.filter((w) => inB.has(w)).length;
  return Math.round((200 * shared) / (wa.length + wb.length));
}
