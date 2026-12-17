import { TDS_PALETTE as P } from './tdsPalette';

/**
 * "Elsewedy Helal" wordmark for the Technical Data Sheet header, drawn from scratch as vector strokes so it looks
 * the same in the HTML preview (SVG) and in the server PDF (pdfkit paths), with no font to embed or miss.
 *
 * Design: ELSEWEDY in open, monoline geometric capitals; the middle bar of every E is picked out in the accent
 * colour, like a live conductor. Under it a thin accent line runs into a small cable cross-section (sheath ring
 * and core) and HELAL follows in smaller, wider-spaced capitals, ranged right with ELSEWEDY.
 *
 * Units: ELSEWEDY is 10 units tall; consumers scale the whole mark to the height they need.
 */

type Segment = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];
/** One pen stroke of a glyph; `accent` strokes take the accent colour. */
interface GlyphStroke {
  segments: Segment[];
  accent?: boolean;
}
interface Glyph {
  width: number;
  strokes: GlyphStroke[];
}

const s = (segments: Segment[], accent = false): GlyphStroke => ({ segments, accent });

/** Monoline capitals on a 10-unit cap height (y down, cap top 0, baseline 10). */
const GLYPHS: Record<string, Glyph> = {
  E: { width: 5.6, strokes: [s([['M', 5.6, 0], ['L', 0, 0], ['L', 0, 10], ['L', 5.6, 10]]), s([['M', 1.8, 5], ['L', 4.9, 5]], true)] },
  L: { width: 5.2, strokes: [s([['M', 0, 0], ['L', 0, 10], ['L', 5.2, 10]])] },
  S: {
    width: 6.2,
    strokes: [
      s([
        ['M', 6.0, 1.9],
        ['C', 5.3, 0.6, 4.3, 0, 3.1, 0],
        ['C', 1.5, 0, 0.3, 1.0, 0.3, 2.6],
        ['C', 0.3, 4.2, 1.6, 4.7, 3.1, 5.05],
        ['C', 4.8, 5.45, 6.1, 6.0, 6.1, 7.5],
        ['C', 6.1, 9.1, 4.8, 10, 3.1, 10],
        ['C', 1.7, 10, 0.6, 9.4, 0, 8.2],
      ]),
    ],
  },
  W: { width: 9.6, strokes: [s([['M', 0, 0], ['L', 2.3, 10], ['L', 4.8, 0.8], ['L', 7.3, 10], ['L', 9.6, 0]])] },
  D: { width: 6.6, strokes: [s([['M', 0, 0], ['L', 0, 10], ['L', 2.4, 10], ['C', 5.2, 10, 6.6, 8.1, 6.6, 5], ['C', 6.6, 1.9, 5.2, 0, 2.4, 0], ['Z']])] },
  Y: { width: 7, strokes: [s([['M', 0, 0], ['L', 3.5, 5.2], ['L', 7, 0]]), s([['M', 3.5, 5.2], ['L', 3.5, 10]])] },
  H: { width: 6.4, strokes: [s([['M', 0, 0], ['L', 0, 10]]), s([['M', 6.4, 0], ['L', 6.4, 10]]), s([['M', 0, 5], ['L', 6.4, 5]])] },
  A: { width: 7.4, strokes: [s([['M', 0, 10], ['L', 3.7, 0], ['L', 7.4, 10]]), s([['M', 1.35, 6.4], ['L', 6.05, 6.4]])] },
};

export type WordmarkTone = 'primary' | 'accent';

export type WordmarkShape =
  /** An open or closed pen stroke as an absolute SVG path (M, L, C, Z only). */
  | { kind: 'stroke'; d: string; tone: WordmarkTone; width: number }
  | { kind: 'circle'; cx: number; cy: number; r: number; tone: WordmarkTone; fill: boolean; width: number };

export interface Wordmark {
  width: number;
  height: number;
  shapes: WordmarkShape[];
}

/** Colours for the two tones: on the navy header band, and on a light page. */
export const WORDMARK_COLOURS = {
  onDark: { primary: P.white, accent: P.accentLight },
  onLight: { primary: P.navy, accent: P.accent },
} as const;

export const WORDMARK_LABEL = 'Elsewedy Helal';

const round = (v: number) => Math.round(v * 1000) / 1000;

function pathData(segments: Segment[], x: number, y: number, k: number): string {
  const px = (v: number) => round(x + v * k);
  const py = (v: number) => round(y + v * k);
  return segments
    .map((seg) => {
      if (seg[0] === 'Z') return 'Z';
      if (seg[0] === 'C') return `C${px(seg[1])} ${py(seg[2])} ${px(seg[3])} ${py(seg[4])} ${px(seg[5])} ${py(seg[6])}`;
      return `${seg[0]}${px(seg[1])} ${py(seg[2])}`;
    })
    .join(' ');
}

/** Optical kerning in glyph units, for pairs whose open shapes leave a visible hole. */
const KERNING: Record<string, number> = { LA: -1.7, LS: -0.6, EW: -0.3 };

/** Lays out a word; returns its shapes and advance width. Letters missing from the set are skipped. */
function setWord(word: string, x: number, y: number, k: number, tracking: number, strokeWidth: number, accentBars: boolean) {
  const shapes: WordmarkShape[] = [];
  let cursor = x;
  [...word].forEach((letter, index) => {
    const glyph = GLYPHS[letter];
    if (!glyph) return;
    if (index > 0) cursor += (tracking + (KERNING[word[index - 1] + letter] ?? 0)) * k;
    glyph.strokes.forEach((stroke) => {
      shapes.push({ kind: 'stroke', d: pathData(stroke.segments, cursor, y, k), tone: accentBars && stroke.accent ? 'accent' : 'primary', width: strokeWidth });
    });
    cursor += glyph.width * k;
  });
  return { shapes, width: cursor - x };
}

/** Measures a word without drawing it. */
function wordWidth(word: string, k: number, tracking: number): number {
  const letters = [...word].filter((l) => GLYPHS[l]);
  const gaps = letters.slice(1).reduce((sum, l, i) => sum + tracking + (KERNING[letters[i] + l] ?? 0), 0);
  return letters.reduce((sum, l) => sum + GLYPHS[l].width * k, 0) + gaps * k;
}

/**
 * Builds the wordmark. Strokes are inset by half a pen width so round caps stay inside the box
 * (0, 0, width, height).
 */
export function buildElsewedyHelalWordmark(): Wordmark {
  const pen = 1.4;
  const pad = pen / 2;
  const top = setWord('ELSEWEDY', pad, pad, 1, 3.4, pen, true);

  // Second row: HELAL at 60 % size, ranged right under ELSEWEDY.
  const k2 = 0.6;
  const tracking2 = 4.6;
  const rowTop = pad + 10 + 4.4;
  const helalWidth = wordWidth('HELAL', k2, tracking2);
  const helalX = pad + top.width - helalWidth;
  const helal = setWord('HELAL', helalX, rowTop, k2, tracking2, pen * 0.8, false);

  // The conductor line and cable cross-section leading into HELAL.
  const midY = rowTop + 5 * k2;
  const ringR = 1.75;
  const ringX = helalX - 3.4 - ringR;
  const lineWidth = 0.45;
  const cable: WordmarkShape[] = [
    { kind: 'stroke', d: `M${round(pad)} ${round(midY)} L${round(ringX - ringR - 1.1)} ${round(midY)}`, tone: 'accent', width: lineWidth },
    { kind: 'circle', cx: round(ringX), cy: round(midY), r: ringR, tone: 'accent', fill: false, width: 0.55 },
    { kind: 'circle', cx: round(ringX), cy: round(midY), r: 0.75, tone: 'primary', fill: true, width: 0 },
  ];

  return {
    width: round(top.width + pen),
    height: round(rowTop + 10 * k2 + pad),
    shapes: [...top.shapes, ...cable, ...helal.shapes],
  };
}
