/**
 * Reading the cable import workbook into cell tables (R13-14.1). The tables keep the sheet's own positions: row index + 1 is the Excel row
 * number, whatever the used range starts at and however many blank rows there are. Every cell keeps its real value (never the displayed
 * text), and an Excel error or a formula with no saved result is marked, never read as empty.
 */
import * as XLSX from 'xlsx';
import { ImportFileSecurityError } from '../../services/importFileSecurity';
import { readUploadedWorkbook } from '../safeWorkbook';
import { issue } from '../../platform/errors/domainError';
import { IMPORT_BOM_MAX_LINES, IMPORT_BOM_SHEET, IMPORT_CABLES_SHEET, IMPORT_MAX_ROWS, IMPORT_MAX_SHEET_ROWS } from '../../domain/cableLibrary/cableImport';
import type { ImportCell } from '../../domain/cableLibrary/importCells';
import { IMPORT_CABLE_DRUMS_SHEET, IMPORT_DRUMS_SHEET } from '../../domain/cableLibrary/importDrumSheets';
import type { SheetMerge } from '../../domain/cableLibrary/importSheetLayout';

/** Its own options (other readers keep theirs): formulas and empty stubs are needed to see a formula that has no saved result. One row past the limit is read, so a longer sheet is seen. */
// Formats and dates are read to know a date from a number; cellStyles is what makes hidden rows readable.
const IMPORT_READ_OPTIONS = { type: 'buffer', sheetRows: IMPORT_MAX_SHEET_ROWS + 1, cellFormula: true, sheetStubs: true, cellHTML: false, cellNF: true, cellDates: true, cellStyles: true } as const;

export interface SheetLayout {
  merges: SheetMerge[];
  /** Indexes (from 0) of the rows hidden in the sheet. */
  hiddenRows: number[];
}

export interface CableImportWorkbook {
  cables: ImportCell[][];
  /** Null when the workbook has no BOM sheet. */
  bom: ImportCell[][] | null;
  /** R13-14.6: null when the workbook has no such sheet. */
  drums: ImportCell[][] | null;
  cableDrums: ImportCell[][] | null;
  layout: { cables: SheetLayout; bom: SheetLayout; drums: SheetLayout; cableDrums: SheetLayout };
  /** Other sheets that hold values: named to the uploader and the approver, not read. */
  otherSheets: string[];
  /** Other sheets the file names but that could not be read at all. */
  unreadableSheets: string[];
}

const EMPTY: ImportCell = { value: null, text: '' };

function importCellOf(cell: XLSX.CellObject): ImportCell | null {
  const text = cell.w ?? '';
  if (cell.t === 'e') return { value: null, text, error: true };
  if (cell.f !== undefined && (cell.t === 'z' || cell.v === undefined)) return { value: null, text: '', formulaWithoutValue: true };
  if (cell.t === 'z' || cell.v === undefined || cell.v === null) return null;
  if (cell.t === 'd' || cell.v instanceof Date) return { value: null, text: cell.t === 'd' && cell.z !== 'General' ? text : '', format: 'date' };
  const value = cell.v;
  // A percent sign that is part of the format, not a quoted or escaped character.
  const percent = typeof value === 'number' && /%/.test(String(cell.z ?? '').replace(/"[^"]*"|\\./g, ''));
  const general = typeof value === 'number' && (cell.z === undefined || cell.z === 'General');
  return { value, text: text || String(value), ...(general ? { general: true } : {}), ...(percent ? { format: 'percent' as const } : {}) };
}

const sheetName = (wb: XLSX.WorkBook, name: string) => wb.SheetNames.find((n) => n.trim().toLowerCase() === name.toLowerCase());

function layoutOf(wb: XLSX.WorkBook, name: string): SheetLayout {
  const actual = sheetName(wb, name);
  const sheet = actual ? wb.Sheets[actual] : undefined;
  return { merges: sheet?.['!merges'] ?? [], hiddenRows: (sheet?.['!rows'] ?? []).flatMap((row, i) => (row?.hidden ? [i] : [])) };
}

const holdsValues = (sheet: XLSX.WorkSheet) => Object.keys(sheet).some((a) => !a.startsWith('!') && importCellOf(sheet[a] as XLSX.CellObject) !== null);

function sheetTable(wb: XLSX.WorkBook, name: string): ImportCell[][] | null {
  const actual = sheetName(wb, name);
  if (!actual) return null;
  const sheet = wb.Sheets[actual];
  // The reader leaves out a sheet it could not read: it is in the list of names only.
  if (!sheet) throw issue('VALIDATION_FAILED', `The "${name}" sheet could not be read. Open the file in Excel, save it again and upload it.`);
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
    const limit = name === IMPORT_DRUMS_SHEET || name === IMPORT_CABLE_DRUMS_SHEET ? `A sheet is read to row ${IMPORT_MAX_SHEET_ROWS}` : `At most ${IMPORT_MAX_ROWS} cables and ${IMPORT_BOM_MAX_LINES} BOM lines are imported at once`;
    throw issue('VALIDATION_FAILED', `The "${name}" sheet goes down to row ${extent + 1}. ${limit}: split the file, or delete the rows below your data, and upload it again.`);
  }
  const table: ImportCell[][] = Array.from({ length: lastRow + 1 }, () => []);
  for (const { r, c, cell } of filled) table[r][c] = cell;
  return table.map((row) => Array.from(row, (cell) => cell ?? EMPTY));
}

/** The sheets of the template from the uploaded bytes. */
export function readCableImportWorkbook(bytes: Buffer): CableImportWorkbook {
  let wb: XLSX.WorkBook;
  try {
    wb = readUploadedWorkbook(bytes, IMPORT_READ_OPTIONS);
  } catch (err) {
    throw issue('VALIDATION_FAILED', err instanceof ImportFileSecurityError ? err.message : 'The file could not be read as an Excel workbook.');
  }
  const cables = sheetTable(wb, IMPORT_CABLES_SHEET);
  if (!cables) throw issue('VALIDATION_FAILED', `The workbook has no "${IMPORT_CABLES_SHEET}" sheet. Start from the template.`);
  const read = [IMPORT_CABLES_SHEET, IMPORT_BOM_SHEET, IMPORT_DRUMS_SHEET, IMPORT_CABLE_DRUMS_SHEET].map((n) => sheetName(wb, n));
  return {
    cables,
    bom: sheetTable(wb, IMPORT_BOM_SHEET),
    drums: sheetTable(wb, IMPORT_DRUMS_SHEET),
    cableDrums: sheetTable(wb, IMPORT_CABLE_DRUMS_SHEET),
    layout: { cables: layoutOf(wb, IMPORT_CABLES_SHEET), bom: layoutOf(wb, IMPORT_BOM_SHEET), drums: layoutOf(wb, IMPORT_DRUMS_SHEET), cableDrums: layoutOf(wb, IMPORT_CABLE_DRUMS_SHEET) },
    otherSheets: wb.SheetNames.filter((n) => !read.includes(n) && wb.Sheets[n] && holdsValues(wb.Sheets[n])),
    unreadableSheets: wb.SheetNames.filter((n) => !read.includes(n) && !wb.Sheets[n]),
  };
}
