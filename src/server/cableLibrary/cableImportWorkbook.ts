/**
 * Reading the cable import workbook into cell tables (R13-14.1). The tables keep the sheet's own positions: row index + 1 is the Excel row
 * number, whatever the used range starts at and however many blank rows there are. Every cell keeps its real value (never the displayed
 * text), and an Excel error or a formula with no saved result is marked, never read as empty.
 */
import * as XLSX from 'xlsx';
import { issue } from '../../platform/errors/domainError';
import { IMPORT_BOM_MAX_LINES, IMPORT_BOM_SHEET, IMPORT_CABLES_SHEET, IMPORT_MAX_ROWS, IMPORT_MAX_SHEET_ROWS } from '../../domain/cableLibrary/cableImport';
import type { ImportCell } from '../../domain/cableLibrary/importCells';

/** Its own options (other readers keep theirs): formulas and empty stubs are needed to see a formula that has no saved result. One row past the limit is read, so a longer sheet is seen. */
const IMPORT_READ_OPTIONS = { type: 'buffer', sheetRows: IMPORT_MAX_SHEET_ROWS + 1, cellFormula: true, sheetStubs: true, cellHTML: false } as const;

export interface CableImportWorkbook {
  cables: ImportCell[][];
  /** Null when the workbook has no BOM sheet. */
  bom: ImportCell[][] | null;
}

const EMPTY: ImportCell = { value: null, text: '' };

function importCellOf(cell: XLSX.CellObject): ImportCell | null {
  const text = cell.w ?? '';
  if (cell.t === 'e') return { value: null, text, error: true };
  if (cell.f !== undefined && (cell.t === 'z' || cell.v === undefined)) return { value: null, text: '', formulaWithoutValue: true };
  if (cell.t === 'z' || cell.v === undefined || cell.v === null) return null;
  const value = cell.v instanceof Date ? text : cell.v;
  return { value, text: text || String(value) };
}

function sheetTable(wb: XLSX.WorkBook, name: string): ImportCell[][] | null {
  const actual = wb.SheetNames.find((n) => n.trim().toLowerCase() === name.toLowerCase());
  if (!actual) return null;
  const sheet = wb.Sheets[actual];
  const filled: Array<{ r: number; c: number; cell: ImportCell }> = [];
  let lastRow = -1;
  for (const address of Object.keys(sheet)) {
    if (address.startsWith('!')) continue;
    const cell = importCellOf(sheet[address] as XLSX.CellObject);
    if (!cell) continue;
    const at = XLSX.utils.decode_cell(address);
    filled.push({ ...at, cell });
    lastRow = Math.max(lastRow, at.r);
  }
  // `!fullref` is the sheet's own extent when the reading stopped early: nothing is ever cut without saying so.
  const full = sheet['!fullref'] ?? sheet['!ref'];
  const extent = Math.max(lastRow, full ? XLSX.utils.decode_range(full).e.r : -1);
  if (extent >= IMPORT_MAX_SHEET_ROWS) {
    throw issue('VALIDATION_FAILED', `The "${name}" sheet goes down to row ${extent + 1}. At most ${IMPORT_MAX_ROWS} cables and ${IMPORT_BOM_MAX_LINES} BOM lines are imported at once: split the file, or delete the rows below your data, and upload it again.`);
  }
  const table: ImportCell[][] = Array.from({ length: lastRow + 1 }, () => []);
  for (const { r, c, cell } of filled) table[r][c] = cell;
  return table.map((row) => Array.from(row, (cell) => cell ?? EMPTY));
}

/** The two sheets of the template from the uploaded bytes. */
export function readCableImportWorkbook(bytes: Buffer): CableImportWorkbook {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, IMPORT_READ_OPTIONS);
  } catch {
    throw issue('VALIDATION_FAILED', 'The file could not be read as an Excel workbook.');
  }
  const cables = sheetTable(wb, IMPORT_CABLES_SHEET);
  if (!cables) throw issue('VALIDATION_FAILED', `The workbook has no "${IMPORT_CABLES_SHEET}" sheet. Start from the template.`);
  return { cables, bom: sheetTable(wb, IMPORT_BOM_SHEET) };
}
