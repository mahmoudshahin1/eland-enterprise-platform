import { TDS_PALETTE as P } from '../../domain/tds/tdsPalette';
import type { PdfCanvas } from './tdsPdfCanvas';

/** Sizes in mm. The compact set mirrors the `.tds-compact` rules of the HTML sheet (many layers, MV / armoured). */
export interface TdsScale {
  body: number;
  small: number;
  th: number;
  cellX: number;
  cellY: number;
  itemGap: number;
  cardPadX: number;
  cardPadY: number;
  gap: number;
  title: number;
}

export const NORMAL_SCALE: TdsScale = { body: 2.3, small: 2.0, th: 1.85, cellX: 1.1, cellY: 0.9, itemGap: 1.1, cardPadX: 2.6, cardPadY: 2.2, gap: 2.6, title: 2.9 };
export const COMPACT_SCALE: TdsScale = { body: 2.05, small: 1.8, th: 1.85, cellX: 0.9, cellY: 0.6, itemGap: 0.7, cardPadX: 2.2, cardPadY: 1.8, gap: 2.2, title: 2.9 };

/** A piece of card content: it reports its height for a width, then draws itself at a position. */
export interface Block {
  height(width: number): number;
  draw(x: number, y: number, width: number): void;
}

const LINE = 0.25;
const MIN_HEAD_SIZE = 1.45;
const HEAD_PAD_X = 0.6;
const MIN_TITLE_SIZE = 2.2;

export function textBlock(c: PdfCanvas, text: string, size: number, color: string, bold = false): Block {
  return {
    height: (w) => c.measureText(text, w, { size, bold, lineGap: size * LINE }),
    draw: (x, y, w) => void c.text(text, x, y, { size, color, bold, width: w, lineGap: size * LINE }),
  };
}

export function stack(blocks: Block[], gap = 0): Block {
  return {
    height: (w) => blocks.reduce((sum, b, i) => sum + b.height(w) + (i ? gap : 0), 0),
    draw(x, y, w) {
      let cursor = y;
      blocks.forEach((b) => {
        b.draw(x, cursor, w);
        cursor += b.height(w) + gap;
      });
    },
  };
}

export function numberedList(c: PdfCanvas, items: string[], s: TdsScale): Block {
  const indent = 4.6;
  const itemHeight = (text: string, w: number) => c.measureText(text, w - indent, { size: s.body, lineGap: s.body * LINE });
  return {
    height: (w) => items.reduce((sum, t) => sum + itemHeight(t, w) + s.itemGap, 0) - (items.length ? s.itemGap : 0),
    draw(x, y, w) {
      let cursor = y;
      items.forEach((text, i) => {
        c.text(`${i + 1}.`, x, cursor, { size: s.body, color: P.navy, bold: true });
        c.text(text, x + indent, cursor, { size: s.body, color: P.text, width: w - indent, lineGap: s.body * LINE });
        cursor += itemHeight(text, w) + s.itemGap;
      });
    },
  };
}

export function bulletList(c: PdfCanvas, items: string[], s: TdsScale): Block {
  const indent = 3.1;
  const itemHeight = (text: string, w: number) => c.measureText(text, w - indent, { size: s.body, lineGap: s.body * LINE });
  return {
    height: (w) => items.reduce((sum, t) => sum + itemHeight(t, w) + s.itemGap, 0) - (items.length ? s.itemGap : 0),
    draw(x, y, w) {
      let cursor = y;
      items.forEach((text) => {
        c.circle(x + 0.75, cursor + 1.5, 0.75, { fill: P.blue });
        c.text(text, x + indent, cursor, { size: s.body, color: P.text, width: w - indent, lineGap: s.body * LINE });
        cursor += itemHeight(text, w) + s.itemGap;
      });
    },
  };
}

export interface TableRow {
  cells: string[];
  head?: boolean;
  keyFirst?: boolean;
}

/** Bordered table with fractional column widths; head rows are shaded and bold, key columns bold on a light fill. */
export function tableBlock(c: PdfCanvas, s: TdsScale, columns: number[], rows: TableRow[]): Block {
  const total = columns.reduce((a, b) => a + b, 0);
  const colWidth = (i: number, w: number) => (columns[i] / total) * w;
  /** Heading cells use tighter side padding so long words (Capacitance, Resistance) keep their column. */
  const padOf = (row: TableRow) => (row.head ? Math.min(s.cellX, HEAD_PAD_X) : s.cellX);
  /** Heading cells shrink (down to a floor) just enough that no word is split across lines. */
  const headSize = (row: TableRow, w: number) => {
    for (let size = s.th; size > MIN_HEAD_SIZE; size -= 0.05) {
      const fits = row.cells.every((text, i) =>
        text.split(' ').every((word) => c.textWidth(word, { size, bold: true }) <= colWidth(i, w) - 2 * padOf(row))
      );
      if (fits) return size;
    }
    return MIN_HEAD_SIZE;
  };
  const sizeOf = (row: TableRow, w: number) => (row.head ? headSize(row, w) : s.body);
  const rowHeight = (row: TableRow, w: number) =>
    Math.max(
      ...row.cells.map((text, i) =>
        c.measureText(text, colWidth(i, w) - 2 * padOf(row), {
          size: sizeOf(row, w),
          bold: row.head || (row.keyFirst && i === 0),
          lineGap: sizeOf(row, w) * LINE,
        })
      )
    ) +
    2 * s.cellY;
  return {
    height: (w) => rows.reduce((sum, row) => sum + rowHeight(row, w), 0),
    draw(x, y, w) {
      let cursor = y;
      rows.forEach((row) => {
        const h = rowHeight(row, w);
        let cx = x;
        row.cells.forEach((text, i) => {
          const cw = colWidth(i, w);
          const isKey = row.keyFirst && i === 0;
          c.rect(cx, cursor, cw, h, { fill: row.head ? P.panel : isKey ? P.rowShade : P.white, stroke: P.rule, strokeWidth: 0.2 });
          c.text(text, cx + padOf(row), cursor + s.cellY, {
            size: sizeOf(row, w),
            color: row.head ? P.navy : P.text,
            bold: row.head || isKey,
            width: cw - 2 * padOf(row),
            lineGap: sizeOf(row, w) * LINE,
          });
          cx += cw;
        });
        cursor += h;
      });
    },
  };
}

export interface Card {
  title: string;
  content: Block;
}

export function cardBandHeight(s: TdsScale): number {
  return s.title * 1.2 + 2 * (s === COMPACT_SCALE ? 0.7 : 0.85) + 0.3;
}

export function cardHeight(card: Card, width: number, s: TdsScale): number {
  return cardBandHeight(s) + s.itemGap + card.content.height(width - 2 * s.cardPadX) + s.cardPadY;
}

/** Largest title style (letter-spacing first, then size) that keeps the title on one line inside the band. */
export function fitCardTitle(c: PdfCanvas, title: string, width: number, s: TdsScale): { size: number; letterSpacing: number } {
  let size = s.title;
  let letterSpacing = 0.35;
  const fits = () => c.textWidth(title, { size, bold: true, letterSpacing }) <= width;
  while (!fits() && letterSpacing > 0.05) letterSpacing -= 0.05;
  while (!fits() && size > MIN_TITLE_SIZE) size -= 0.05;
  return { size, letterSpacing };
}

/** Card with a navy title band, an accent rule and bordered body. */
export function drawCard(c: PdfCanvas, card: Card, x: number, y: number, width: number, height: number, s: TdsScale): void {
  const band = cardBandHeight(s);
  c.rect(x, y, width, height, { fill: P.white, stroke: P.panel, strokeWidth: 0.25, radius: 2 });
  c.rect(x + 0.1, y + 0.1, width - 0.2, band - 0.3, { fill: P.navy, radius: 1.8 });
  c.rect(x + 0.1, y + band - 1.5, width - 0.2, 1.2, { fill: P.navy });
  c.rect(x, y + band - 0.3, width, 0.3, { fill: P.accent });
  const titleWidth = width - 2 * s.cardPadX;
  const title = fitCardTitle(c, card.title, titleWidth, s);
  c.text(card.title, x + s.cardPadX, y + band / 2 - title.size * 0.6, { size: title.size, color: P.white, bold: true, letterSpacing: title.letterSpacing, width: titleWidth + 2 });
  card.content.draw(x + s.cardPadX, y + band + s.itemGap, width - 2 * s.cardPadX);
}

/** Lays out a row of cards by fractional widths; every card takes the height of the tallest one. Returns the row height. */
export function drawCardRow(c: PdfCanvas, cards: Card[], fractions: number[], x: number, y: number, width: number, s: TdsScale): number {
  const total = fractions.reduce((a, b) => a + b, 0);
  const usable = width - s.gap * (cards.length - 1);
  const widths = fractions.map((f) => (f / total) * usable);
  const height = Math.max(...cards.map((card, i) => cardHeight(card, widths[i], s)));
  let cx = x;
  cards.forEach((card, i) => {
    drawCard(c, card, cx, y, widths[i], height, s);
    cx += widths[i] + s.gap;
  });
  return height;
}
