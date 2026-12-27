/**
 * Reads a customer's cable document (Excel, CSV, PDF or text) and splits it into one entry per cable with the
 * parameters each cable states. The file bytes come in as base64 from the browser; nothing is written here.
 * The RFQ intake (Sales) reads BOQ files with `readIntakeFileLines`, kept here so both readers share the
 * same Excel handling.
 */
import { readUploadedWorkbook } from '../safeWorkbook';
import * as XLSX from 'xlsx';
import { extractBoqLines, extractTextLines, type IntakeLineInput } from '../../domain/rfqIntakeAgent';
import { readCableParameters } from '../../domain/cableLibrary/cableParameters';
import { CABLE_UPLOAD_MAX_CABLES, numberEntries, splitCableTable, splitCableText, type CableDocumentEntry } from '../../domain/cableLibrary/cableDocumentSplit';

export const CABLE_DOCUMENT_MAX_FILES = 10;
export const CABLE_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
/** The same limit the bulk add takes (one shared constant). */
export const CABLE_DOCUMENT_MAX_ENTRIES = CABLE_UPLOAD_MAX_CABLES;
const CABLES_CUT_WARNING = `Only the first ${CABLE_DOCUMENT_MAX_ENTRIES} cables were read.`;

export interface CableDocumentFile {
  name?: string;
  contentBase64?: string;
}

const TABLE_EXTENSIONS = ['xlsx', 'xls', 'xlsm', 'csv'];

/**
 * A customer workbook is read for its values only, at most 5000 rows a sheet: no formulas or HTML are built,
 * so a large or hostile file cannot make the reader do much work. (SheetJS stays at the installed version.)
 */
export const XLSX_READ_OPTIONS = { type: 'buffer', sheetRows: 5000, cellFormula: false, cellHTML: false } as const;

function extensionOf(name: string): string {
  return name.toLowerCase().split('.').pop() || '';
}

function decode(file: CableDocumentFile, warnings: string[]): { name: string; bytes: Buffer } | null {
  const name = String(file.name || 'file').slice(0, 200);
  const bytes = Buffer.from(String(file.contentBase64 || ''), 'base64');
  if (bytes.length === 0) {
    warnings.push(`${name}: the file is empty.`);
    return null;
  }
  if (bytes.length > CABLE_DOCUMENT_MAX_BYTES) {
    warnings.push(`${name}: larger than 8 MB, not read.`);
    return null;
  }
  return { name, bytes };
}

/** RFQ intake (Sales BOQ preview): description / quantity / unit rows of an Excel, CSV or text file. */
export function readIntakeFileLines(file: CableDocumentFile, warnings: string[]): IntakeLineInput[] {
  const decoded = decode(file, warnings);
  if (!decoded) return [];
  const { name, bytes } = decoded;
  const ext = extensionOf(name);
  if (TABLE_EXTENSIONS.includes(ext)) {
    const wb = readUploadedWorkbook(bytes, XLSX_READ_OPTIONS);
    const lines: IntakeLineInput[] = [];
    for (const sheetName of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, blankrows: false, raw: false });
      const out = extractBoqLines(rows, wb.SheetNames.length > 1 ? `${name} › ${sheetName}` : name);
      lines.push(...out.lines);
      warnings.push(...out.warnings.map((w) => `${name}${wb.SheetNames.length > 1 ? ` › ${sheetName}` : ''}: ${w}`));
    }
    return lines;
  }
  if (['txt'].includes(ext)) {
    const out = extractTextLines(bytes.toString('utf8'), name);
    warnings.push(...out.warnings.map((w) => `${name}: ${w}`));
    return out.lines;
  }
  warnings.push(`${name}: ${ext.toUpperCase() || 'this'} files are kept as attachments but not read yet. Paste the cable lines or attach the BOQ as Excel.`);
  return [];
}

/** A line of a PDF is an item when it states cores and a size, or has a word that can be a material number (6 or more letters and digits with a digit). */
export function looksLikeCableItem(line: { text: string }): boolean {
  const p = readCableParameters(line.text);
  if (p.cores && p.sizeMm2) return true;
  return /\b(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{5,}\b/i.test(line.text) && !/^\s*(page|tel|fax|date)\b/i.test(line.text);
}

/**
 * The items of an item list a person attached (R13-9): Excel, CSV and text by the intake reader, a text PDF by its lines. A scanned PDF has
 * no text to read: that is said in plain words and no item is made up.
 */
export async function readItemListLines(file: { name: string; bytes: Buffer }, warnings: string[]): Promise<IntakeLineInput[]> {
  const name = String(file.name || 'file').slice(0, 200);
  const ext = extensionOf(name);
  if (ext !== 'pdf') return readIntakeFileLines({ name, contentBase64: file.bytes.toString('base64') }, warnings);
  if (file.bytes.length === 0) {
    warnings.push(`${name}: the file is empty.`);
    return [];
  }
  if (file.bytes.length > CABLE_DOCUMENT_MAX_BYTES) {
    warnings.push(`${name}: larger than 8 MB, not read.`);
    return [];
  }
  try {
    const text = (await readPdfLines(file.bytes)).map((l) => l.text).join('\n');
    const all = extractTextLines(text, name).lines;
    // A PDF has every kind of line (page numbers, dates, addresses): only the lines that read as a cable (cores and size) or carry something
    // that can be a material number are items. The rest are counted and said, never made into items.
    const lines = all.filter(looksLikeCableItem).map((l, i) => ({ ...l, lineNo: i + 1 }));
    if (all.length > lines.length && lines.length > 0) warnings.push(`${name}: ${all.length - lines.length} line${all.length - lines.length === 1 ? '' : 's'} that do not read as a cable (page numbers, dates, addresses) were left out.`);
    if (lines.length === 0) warnings.push(`${name}: no cable text was found. A scanned PDF has no text to read; attach the list as Excel or enter the cables by hand.`);
    return lines;
  } catch (err) {
    warnings.push(`${name}: the file could not be read (${err instanceof Error ? err.message : 'unknown error'}).`);
    return [];
  }
}

function readTableFile(name: string, bytes: Buffer, warnings: string[], room: number): CableDocumentEntry[] {
  const wb = readUploadedWorkbook(bytes, XLSX_READ_OPTIONS);
  const entries: CableDocumentEntry[] = [];
  for (const sheetName of wb.SheetNames) {
    // Enough cables found: the other sheets are not read.
    if (entries.length >= room) {
      if (!warnings.includes(CABLES_CUT_WARNING)) warnings.push(CABLES_CUT_WARNING);
      break;
    }
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, blankrows: false, raw: false });
    if (rows.length === 0) continue;
    const out = splitCableTable(rows, name, wb.SheetNames.length > 1 ? sheetName : '');
    entries.push(...out.entries);
    if (out.entries.length === 0 && wb.SheetNames.length === 1) warnings.push(...out.warnings);
  }
  if (entries.length === 0 && wb.SheetNames.length > 1) warnings.push(`${name}: no cables were found.`);
  return entries;
}

interface PdfTextItem {
  str?: string;
  transform?: number[];
}

/** The text of a PDF as lines (items on the same baseline joined left to right), page by page. */
export async function readPdfLines(bytes: Buffer): Promise<Array<{ text: string; page: number }>> {
  return (await readPdfText(bytes, 50)).lines;
}

/** The same, with the number of pages the PDF has; only the first `maxPages` are read. */
export async function readPdfText(bytes: Buffer, maxPages: number): Promise<{ pageCount: number; lines: Array<{ text: string; page: number }> }> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
    getDocument: (src: Record<string, unknown>) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: PdfTextItem[] }> }>; destroy: () => Promise<void> }> };
  };
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const pageCount = doc.numPages;
  const out: Array<{ text: string; page: number }> = [];
  try {
    for (let p = 1; p <= Math.min(pageCount, maxPages); p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const rows: Array<{ y: number; parts: Array<{ x: number; s: string }> }> = [];
      for (const item of content.items) {
        const s = typeof item.str === 'string' ? item.str : '';
        if (!s.trim() || !item.transform) continue;
        const x = item.transform[4];
        const y = item.transform[5];
        const row = rows.find((r) => Math.abs(r.y - y) < 2.5);
        if (row) row.parts.push({ x, s });
        else rows.push({ y, parts: [{ x, s }] });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const row of rows) {
        const text = row.parts.sort((a, b) => a.x - b.x).map((part) => part.s.trim()).join(' ');
        out.push({ text, page: p });
      }
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }
  return { pageCount, lines: out };
}

/**
 * Reads every file and splits it into cables. One file may hold many cables (a customer list) or one cable
 * (a design file); entries are numbered across the whole upload.
 */
export async function readCableDocuments(files: CableDocumentFile[]): Promise<{ entries: CableDocumentEntry[]; warnings: string[] }> {
  const warnings: string[] = [];
  const groups: CableDocumentEntry[][] = [];
  let found = 0;
  let stopped = false;
  for (const file of files.slice(0, CABLE_DOCUMENT_MAX_FILES)) {
    // Splitting stops once the most cables one upload may hold are found.
    if (found >= CABLE_DOCUMENT_MAX_ENTRIES) {
      stopped = true;
      break;
    }
    const decoded = decode(file, warnings);
    if (!decoded) continue;
    const { name, bytes } = decoded;
    const ext = extensionOf(name);
    try {
      if (TABLE_EXTENSIONS.includes(ext)) {
        groups.push(readTableFile(name, bytes, warnings, CABLE_DOCUMENT_MAX_ENTRIES - found));
      } else if (ext === 'pdf') {
        const out = splitCableText(await readPdfLines(bytes), name);
        if (out.entries.length === 0) warnings.push(`${name}: no cable text was found. A scanned PDF has no text to read; enter its cables by hand.`);
        groups.push(out.entries);
      } else if (ext === 'txt') {
        const out = splitCableText(bytes.toString('utf8').split(/\r?\n/).map((text) => ({ text })), name);
        warnings.push(...out.warnings);
        groups.push(out.entries);
      } else {
        warnings.push(`${name}: ${ext.toUpperCase() || 'this'} files cannot be read. Use Excel, CSV, PDF or text.`);
      }
    } catch (err) {
      warnings.push(`${name}: the file could not be read (${err instanceof Error ? err.message : 'unknown error'}).`);
    }
    found = groups.reduce((n, g) => n + g.length, 0);
  }
  if (files.length > CABLE_DOCUMENT_MAX_FILES) warnings.push(`Only the first ${CABLE_DOCUMENT_MAX_FILES} files were read.`);
  let entries = numberEntries(groups);
  if (entries.length > CABLE_DOCUMENT_MAX_ENTRIES || stopped) {
    // Said once, however many files or sheets reached the limit.
    if (!warnings.includes(CABLES_CUT_WARNING)) warnings.push(CABLES_CUT_WARNING);
    entries = entries.slice(0, CABLE_DOCUMENT_MAX_ENTRIES);
  }
  return { entries, warnings };
}
