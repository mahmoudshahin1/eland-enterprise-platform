/**
 * The two drum sheets of the cable import workbook (pure). R13-14.6.
 *
 *   "Drums"        Drum Master data: new drums and changed drums, in the columns of the drum template. An empty cell changes nothing.
 *   "Cable drums"  which cable goes on which drum: Material No., Drum Code, Length per drum (m), Default (Yes or empty).
 *
 * Both sheets are optional. Cells are read with the rules of the cable sheet (real values, nothing guessed); what a drum row means is
 * decided by the Drum Master's own classification (drumMasterExcelImport). Units are those of the Drum Master (mm, kg). No prices.
 */
import type { DrumMasterRecord } from '../../types';
import { APPROVED_DRUM_TEMPLATE_HEADERS, OPTIONAL_DRUM_TEMPLATE_HEADERS, classifyDrumExcelRows, type DrumExcelPreviewRow } from '../drumMasterExcelImport';
import { columnIndex, duplicateColumnProblems, faultsOfRow, headerOf, missingColumns, unreadColumnNotes } from './cableImport';
import { cellNumber, cellText, isBlankCell } from './importCells';

export const IMPORT_DRUMS_SHEET = 'Drums';
export const IMPORT_CABLE_DRUMS_SHEET = 'Cable drums';

/** The drum template's columns in order, then its optional lagged columns. */
export const IMPORT_DRUM_COLUMNS = [...APPROVED_DRUM_TEMPLATE_HEADERS, ...OPTIONAL_DRUM_TEMPLATE_HEADERS] as const;
export type ImportDrumColumn = (typeof IMPORT_DRUM_COLUMNS)[number];

export const IMPORT_CABLE_DRUM_COLUMNS = ['Material No.', 'Drum Code', 'Length per drum (m)', 'Default'] as const;

export const IMPORT_MAX_DRUMS = 2000;
export const IMPORT_MAX_CABLE_DRUM_ROWS = 10000;

const TEXT_DRUM_COLUMNS: readonly ImportDrumColumn[] = ['Drum Code', 'Description'];

export interface ImportDrumRow {
  /** The row number in the file. */
  sheetRow: number;
  drumCode: string;
  /** Every template column as read; '' = not given. Numbers are plain numbers. */
  values: Record<ImportDrumColumn, string>;
}

export interface ImportCableDrumRow {
  sheetRow: number;
  materialNumber: string;
  drumCode: string;
  lengthM: number;
  isDefault: boolean;
}

export interface ReadSheetResult<T> {
  missingColumns: string[];
  rows: T[];
  problems: string[];
  notes: string[];
}

const empty = <T>(): ReadSheetResult<T> => ({ missingColumns: [], rows: [], problems: [], notes: [] });

/** A sheet with no cell at all, or only its (complete) header row, says nothing. */
function headerFaults<T>(table: ReadonlyArray<readonly unknown[]>, required: readonly string[], known: readonly string[], sheet: string): { at: number; result: ReadSheetResult<T> | null } {
  const { header, at } = headerOf(table);
  if (table.every((row) => (row ?? []).every(isBlankCell))) return { at, result: empty<T>() };
  const missing = missingColumns(header, required);
  if (missing.length) return { at, result: { ...empty<T>(), missingColumns: missing } };
  const twice = duplicateColumnProblems(header, known, sheet);
  return { at, result: twice.length ? { ...empty<T>(), problems: twice } : null };
}

export function readImportDrumRows(table: ReadonlyArray<readonly unknown[]>): ReadSheetResult<ImportDrumRow> {
  const { at: headerAt, result } = headerFaults<ImportDrumRow>(table, APPROVED_DRUM_TEMPLATE_HEADERS, IMPORT_DRUM_COLUMNS, IMPORT_DRUMS_SHEET);
  if (result) return result;
  const at = columnIndex(table[headerAt]);
  // The lagged columns are optional: one that is not in the header is read as empty.
  const columns = IMPORT_DRUM_COLUMNS.filter((c) => at(c) >= 0);
  const out = empty<ImportDrumRow>();
  const seen = new Map<string, number>();
  for (let r = headerAt + 1; r < table.length; r += 1) {
    const raw = table[r] ?? [];
    if (raw.every(isBlankCell)) continue;
    const sheetRow = r + 1;
    const faults = faultsOfRow(raw, columns, at, IMPORT_DRUMS_SHEET, sheetRow);
    if (faults.length) {
      out.problems.push(...faults);
      continue;
    }
    const values = Object.fromEntries(IMPORT_DRUM_COLUMNS.map((c) => [c, ''])) as Record<ImportDrumColumn, string>;
    let readable = true;
    for (const column of columns) {
      if (TEXT_DRUM_COLUMNS.includes(column)) {
        values[column] = cellText(raw[at(column)]);
        continue;
      }
      const n = cellNumber(raw[at(column)]);
      if (n.ok === false) {
        out.problems.push(`Sheet "${IMPORT_DRUMS_SHEET}", row ${sheetRow}, column ${column}: ${n.reason}`);
        readable = false;
      } else values[column] = n.value === null ? '' : String(n.value);
    }
    if (!readable) continue;
    const drumCode = values['Drum Code'];
    if (!drumCode) {
      out.problems.push(`Sheet "${IMPORT_DRUMS_SHEET}", row ${sheetRow}: the Drum Code is empty.`);
      continue;
    }
    const first = seen.get(drumCode.toUpperCase());
    if (first !== undefined) {
      out.problems.push(`Sheet "${IMPORT_DRUMS_SHEET}", row ${sheetRow}: Drum Code ${drumCode} is already on row ${first}.`);
      continue;
    }
    seen.set(drumCode.toUpperCase(), sheetRow);
    out.rows.push({ sheetRow, drumCode, values });
  }
  if (out.rows.length > IMPORT_MAX_DRUMS) out.problems.push(`The "${IMPORT_DRUMS_SHEET}" sheet has ${out.rows.length} drums; at most ${IMPORT_MAX_DRUMS} are imported at once.`);
  out.notes = unreadColumnNotes(table, headerAt, IMPORT_DRUM_COLUMNS, `${IMPORT_DRUMS_SHEET} sheet: c`);
  return out;
}

/** The row in the shape the Drum Master's classification reads: numbers as numbers, an empty cell empty. */
export function drumExcelRow(values: Record<string, string | undefined>): Record<string, unknown> {
  return Object.fromEntries(
    IMPORT_DRUM_COLUMNS.map((column) => {
      const stored = values[column] ?? '';
      return [column, stored === '' || TEXT_DRUM_COLUMNS.includes(column) ? stored : Number(stored)];
    })
  );
}

/** The Drum Master's classification of staged or freshly read drum rows, carrying the file's row numbers. */
export function classifyImportDrums(rows: ReadonlyArray<{ sheetRow: number; values: Record<string, string | undefined> }>, existing: DrumMasterRecord[], batchNumber?: string): DrumExcelPreviewRow[] {
  return classifyDrumExcelRows({ rows: rows.map((r) => drumExcelRow(r.values)), existing, batchNumber, nowIso: new Date().toISOString() }).map((r, i) => ({ ...r, rowNumber: rows[i].sheetRow }));
}

export const drumRowProblem = (r: DrumExcelPreviewRow): string => `Sheet "${IMPORT_DRUMS_SHEET}", row ${r.rowNumber}${r.drumCode ? ` (${r.drumCode})` : ''}: ${r.errors.map((e) => e.message).join(' ')}`;

/** The rows of each cable, by upper-case material number, in file order. */
export function groupByCable<T extends { materialNumber: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const key = r.materialNumber.toUpperCase();
    const list = out.get(key);
    if (list) list.push(r);
    else out.set(key, [r]);
  }
  return out;
}

const listOfRows = (rows: readonly number[]) => (rows.length === 1 ? `row ${rows[0]}` : `rows ${rows.slice(0, -1).join(', ')} and ${rows[rows.length - 1]}`);

export function readImportCableDrumRows(table: ReadonlyArray<readonly unknown[]>): ReadSheetResult<ImportCableDrumRow> {
  const { at: headerAt, result } = headerFaults<ImportCableDrumRow>(table, IMPORT_CABLE_DRUM_COLUMNS, IMPORT_CABLE_DRUM_COLUMNS, IMPORT_CABLE_DRUMS_SHEET);
  if (result) return result;
  const at = columnIndex(table[headerAt]);
  const out = empty<ImportCableDrumRow>();
  const seen = new Map<string, number>();
  for (let r = headerAt + 1; r < table.length; r += 1) {
    const raw = table[r] ?? [];
    if (raw.every(isBlankCell)) continue;
    const sheetRow = r + 1;
    const where = `Sheet "${IMPORT_CABLE_DRUMS_SHEET}", row ${sheetRow}`;
    const faults = faultsOfRow(raw, IMPORT_CABLE_DRUM_COLUMNS, at, IMPORT_CABLE_DRUMS_SHEET, sheetRow);
    if (faults.length) {
      out.problems.push(...faults);
      continue;
    }
    const materialNumber = cellText(raw[at('Material No.')]);
    const drumCode = cellText(raw[at('Drum Code')]);
    const length = cellNumber(raw[at('Length per drum (m)')]);
    const mark = cellText(raw[at('Default')]);
    if (!materialNumber || !drumCode) {
      out.problems.push(`${where}: the Material No. and the Drum Code are both needed.`);
      continue;
    }
    if (length.ok === false) {
      out.problems.push(`${where}, column Length per drum (m): ${length.reason}`);
      continue;
    }
    if (length.value === null || !(length.value > 0)) {
      out.problems.push(`${where}, column Length per drum (m): the value must be a number above zero.`);
      continue;
    }
    if (mark && mark.toLowerCase() !== 'yes') {
      out.problems.push(`${where}, column Default: write Yes or leave the cell empty.`);
      continue;
    }
    const key = JSON.stringify([materialNumber.toUpperCase(), drumCode.toUpperCase(), length.value]);
    const first = seen.get(key);
    if (first !== undefined) {
      out.problems.push(`${where}: ${materialNumber} already has drum ${drumCode} with ${length.value} m on row ${first}.`);
      continue;
    }
    seen.set(key, sheetRow);
    out.rows.push({ sheetRow, materialNumber, drumCode, lengthM: length.value, isDefault: mark !== '' });
  }
  // One default per cable. A cable with a single row has it by itself. Only said when every row could be read.
  if (out.problems.length === 0) {
    for (const lines of groupByCable(out.rows).values()) {
      if (lines.length === 1) {
        lines[0].isDefault = true;
        continue;
      }
      const marked = lines.filter((l) => l.isDefault);
      const material = lines[0].materialNumber;
      if (marked.length === 0) out.problems.push(`Sheet "${IMPORT_CABLE_DRUMS_SHEET}", ${listOfRows(lines.map((l) => l.sheetRow))}: ${material} has several drums and none is the default. Write Yes in the Default column of one of them.`);
      if (marked.length > 1) out.problems.push(`Sheet "${IMPORT_CABLE_DRUMS_SHEET}", ${listOfRows(marked.map((l) => l.sheetRow))}: ${material} has more than one default. Only one drum is the default.`);
    }
  }
  if (out.rows.length > IMPORT_MAX_CABLE_DRUM_ROWS) out.problems.push(`The "${IMPORT_CABLE_DRUMS_SHEET}" sheet has ${out.rows.length} rows; at most ${IMPORT_MAX_CABLE_DRUM_ROWS} are imported at once.`);
  out.notes = unreadColumnNotes(table, headerAt, IMPORT_CABLE_DRUM_COLUMNS, `${IMPORT_CABLE_DRUMS_SHEET} sheet: c`);
  return out;
}
