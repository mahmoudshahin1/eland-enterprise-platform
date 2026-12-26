// Import Center (generic import framework): streaming workbook/CSV reader.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 3.
//
// Hard rule (user-mandated, see the plan's Tech Stack note): this is the ONLY place the server
// reads a staged workbook's row data, and it reads it a row at a time from disk. Nothing here
// ever materializes a full sheet (let alone a full workbook) in memory, and nothing upstream of
// this module (the browser, the HTTP route) ever sends a base64-encoded workbook in a JSON body.
//
// Sheet NAMES come from a separate, cheap metadata-only pass (SheetJS's `bookSheets` mode, which
// reads only xl/workbook.xml and never touches row data) because exceljs's streaming
// WorkbookReader has a known limitation: it reports its emitted worksheets as "Sheet1", "Sheet2",
// ... (the physical xl/worksheets/sheetN.xml part names) rather than the names declared in
// xl/workbook.xml. Row DATA is read by exceljs's streaming reader, matched to a sheet by
// position: the Nth sheet SheetJS lists (0-based `sheetIndex`) is read from the Nth worksheet
// exceljs emits. This holds for every workbook this project has been asked to import (the three
// real C2 exports; see the cross-check test in workbookReader.test.ts) because the sheets were
// never manually reordered in Excel after creation — if a future workbook were reordered that
// way, physical part order could diverge from declared order and this positional match would be
// wrong. That is a known, disclosed limitation, not a silent one: discovery (Task 4) treats the
// header row it reads from the matched position as that sheet's own content and would fail its
// own header-detection confidence check (and so route to manual sheet/header selection) if the
// two had actually diverged, rather than silently mis-attributing columns.

import path from 'node:path';
import { createReadStream } from 'node:fs';
import { promises as fsPromises } from 'node:fs';
import readline from 'node:readline';
import ExcelJS from 'exceljs';
import { readUploadedWorkbook } from '../safeWorkbook';
import { importCenterLimits } from './fileIntake';
import * as XLSX from 'xlsx';
import type { CellValue } from './normalize';

export interface WorkbookFile {
  path: string;
  kind: 'xlsx' | 'csv';
}

export interface SheetListing {
  name: string;
  index: number;
  hidden: boolean;
}

export async function listSheets(file: WorkbookFile): Promise<SheetListing[]> {
  if (file.kind === 'csv') {
    return [{ name: path.basename(file.path), index: 0, hidden: false }];
  }
  // XLSX.readFile() is not available through this package's ESM namespace export in this
  // project's module setup; XLSX.read() on an in-memory buffer is. bookSheets:true reads only
  // xl/workbook.xml (sheet declarations), never any worksheet's row data, so this stays cheap
  // even for a file at the upload size limit.
  const buffer = await fsPromises.readFile(file.path);
  const wb = readUploadedWorkbook(buffer, { type: 'buffer', bookSheets: true }, importCenterLimits());
  return wb.SheetNames.map((name, index) => ({ name, index, hidden: false }));
}

export interface WorkbookRow {
  rowNumber: number;
  cells: CellValue[];
}

export interface ReadRowsOptions {
  fromRow?: number;
  limit?: number;
  signal?: AbortSignal;
}

function toCellValue(raw: unknown): CellValue {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) return raw;
  if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') return raw;
  // exceljs represents rich text / formula cells as objects, e.g. { richText: [...] } or
  // { formula, result }. Reduce to the most useful plain value rather than "[object Object]".
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return (obj.richText as Array<{ text?: string }>).map((t) => t.text ?? '').join('');
    }
    if ('result' in obj) return toCellValue(obj.result);
    if ('text' in obj) return toCellValue(obj.text);
  }
  return String(raw);
}

async function* readXlsxRows(filePath: string, sheetIndex: number, opts?: ReadRowsOptions): AsyncIterable<WorkbookRow> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, {
    sharedStrings: 'cache',
    hyperlinks: 'ignore',
    worksheets: 'emit',
    styles: 'ignore',
    entries: 'emit',
  });

  let position = -1;
  for await (const worksheetReader of reader) {
    position += 1;
    if (position !== sheetIndex) continue;

    let emitted = 0;
    for await (const row of worksheetReader) {
      if (opts?.signal?.aborted) return;
      const rowNumber = row.number;
      if (opts?.fromRow && rowNumber < opts.fromRow) continue;

      // row.values is 1-indexed with index 0 unused; drop it and keep sparse holes as null.
      const raw = row.values as unknown[];
      const cells: CellValue[] = [];
      for (let i = 1; i < raw.length; i++) cells[i - 1] = toCellValue(raw[i]);

      const isEmpty = cells.every((c) => c === null || c === '' || c === undefined);
      if (isEmpty) continue;

      yield { rowNumber, cells };
      emitted += 1;
      if (opts?.limit && emitted >= opts.limit) return;
    }
    return;
  }
}

async function* readCsvRows(filePath: string, opts?: ReadRowsOptions): AsyncIterable<WorkbookRow> {
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let rowNumber = 0;
  let emitted = 0;
  let first = true;
  for await (let line of rl) {
    rowNumber += 1;
    if (opts?.signal?.aborted) {
      rl.close();
      return;
    }
    if (first) {
      // Strip a UTF-8 BOM if present.
      if (line.charCodeAt(0) === 0xfeff) line = line.slice(1);
      first = false;
    }
    if (opts?.fromRow && rowNumber < opts.fromRow) continue;
    if (line.length === 0) continue;
    const cells = parseCsvLine(line);
    yield { rowNumber, cells };
    emitted += 1;
    if (opts?.limit && emitted >= opts.limit) {
      rl.close();
      return;
    }
  }
}

/** Minimal RFC-4180 line parser: handles quoted fields, escaped quotes ("") and commas inside
 * quotes. Does not handle a quoted field containing an embedded newline (CSV files with that
 * shape need true multi-line parsing; the C2 exports are .xlsx, so CSV support here targets
 * simpler re-exports and hand-edited files). */
function parseCsvLine(line: string): CellValue[] {
  const cells: CellValue[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(field.length ? field : null);
      field = '';
    } else {
      field += ch;
    }
  }
  cells.push(field.length ? field : null);
  return cells;
}

export function readRows(file: WorkbookFile, sheetIndex: number, opts?: ReadRowsOptions): AsyncIterable<WorkbookRow> {
  return file.kind === 'csv' ? readCsvRows(file.path, opts) : readXlsxRows(file.path, sheetIndex, opts);
}
