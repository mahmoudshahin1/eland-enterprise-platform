// Import Center (generic import framework): workbook discovery.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 4.
//
// Finds every sheet, decides which ones to auto-exclude (Read Me / Instructions / Metadata /
// Notes / empty), detects the header row even when it is not row 1, and profiles the columns it
// finds there -- all from one streaming pass per sheet, so a 425,746-row sheet costs the same
// memory here as a 10-row one (only a bounded sample window is ever held).

import crypto from 'node:crypto';
import { listSheets, readRows, type WorkbookFile, type WorkbookRow } from './workbookReader';
import { normalizeDate, normalizeDecimal, type CellValue } from './normalize';

export type ExcludedReason = 'README' | 'INSTRUCTIONS' | 'METADATA' | 'NOTES' | 'EMPTY' | null;

export interface HeaderDetection {
  rowNumber: number;
  confidence: number;
  alternatives: { rowNumber: number; confidence: number }[];
}

export type ColumnValueType = 'code' | 'text' | 'decimal' | 'integer' | 'date' | 'boolean' | 'empty';

export interface ColumnProfile {
  key: string;
  header: string;
  index: number;
  nonEmpty: number;
  distinctSample: number;
  /** Distinct non-empty values over the WHOLE sheet, capped at DISTINCT_CAP + 1 (so "21" means
   * "more than 20"). Only set by discoverWorkbook's full streaming pass; absent after a manual
   * header-row re-profile. Used by sheet-type detection to tell a single-type sheet from a
   * mixed-type one that has the same headers (Cables vs All Materials). */
  distinctAll?: number;
  inferredType: ColumnValueType;
  samples: string[];
}

export interface SheetDiscovery {
  sheetIndex: number;
  sheetName: string;
  /** Non-empty rows, including the header row if one was detected. */
  rowCount: number;
  /** Non-empty rows strictly after the detected header row; 0 when no header was detected. */
  dataRowCount: number;
  maxColumns: number;
  excludedReason: ExcludedReason;
  header: HeaderDetection | null;
  columns: ColumnProfile[];
  sample: { rowNumber: number; cells: CellValue[] }[];
}

export interface WorkbookDiscovery {
  sheets: SheetDiscovery[];
  fingerprint: {
    sheetNames: string[];
    headerHashes: Record<string, string>;
  };
}

const DETECTION_WINDOW = 200;
const HEADER_CANDIDATE_ROWS = 30;
const LOOKAHEAD_ROWS = 10;
export const DISTINCT_CAP = 20;

const NAME_EXCLUSIONS: { pattern: RegExp; reason: ExcludedReason }[] = [
  { pattern: /^read\s?me$/i, reason: 'README' },
  { pattern: /^\u0627\u0642\u0631\u0623\u0646\u064a$/, reason: 'README' },
  { pattern: /^instructions?$/i, reason: 'INSTRUCTIONS' },
  { pattern: /^\u062a\u0639\u0644\u064a\u0645\u0627\u062a$/, reason: 'INSTRUCTIONS' },
  { pattern: /^metadata$/i, reason: 'METADATA' },
  { pattern: /^(about|info|cover)$/i, reason: 'METADATA' },
  { pattern: /^notes?$/i, reason: 'NOTES' },
  { pattern: /^\u0645\u0644\u0627\u062d\u0638\u0627\u062a$/, reason: 'NOTES' },
];

function isBlank(v: CellValue): boolean {
  return v === null || v === undefined || v === '';
}

/**
 * Decides whether a sheet should be excluded from import by default: by its name (Read Me,
 * Instructions, Metadata, Notes and their Arabic equivalents, plus a few common English
 * synonyms), by having no non-empty rows at all, or by its content shape -- very few used
 * columns and mostly long prose, the signature of a free-text notes sheet whatever it is named.
 */
export function classifyExclusion(name: string, rows: WorkbookRow[]): ExcludedReason {
  const trimmedName = name.trim();
  for (const { pattern, reason } of NAME_EXCLUSIONS) {
    if (pattern.test(trimmedName)) return reason;
  }
  if (rows.length === 0) return 'EMPTY';

  const usedColumns = new Set<number>();
  let nonEmptyCells = 0;
  let proseCells = 0;
  for (const row of rows) {
    row.cells.forEach((cell, index) => {
      if (isBlank(cell)) return;
      usedColumns.add(index);
      nonEmptyCells += 1;
      if (typeof cell === 'string' && cell.trim().length > 25) proseCells += 1;
    });
  }
  if (nonEmptyCells === 0) return 'EMPTY';
  if (usedColumns.size <= 2 && proseCells / nonEmptyCells >= 0.6) return 'INSTRUCTIONS';
  return null;
}

function cellTextRatio(cells: CellValue[]): { textRatio: number; nonEmptyShare: number; distinctRatio: number } {
  const nonEmpty = cells.filter((c) => !isBlank(c));
  if (nonEmpty.length === 0) return { textRatio: 0, nonEmptyShare: 0, distinctRatio: 0 };
  const textCount = nonEmpty.filter((c) => typeof c === 'string' && Number.isNaN(Number(c))).length;
  const distinct = new Set(nonEmpty.map((c) => String(c))).size;
  return {
    textRatio: textCount / nonEmpty.length,
    nonEmptyShare: nonEmpty.length / cells.length,
    distinctRatio: distinct / nonEmpty.length,
  };
}

function numericRatio(cells: CellValue[]): number {
  const nonEmpty = cells.filter((c) => !isBlank(c));
  if (nonEmpty.length === 0) return 0;
  const numeric = nonEmpty.filter((c) => typeof c === 'number' || (typeof c === 'string' && !Number.isNaN(Number(c)) && c.trim() !== ''));
  return numeric.length / nonEmpty.length;
}

/**
 * Scores every candidate row in the first HEADER_CANDIDATE_ROWS rows of the buffer and returns
 * the best one with its confidence and the next few runners-up as alternatives. A row that looks
 * mostly like text, has few repeated values, and is followed by rows that look more numeric than
 * it does, scores highest -- the shape of a header row sitting above tabular data. Confidence
 * below 0.6 means the caller's UI should ask for manual header-row selection rather than trust
 * this pick silently.
 */
export function detectHeaderRow(rows: WorkbookRow[]): HeaderDetection | null {
  if (rows.length === 0) return null;
  const candidates = rows.slice(0, HEADER_CANDIDATE_ROWS);
  const columnCount = Math.max(1, ...rows.map((r) => r.cells.length));

  const scored = candidates.map((candidate) => {
    const { textRatio, nonEmptyShare, distinctRatio } = cellTextRatio(candidate.cells);
    const below = rows.filter((r) => r.rowNumber > candidate.rowNumber).slice(0, LOOKAHEAD_ROWS);
    const belowNumeric = below.length ? below.reduce((sum, r) => sum + numericRatio(r.cells), 0) / below.length : 0;
    const candidateNumeric = numericRatio(candidate.cells);
    const numericContrast = below.length ? Math.max(0, belowNumeric - candidateNumeric) : 0;
    const fillBonus = Math.min(1, candidate.cells.filter((c) => !isBlank(c)).length / columnCount);

    const confidence =
      0.35 * textRatio +
      0.25 * distinctRatio +
      0.25 * numericContrast +
      0.1 * nonEmptyShare +
      0.05 * fillBonus;

    return { rowNumber: candidate.rowNumber, confidence: Math.max(0, Math.min(1, confidence)) };
  });

  scored.sort((a, b) => b.confidence - a.confidence);
  const [best, ...rest] = scored;
  if (!best) return null;
  return {
    rowNumber: best.rowNumber,
    confidence: best.confidence,
    alternatives: rest.filter((s) => s.confidence > 0.1).slice(0, 3),
  };
}

function inferColumnType(values: CellValue[]): ColumnValueType {
  const nonEmpty = values.filter((v) => !isBlank(v));
  if (nonEmpty.length === 0) return 'empty';

  const allBoolean = nonEmpty.every(
    (v) => typeof v === 'boolean' || ['yes', 'no', 'true', 'false', 'x'].includes(String(v).trim().toLowerCase())
  );
  if (allBoolean) return 'boolean';

  const allDates = nonEmpty.every((v) => !normalizeDate(v).issue && normalizeDate(v).value !== null);
  if (allDates) return 'date';

  const decimals = nonEmpty.map((v) => normalizeDecimal(v));
  const allNumeric = decimals.every((d) => d !== null);
  if (allNumeric) {
    const allIntegers = decimals.every((d) => d !== null && !d.includes('.'));
    return allIntegers ? 'integer' : 'decimal';
  }

  // A "code" reads like a material/drum/component number: short, no spaces, usually mixes
  // letters and digits (or is a pure run of digits read as text, e.g. a zero-padded code).
  const looksLikeCode = nonEmpty.every((v) => {
    const s = String(v).trim();
    return s.length > 0 && s.length <= 24 && !/\s/.test(s);
  });
  if (looksLikeCode) return 'code';

  return 'text';
}

function profileColumns(
  headerCells: CellValue[],
  dataRows: WorkbookRow[],
  maxColumns: number,
  distinctAll?: Map<number, Set<string>>
): ColumnProfile[] {
  const seenKeys = new Map<string, number>();
  const profiles: ColumnProfile[] = [];
  for (let index = 0; index < maxColumns; index++) {
    const rawHeader = headerCells[index];
    const headerText = isBlank(rawHeader) ? '' : String(rawHeader).trim();
    let key: string;
    if (!headerText) {
      key = `Column ${index + 1}`;
    } else {
      const seenCount = seenKeys.get(headerText) ?? 0;
      seenKeys.set(headerText, seenCount + 1);
      key = seenCount === 0 ? headerText : `${headerText} (${seenCount + 1})`;
    }

    const columnValues = dataRows.map((r) => r.cells[index] ?? null);
    const nonEmptyValues = columnValues.filter((v) => !isBlank(v));
    const distinctValues = Array.from(new Set(nonEmptyValues.map((v) => String(v))));

    profiles.push({
      key,
      header: headerText,
      index,
      nonEmpty: nonEmptyValues.length,
      distinctSample: distinctValues.length,
      ...(distinctAll ? { distinctAll: distinctAll.get(index)?.size ?? 0 } : {}),
      inferredType: inferColumnType(columnValues),
      samples: distinctValues.slice(0, 5),
    });
  }
  return profiles;
}

function hashHeader(cells: CellValue[]): string {
  return crypto.createHash('sha256').update(JSON.stringify(cells.map((c) => (isBlank(c) ? '' : String(c))))).digest('hex');
}

/**
 * Re-profiles a sheet's columns from an admin-chosen header row (PATCH .../sheets/:id,
 * headerRowNumber) rather than the one detectHeaderRow guessed. `rows` must start at the chosen
 * header row (the caller streams from exactly that row via readRows' `fromRow` option); a
 * manually chosen row is always treated as fully confident, so this never rescales or second-
 * guesses it against alternatives.
 */
export function profileColumnsAtHeaderRow(
  rows: WorkbookRow[],
  headerRowNumber: number,
  sampleRows = 50
): { columns: ColumnProfile[]; sample: { rowNumber: number; cells: CellValue[] }[] } {
  const headerRow = rows.find((r) => r.rowNumber === headerRowNumber);
  const dataRows = rows.filter((r) => r.rowNumber > headerRowNumber);
  const maxColumns = Math.max(1, ...rows.map((r) => r.cells.length));
  const columns = profileColumns(headerRow?.cells ?? [], dataRows, maxColumns);
  return {
    columns,
    sample: dataRows.slice(0, sampleRows).map((r) => ({ rowNumber: r.rowNumber, cells: r.cells })),
  };
}

export async function discoverWorkbook(file: WorkbookFile, opts?: { sampleRows?: number }): Promise<WorkbookDiscovery> {
  const sampleRows = opts?.sampleRows ?? 50;
  const sheetList = await listSheets(file);
  const sheets: SheetDiscovery[] = [];
  const headerHashes: Record<string, string> = {};

  for (const sheet of sheetList) {
    const buffer: WorkbookRow[] = [];
    let totalNonEmptyRows = 0;
    let maxColumns = 0;
    // Whole-sheet distinct-value tracking (capped). Rows inside the detection window are added
    // after the header row is known; rows past it are added as they stream by.
    const distinctAll = new Map<number, Set<string>>();
    const track = (row: WorkbookRow) => {
      row.cells.forEach((cell, index) => {
        if (isBlank(cell)) return;
        let set = distinctAll.get(index);
        if (!set) distinctAll.set(index, (set = new Set()));
        if (set.size <= DISTINCT_CAP) set.add(String(cell));
      });
    };

    for await (const row of readRows(file, sheet.index)) {
      totalNonEmptyRows += 1;
      maxColumns = Math.max(maxColumns, row.cells.length);
      if (buffer.length < DETECTION_WINDOW) buffer.push(row);
      else track(row);
    }

    const excludedReason = classifyExclusion(sheet.name, buffer);
    let header: HeaderDetection | null = null;
    let columns: ColumnProfile[] = [];
    let dataRowCount = 0;

    if (!excludedReason && buffer.length > 0) {
      header = detectHeaderRow(buffer);
      if (header) {
        const headerRow = buffer.find((r) => r.rowNumber === header!.rowNumber);
        const dataRowsInBuffer = buffer.filter((r) => r.rowNumber > header!.rowNumber);
        for (const r of dataRowsInBuffer) track(r);
        columns = profileColumns(headerRow?.cells ?? [], dataRowsInBuffer, maxColumns, distinctAll);
        const rowsAtOrBeforeHeaderInBuffer = buffer.filter((r) => r.rowNumber <= header!.rowNumber).length;
        dataRowCount = totalNonEmptyRows - rowsAtOrBeforeHeaderInBuffer;
        headerHashes[sheet.name] = hashHeader(headerRow?.cells ?? []);
      }
    }

    sheets.push({
      sheetIndex: sheet.index,
      sheetName: sheet.name,
      rowCount: totalNonEmptyRows,
      dataRowCount,
      maxColumns,
      excludedReason,
      header,
      columns,
      sample: buffer.slice(0, sampleRows).map((r) => ({ rowNumber: r.rowNumber, cells: r.cells })),
    });
  }

  return {
    sheets,
    fingerprint: {
      sheetNames: sheetList.map((s) => s.name),
      headerHashes,
    },
  };
}
