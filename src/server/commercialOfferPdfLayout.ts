/**
 * Geometry of the Commercial Offer PDF that depends on how text wraps: cable rows, the totals block and the
 * three party cards. Every height comes from measuring the real text, so the renderer never draws into a fixed
 * box and tests can check the geometry without parsing a PDF. Units are PDF points, origin at the top-left.
 */

export interface TextStyle {
  font: 'Helvetica' | 'Helvetica-Bold' | 'Helvetica-Oblique';
  size: number;
  lineGap?: number;
}

export interface TextMetrics {
  /** Height of `text` wrapped to `width`. */
  height(text: string, width: number, style: TextStyle): number;
  /** Width of `text` on one line. */
  width(text: string, style: TextStyle): number;
}

/** Metrics backed by a pdfkit document (the same fonts the renderer draws with). */
export function pdfKitMetrics(doc: PDFKit.PDFDocument): TextMetrics {
  const use = (style: TextStyle) => doc.font(style.font).fontSize(style.size);
  return {
    height: (text, width, style) => use(style).heightOfString(text, { width, lineGap: style.lineGap ?? 0 }),
    width: (text, style) => use(style).widthOfString(text),
  };
}

// ---- cable rows ---------------------------------------------------------------------------------------------

export const ROW_STYLES = {
  main: { font: 'Helvetica', size: 7 } as TextStyle,
  code: { font: 'Helvetica', size: 6.4 } as TextStyle,
  number: { font: 'Helvetica', size: 7 } as TextStyle,
};
const ROW_PAD = 4;
const ROW_MIN = 16;
const CODE_GAP = 1.5;

export interface CableRowLayout {
  top: number;
  bottom: number;
  /** Description text without the trailing "Code: …" line. */
  mainText: string;
  mainTop: number;
  mainHeight: number;
  /** "Code: … · … Drums x … m"; empty when the description has none. */
  codeText: string;
  codeTop: number;
  codeBottom: number;
  height: number;
}

/** The "Code: …" subline is the last line of the description; it is drawn under the wrapped description. */
export function splitDescription(description: string): { main: string; code: string } {
  const lines = description.split('\n');
  const last = lines[lines.length - 1];
  // The muted sub-line: "Code: …" (with drums and, when lines differ, the line's tolerance) or a tolerance alone.
  if (lines.length > 1 && /^\s*(Code:|Tolerance\b)/i.test(last)) return { main: lines.slice(0, -1).join('\n'), code: last.trim() };
  return { main: description, code: '' };
}

export function layoutCableRow(
  metrics: TextMetrics,
  top: number,
  description: string,
  descriptionWidth: number,
  otherCells: Array<{ text: string; width: number }>
): CableRowLayout {
  const { main, code } = splitDescription(description);
  const mainHeight = metrics.height(main, descriptionWidth, ROW_STYLES.main);
  const mainTop = top + ROW_PAD;
  const codeTop = mainTop + mainHeight + CODE_GAP;
  const codeHeight = code ? metrics.height(code, descriptionWidth, ROW_STYLES.code) : 0;
  const codeBottom = code ? codeTop + codeHeight : mainTop + mainHeight;
  const cellsHeight = Math.max(0, ...otherCells.map((cell) => metrics.height(cell.text, cell.width, ROW_STYLES.number)));
  const height = Math.max(ROW_MIN, codeBottom - top + ROW_PAD, cellsHeight + 2 * ROW_PAD);
  return { top, bottom: top + height, mainText: main, mainTop, mainHeight, codeText: code, codeTop, codeBottom, height };
}

// ---- totals -------------------------------------------------------------------------------------------------

export const TOTAL_STYLE: TextStyle = { font: 'Helvetica', size: 8 };
export const TOTAL_STYLE_BOLD: TextStyle = { font: 'Helvetica-Bold', size: 8 };
const TOTAL_PAD_X = 8;
const TOTAL_PAD_Y = 4;
const TOTAL_ROW_MIN = 16;
const TOTAL_VALUE_GAP = 10;

export interface TotalRowLayout {
  label: string;
  value: string;
  last: boolean;
  top: number;
  bottom: number;
  height: number;
  labelX: number;
  labelWidth: number;
  labelTop: number;
  labelBottom: number;
  valueX: number;
  valueWidth: number;
  valueTop: number;
}

/**
 * Rows of the totals block. The label column takes everything the value does not need, a label that is still too
 * long wraps and the row grows with it, and the text is centred in its row (the grand total's navy bar included).
 */
export function layoutTotals(
  metrics: TextMetrics,
  top: number,
  rows: ReadonlyArray<readonly [string, string, boolean]>,
  block: { x: number; width: number }
): { rows: TotalRowLayout[]; bottom: number } {
  const valueWidth = Math.max(0, ...rows.map(([, value]) => metrics.width(value, TOTAL_STYLE_BOLD))) + 2;
  const labelWidth = block.width - 2 * TOTAL_PAD_X - valueWidth - TOTAL_VALUE_GAP;
  let y = top;
  const laid = rows.map(([label, value, last]) => {
    const style = last ? TOTAL_STYLE_BOLD : TOTAL_STYLE;
    const labelHeight = metrics.height(label, labelWidth, style);
    const valueHeight = metrics.height(value, valueWidth, TOTAL_STYLE_BOLD);
    const height = Math.max(TOTAL_ROW_MIN, Math.max(labelHeight, valueHeight) + 2 * TOTAL_PAD_Y);
    const labelTop = y + (height - labelHeight) / 2;
    const row: TotalRowLayout = {
      label,
      value,
      last,
      top: y,
      bottom: y + height,
      height,
      labelX: block.x + TOTAL_PAD_X,
      labelWidth,
      labelTop,
      labelBottom: labelTop + labelHeight,
      valueX: block.x + block.width - TOTAL_PAD_X - valueWidth,
      valueWidth,
      valueTop: y + (height - valueHeight) / 2,
    };
    y += height;
    return row;
  });
  return { rows: laid, bottom: y };
}

// ---- party cards (To / From / greeting) ---------------------------------------------------------------------

export const PARTY_MIN_HEIGHT = 108;
const PARTY_PAD_BOTTOM = 10;

export interface PartyCardsInput {
  innerWidth: number;
  customerName: string;
  destination: string;
  attn: string;
  reference: string;
  greetingBody: string;
  signOff: string;
  signerName: string;
  signerTitleAndCompany: string;
}

export interface PartyCardsLayout {
  height: number;
  to: { destTop: number; attnTop: number; refTop: number; bottom: number };
  greeting: { bodyTop: number; signTop: number; nameTop: number; titleTop: number; bottom: number };
}

export function layoutPartyCards(metrics: TextMetrics, input: PartyCardsInput): PartyCardsLayout {
  const w = input.innerWidth;
  const nameStyle: TextStyle = { font: 'Helvetica-Bold', size: 9 };
  const bodyStyle: TextStyle = { font: 'Helvetica', size: 8 };
  const nameBottom = 18 + metrics.height(input.customerName, w, nameStyle);
  const destTop = Math.max(44, nameBottom + 6);
  const destBottom = destTop + metrics.height(input.destination, w, bodyStyle);
  const attnTop = Math.max(74, destBottom + 6);
  const attnBottom = attnTop + metrics.height(input.attn, w, bodyStyle);
  const refTop = Math.max(attnTop + 14, attnBottom + 4);
  const refBottom = refTop + metrics.height(input.reference, w, bodyStyle);
  const toBottom = refBottom + PARTY_PAD_BOTTOM;

  const bodyTop = 24;
  const bodyBottom = bodyTop + metrics.height(input.greetingBody, w, { font: 'Helvetica', size: 6.8 });
  const signTop = bodyBottom + 6;
  const nameTop = signTop + metrics.height(input.signOff, w, { font: 'Helvetica-Oblique', size: 7 }) + 3;
  const titleTop = nameTop + metrics.height(input.signerName, w, { font: 'Helvetica-Bold', size: 7.5 }) + 2;
  const greetingBottom = titleTop + metrics.height(input.signerTitleAndCompany, w, { font: 'Helvetica', size: 6.5 }) + PARTY_PAD_BOTTOM;

  return {
    height: Math.max(PARTY_MIN_HEIGHT, toBottom, greetingBottom),
    to: { destTop, attnTop, refTop, bottom: toBottom },
    greeting: { bodyTop, signTop, nameTop, titleTop, bottom: greetingBottom },
  };
}

// ---- terms & conditions -------------------------------------------------------------------------------------

export const TERM_TEXT_STYLE: TextStyle = { font: 'Helvetica', size: 7.5, lineGap: 0.8 };
export const TERM_TITLE_STYLE: TextStyle = { font: 'Helvetica-Bold', size: 8.5 };
export const TERM_DEFS_STYLE: TextStyle = { font: 'Helvetica', size: 6 };
export const TERMS_HEADING_HEIGHT = 22;
/** Inner padding of a clause card. */
export const TERM_CARD_PAD = 9;
/** Room taken by the numbered disc left of the clause title. */
const TERM_TITLE_INDENT = 18;
const TERM_ROW_GAP = 9;
const TERM_COLUMN_GAP = 10;
const TERM_HEAD_MIN = 14;
const TERM_TEXT_GAP = 3;
const ADJUSTMENT_BOX = 22;

export interface TermInput {
  text: string;
  code: string;
  /** Clause title; measured so a long title wraps inside its card. */
  title?: string;
}

export interface TermPlacement {
  index: number;
  /** 0 = the page the section was asked to start on; 1 = the next page, and so on. */
  page: number;
  /** Card box: left edge and width in points; `top` / `bottom` are the card's top and bottom edges. */
  x: number;
  width: number;
  /** 0 = left column, 1 = right column; a full-width card is column 0 with `fullWidth` set. */
  column: number;
  fullWidth: boolean;
  top: number;
  titleTop: number;
  textTop: number;
  /** Width of the clause text inside the card. */
  textWidth: number;
  /** Price-adjustment clause only: the formula box and the legend under it. */
  adjustment?: { boxTop: number; boxHeight: number; defsTop: number; defsWidth: number };
  bottom: number;
}

export interface TermsLayout {
  /** True when the whole section did not fit under the cable table and moved to the top of the next page. */
  startsOnNewPage: boolean;
  headingPage: number;
  headingTop: number;
  placements: TermPlacement[];
  pageCount: number;
}

/**
 * Terms & Conditions as cards on a two-column grid, read row by row (2.2 | 2.3, 2.4 | 2.5 …). The price
 * adjustment clause, which carries the formula and its legend, takes a full-width card. Cards in one row share
 * the height of the taller one; an odd card left at the end takes the full width. The section stays together: when it does not fit in the space left on the
 * current page it starts at the top of the next page. Only a section longer than a whole page continues onto
 * further pages, a whole row at a time, always from the top margin.
 */
export function layoutTerms(
  metrics: TextMetrics,
  terms: readonly TermInput[],
  opts: { startY: number; pageTop: number; pageBottom: number; width: number; defsText: string; left?: number }
): TermsLayout {
  const left = opts.left ?? 0;
  const halfWidth = (opts.width - TERM_COLUMN_GAP) / 2;
  const isFull = (term: TermInput) => term.code === 'PRICE_ADJUSTMENT';

  /** Card content measured at a given card width. */
  const measure = (term: TermInput, cardWidth: number) => {
    const inner = cardWidth - 2 * TERM_CARD_PAD;
    const titleHeight = term.title ? metrics.height(term.title, inner - TERM_TITLE_INDENT, TERM_TITLE_STYLE) : 10;
    const headHeight = Math.max(TERM_HEAD_MIN, titleHeight + 2);
    const textHeight = metrics.height(term.text, inner, TERM_TEXT_STYLE);
    let height = TERM_CARD_PAD + headHeight + TERM_TEXT_GAP + textHeight + TERM_CARD_PAD;
    let defsHeight = 0;
    if (isFull(term)) {
      defsHeight = metrics.height(opts.defsText, inner, TERM_DEFS_STYLE);
      height += 4 + ADJUSTMENT_BOX + 4 + defsHeight;
    }
    return { inner, headHeight, textHeight, height };
  };

  // Rows of the grid: a full-width card alone, otherwise two cards side by side.
  type Cell = { index: number; column: number; full: boolean; width: number; x: number };
  const rows: Cell[][] = [];
  let pending: Cell | null = null;
  terms.forEach((term, index) => {
    if (isFull(term)) {
      if (pending) rows.push([pending]);
      pending = null;
      rows.push([{ index, column: 0, full: true, width: opts.width, x: left }]);
      return;
    }
    if (!pending) {
      pending = { index, column: 0, full: false, width: halfWidth, x: left };
    } else {
      rows.push([pending, { index, column: 1, full: false, width: halfWidth, x: left + halfWidth + TERM_COLUMN_GAP }]);
      pending = null;
    }
  });
  // A card left alone at the end takes the full width.
  if (pending) rows.push([{ ...(pending as Cell), full: false, width: opts.width }]);

  const rowHeights = rows.map((row) => Math.max(...row.map((cell) => measure(terms[cell.index], cell.width).height)));
  const total = TERMS_HEADING_HEIGHT + rowHeights.reduce((a, b) => a + b + TERM_ROW_GAP, 0) - TERM_ROW_GAP;
  const startsOnNewPage = opts.startY + total > opts.pageBottom && opts.startY > opts.pageTop;

  let page = startsOnNewPage ? 1 : 0;
  let y = startsOnNewPage ? opts.pageTop : opts.startY;
  const headingPage = page;
  const headingTop = y;
  y += TERMS_HEADING_HEIGHT;

  const placements: TermPlacement[] = [];
  rows.forEach((row, r) => {
    const height = rowHeights[r];
    if (y + height > opts.pageBottom && y > opts.pageTop) {
      page += 1;
      y = opts.pageTop;
    }
    const top = y;
    row.forEach((cell) => {
      const m = measure(terms[cell.index], cell.width);
      const titleTop = top + TERM_CARD_PAD + 2;
      const textTop = top + TERM_CARD_PAD + m.headHeight + TERM_TEXT_GAP;
      let adjustment: TermPlacement['adjustment'];
      if (cell.full) {
        const boxTop = textTop + m.textHeight + 4;
        adjustment = { boxTop, boxHeight: ADJUSTMENT_BOX, defsTop: boxTop + ADJUSTMENT_BOX + 4, defsWidth: m.inner };
      }
      placements[cell.index] = {
        index: cell.index,
        page,
        x: cell.x,
        width: cell.width,
        column: cell.column,
        fullWidth: cell.width === opts.width,
        top,
        titleTop,
        textTop,
        textWidth: m.inner,
        adjustment,
        bottom: top + height,
      };
    });
    y = top + height + TERM_ROW_GAP;
  });
  return { startsOnNewPage, headingPage, headingTop, placements, pageCount: page + 1 };
}
