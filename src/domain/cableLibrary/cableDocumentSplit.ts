/**
 * Splits a cable document into one entry per cable (pure; the server reads the file into rows or lines).
 *
 *   Tables (Excel, CSV): the header row names the columns (description, cores, size, insulation, diameter,
 *   weight, length …); each row below it is one cable. A sheet with no such header falls back to the RFQ
 *   intake reader (the longest text in each row is the description).
 *   Data sheets (a C2 design file, one cable per sheet): "Label | value" rows describe one cable.
 *   Text (PDF, TXT): a line that states cores × size starts a cable; "Cable 2" / "Item 3" headings start one
 *   too; "Label: value" lines and figures (diameter, kg/km, length) after it belong to that cable.
 */
import { extractBoqLines, normaliseUom } from '../rfqIntakeAgent';
import {
  applyCableField,
  cableFieldOf,
  cleanCableParams,
  describeCableParams,
  headerUnit,
  readCableFigures,
  readCableParameters,
  type CableFieldName,
  type CableParamKey,
  type CableParams,
} from './cableParameters';

/**
 * The most cables one upload may hold: the reader stops there and the bulk add takes no more, so a cable
 * the reader returned is never dropped on the way to the quotation.
 */
export const CABLE_UPLOAD_MAX_CABLES = 300;

/** What the engineer is told when an upload holds more cables than one upload may add. */
export function tooManyCablesMessage(count: number): string {
  return `At most ${CABLE_UPLOAD_MAX_CABLES} cables can be added at once; ${count} were sent. Add the rest in a second upload.`;
}

export interface CableDocumentEntry {
  /** 1-based position in the whole upload. */
  index: number;
  /** Where in the file: "cables.xlsx › Sheet1 · row 4", "list.pdf · page 1". */
  source: string;
  fileName: string;
  description: string;
  quantity: number | null;
  uom: string | null;
  /** Length in metres when the file states one with its unit. */
  lengthMeters: number | null;
  tolerancePercent: number | null;
  params: CableParams;
}

type Draft = Omit<CableDocumentEntry, 'index' | 'fileName'>;

const cellText = (v: unknown) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

function blankDraft(source: string): Draft {
  return { source, description: '', quantity: null, uom: null, lengthMeters: null, tolerancePercent: null, params: {} };
}

function lengthFrom(quantity: number | null, uom: string | null): number | null {
  if (quantity == null) return null;
  if (uom === 'M') return quantity;
  if (uom === 'KM') return quantity * 1000;
  return null;
}

function positiveNumber(text: string): number | null {
  const t = text.replace(/\s+/g, '');
  const n = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? Number(t.replace(/,/g, '')) : Number(t.replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Applies one named value (a table cell or a "Label: value" line) to a draft. */
function applyNamed(draft: Draft, field: CableFieldName, value: string, unitHint: 'M' | 'KM' | null) {
  if (!value) return;
  if (field === 'description') {
    if (!draft.description) draft.description = value;
    return;
  }
  if (field === 'length' || field === 'quantity') {
    const figures = readCableFigures(value);
    if (figures.lengthMeters && !unitHint) {
      draft.lengthMeters = figures.lengthMeters;
      draft.quantity = figures.lengthMeters;
      draft.uom = 'M';
      return;
    }
    const n = positiveNumber(value.match(/[\d.,\s]+/)?.[0] ?? '');
    if (n == null) return;
    draft.quantity = n;
    draft.uom = unitHint ?? draft.uom ?? (field === 'length' ? 'M' : null);
    draft.lengthMeters = lengthFrom(n, draft.uom);
    return;
  }
  if (field === 'unit') {
    draft.uom = normaliseUom(value);
    draft.lengthMeters = lengthFrom(draft.quantity, draft.uom);
    return;
  }
  if (field === 'tolerance') {
    const n = positiveNumber(value.match(/[\d.,]+/)?.[0] ?? '');
    if (n != null) draft.tolerancePercent = n;
    return;
  }
  applyCableField(draft.params, field as CableParamKey, value);
}

/** Description first, then the named values on top (a stated column wins over what the text implies). */
function finish(draft: Draft, fileName: string, index: number): CableDocumentEntry {
  const fromText = readCableParameters(draft.description);
  const params = cleanCableParams({ ...fromText, ...draft.params });
  const figures = readCableFigures(draft.description);
  const description = draft.description || describeCableParams(params);
  return {
    index,
    fileName,
    source: draft.source,
    description: description.slice(0, 500),
    quantity: draft.quantity,
    uom: draft.uom,
    lengthMeters: draft.lengthMeters ?? figures.lengthMeters ?? null,
    tolerancePercent: draft.tolerancePercent ?? figures.tolerancePercent ?? null,
    params,
  };
}

/** A trailing quantity on a text line: "… 4x240 mm2 - 1,500 m" gives the text and 1500 M. */
export function readTextQuantity(line: string): { text: string; quantity: number | null; uom: string | null } {
  const m = line.match(/[-–,;|]?\s*(\d[\d,]*(?:\.\d+)?)\s*(km|kms|m|mtr|mtrs|meters?|metres?)\s*$/i);
  if (!m || m.index === undefined || m.index === 0) return { text: line.trim(), quantity: null, uom: null };
  return { text: line.slice(0, m.index).trim(), quantity: positiveNumber(m[1]), uom: normaliseUom(m[2]) };
}

/** A draft is a cable when it states its construction (cores and size) or at least a description with a number. */
function isCable(entry: CableDocumentEntry): boolean {
  if (entry.params.cores && entry.params.sizeMm2) return true;
  return /\d/.test(entry.description) && Object.keys(entry.params).length >= 2;
}

/* ------------------------------ tables ------------------------------ */

interface HeaderMap {
  row: number;
  columns: Array<{ index: number; field: CableFieldName; unit: 'M' | 'KM' | null }>;
}

const STRONG_DESCRIPTION = /description|cable|specification|designation|size\s*&?\s*type/i;

function findHeader(rows: unknown[][]): HeaderMap | null {
  for (let r = 0; r < Math.min(rows.length, 30); r += 1) {
    const cells = (rows[r] || []).map(cellText);
    const columns = cells
      .map((c, index) => ({ index, field: cableFieldOf(c), unit: headerUnit(c) }))
      .filter((c): c is { index: number; field: CableFieldName; unit: 'M' | 'KM' | null } => c.field !== null);
    const fields = new Set(columns.map((c) => c.field));
    const names = fields.has('description') || (fields.has('cores') && fields.has('sizeMm2'));
    if (names && fields.size >= 2) {
      // "Item" or "Material" read as the description only when no column is named for it.
      const descriptions = columns.filter((c) => c.field === 'description');
      const strong = descriptions.find((c) => STRONG_DESCRIPTION.test(cells[c.index]));
      const keep = strong ?? descriptions[descriptions.length - 1];
      return { row: r, columns: columns.filter((c) => c.field !== 'description' || c === keep) };
    }
  }
  return null;
}

/** "Label | value" rows: a data sheet describing one cable. */
function readDataSheet(rows: unknown[][], source: string): Draft | null {
  const draft = blankDraft(source);
  let named = 0;
  for (const row of rows) {
    const cells = (row || []).map(cellText).filter(Boolean);
    if (cells.length < 2) continue;
    const field = cableFieldOf(cells[0]);
    if (!field) continue;
    applyNamed(draft, field, cells.slice(1).join(' '), headerUnit(cells[0]));
    named += 1;
  }
  return named >= 3 ? draft : null;
}

export function splitCableTable(rows: unknown[][], fileName: string, sheetLabel: string): { entries: CableDocumentEntry[]; warnings: string[] } {
  const warnings: string[] = [];
  const where = sheetLabel ? `${fileName} › ${sheetLabel}` : fileName;
  const header = findHeader(rows);
  const entries: CableDocumentEntry[] = [];
  if (header) {
    for (let r = header.row + 1; r < rows.length; r += 1) {
      const cells = (rows[r] || []).map(cellText);
      if (cells.every((c) => !c)) continue;
      const draft = blankDraft(`${where} · row ${r + 1}`);
      for (const col of header.columns) applyNamed(draft, col.field, cells[col.index] ?? '', col.unit);
      const entry = finish(draft, fileName, entries.length + 1);
      if (isCable(entry)) entries.push(entry);
    }
  } else {
    const sheet = readDataSheet(rows, where);
    if (sheet) {
      const entry = finish(sheet, fileName, 1);
      if (isCable(entry)) entries.push(entry);
    } else {
      const boq = extractBoqLines(rows, where);
      for (const line of boq.lines) {
        const draft = blankDraft(line.source || where);
        draft.description = line.text;
        draft.quantity = line.quantity ?? null;
        draft.uom = normaliseUom(line.uom);
        draft.lengthMeters = lengthFrom(draft.quantity, draft.uom);
        const entry = finish(draft, fileName, entries.length + 1);
        if (isCable(entry)) entries.push(entry);
      }
    }
  }
  if (entries.length === 0) warnings.push(`${where}: no cables were found.`);
  return { entries, warnings };
}

/* ------------------------------ text ------------------------------ */

const HEADING = /^\s*(cable|item|line|pos(?:ition)?|no\.?)\s*(?:no\.?\s*)?[#:]?\s*\d+\b[:.)\s-]*(.*)$/i;
const LABEL_VALUE = /^\s*([A-Za-z][A-Za-z ./()²0-9-]{1,40}?)\s*[:=]\s*(.+)$/;

/** Lines of text (a PDF page, a pasted list) into cables. `lines` carry their page for the source label. */
export function splitCableText(lines: Array<{ text: string; page?: number }>, fileName: string): { entries: CableDocumentEntry[]; warnings: string[] } {
  const drafts: Array<{ draft: Draft; fromHeading: boolean; hasConstruction: boolean }> = [];
  const where = (page?: number) => (page ? `${fileName} · page ${page}` : fileName);
  const current = () => drafts[drafts.length - 1];

  for (const { text: raw, page } of lines) {
    const text = cellText(raw);
    if (!text) continue;
    const heading = text.match(HEADING);
    const parsed = readCableParameters(text);
    const hasConstruction = Boolean(parsed.cores && parsed.sizeMm2);
    const labelValue = text.match(LABEL_VALUE);
    const labelField = labelValue ? cableFieldOf(labelValue[1]) : null;

    if (heading) {
      const draft = blankDraft(`${where(page)}`);
      const rest = cellText(heading[2]);
      const restParsed = readCableParameters(rest);
      if (rest && restParsed.cores && restParsed.sizeMm2) draft.description = readTextQuantity(rest).text;
      drafts.push({ draft, fromHeading: true, hasConstruction: Boolean(draft.description) });
      if (draft.description) {
        const q = readTextQuantity(rest);
        if (q.quantity != null) applyNamed(draft, 'quantity', `${q.quantity} ${q.uom ?? ''}`.trim(), null);
      }
      continue;
    }
    if (labelField && labelValue) {
      const cur = current();
      if (cur) {
        if (labelField === 'description' && !cur.hasConstruction) {
          cur.draft.description = cellText(labelValue[2]);
          cur.hasConstruction = Boolean(readCableParameters(cur.draft.description).sizeMm2);
        } else applyNamed(cur.draft, labelField, cellText(labelValue[2]), headerUnit(labelValue[1]));
      } else if (labelField === 'description') {
        const draft = blankDraft(where(page));
        draft.description = cellText(labelValue[2]);
        drafts.push({ draft, fromHeading: false, hasConstruction: Boolean(readCableParameters(draft.description).sizeMm2) });
      }
      continue;
    }
    if (hasConstruction) {
      const cur = current();
      const q = readTextQuantity(text);
      if (cur && cur.fromHeading && !cur.hasConstruction) {
        cur.draft.description = q.text;
        cur.hasConstruction = true;
        if (q.quantity != null) applyNamed(cur.draft, 'quantity', `${q.quantity} ${q.uom ?? ''}`.trim(), null);
      } else {
        const draft = blankDraft(where(page));
        draft.description = q.text;
        if (q.quantity != null) applyNamed(draft, 'quantity', `${q.quantity} ${q.uom ?? ''}`.trim(), null);
        drafts.push({ draft, fromHeading: false, hasConstruction: true });
      }
      continue;
    }
    // A line of figures under the cable: diameter, weight, length, tolerance.
    const cur = current();
    if (cur) {
      const figures = readCableFigures(text);
      if (figures.outerDiameterMm && !cur.draft.params.outerDiameterMm) cur.draft.params.outerDiameterMm = figures.outerDiameterMm;
      if (figures.approxWeightKgKm && !cur.draft.params.approxWeightKgKm) cur.draft.params.approxWeightKgKm = figures.approxWeightKgKm;
      if (figures.tolerancePercent && cur.draft.tolerancePercent == null) cur.draft.tolerancePercent = figures.tolerancePercent;
    }
  }

  const entries: CableDocumentEntry[] = [];
  for (const { draft } of drafts) {
    const entry = finish(draft, fileName, entries.length + 1);
    if (isCable(entry)) entries.push(entry);
  }
  return { entries, warnings: entries.length ? [] : [`${fileName}: no cables were found.`] };
}

/** Numbers the entries of several files 1..n in upload order. */
export function numberEntries(groups: CableDocumentEntry[][]): CableDocumentEntry[] {
  return groups.flat().map((e, i) => ({ ...e, index: i + 1 }));
}

export type { CableParams };
export { describeCableParams };
