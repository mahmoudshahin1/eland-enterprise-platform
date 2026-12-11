import * as XLSX from 'xlsx';
import crypto from 'node:crypto';
import { MasterImportKind } from '../types';
import { detectImportKind, resolveImportSheetName } from './importPipelineService';

export interface WorkbookColumnAnalysis {
  source: string;
  normalized: string;
  mappedTo?: string;
  confidence: number;
  method: 'exact' | 'alias' | 'unmapped';
  nonEmptyCount: number;
  sampleValues: string[];
}

export interface WorkbookSheetAnalysis {
  name: string;
  rowCount: number;
  columnCount: number;
  headers: string[];
  columns: WorkbookColumnAnalysis[];
  formulaCellCount: number;
  emptyRowCount: number;
  detectedKind: MasterImportKind;
}

export interface WorkbookAnalysis {
  workbookSha256: string;
  sourceFile: string;
  requestedKind?: MasterImportKind;
  detectedKind: MasterImportKind;
  selectedSheet?: string;
  confidence: number;
  sheets: WorkbookSheetAnalysis[];
  warnings: string[];
  relationships: { key: string; duplicateCount: number; sampleValues: string[] }[];
}

const ALIASES: Record<MasterImportKind, Record<string, string[]>> = {
  cables: {
    materialNumber: ['material number', 'material no', 'materialnumber', 'cable code', 'sku'],
    itemCode: ['item code', 'item no', 'itemnumber'],
    description: ['description', 'cable description', 'cabledesc'],
    standard: ['standard', 'specification', 'specification code'],
    voltage: ['voltage', 'voltage class'],
    family: ['family', 'cable family'],
    conductor: ['conductor', 'conductor material', 'metal'],
  },
  boms: {
    materialNumber: ['material number', 'cable code', 'cable material number'],
    rawMaterial: ['raw material', 'raw material code', 'rawmaterialcode'],
    quantity: ['quantity', 'unit km', 'unitkm', 'weight'],
  },
  drums: {
    drumCode: ['drum code', 'drumcode', 'drum'],
    flange: ['flange', 'flange diameter'],
    barrel: ['barrel', 'barrel diameter'],
  },
  raw_materials: {
    rawMaterialCode: ['raw material code', 'rawmaterialcode', 'material code', 'code'],
    description: ['description', 'material description'],
    price: ['price', 'unit price', 'cost'],
  },
};

const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');

function valueText(value: unknown): string {
  if (value == null) return '';
  return String(value).trim();
}

function expectedAliases(kind: MasterImportKind): Map<string, { canonical: string; exact: boolean }> {
  const result = new Map<string, { canonical: string; exact: boolean }>();
  for (const [canonical, aliases] of Object.entries(ALIASES[kind])) {
    result.set(normalize(canonical), { canonical, exact: true });
    for (const alias of aliases) result.set(normalize(alias), { canonical, exact: false });
  }
  return result;
}

function sheetAnalysis(wb: XLSX.WorkBook, name: string, requestedKind: MasterImportKind): WorkbookSheetAnalysis {
  const ws = wb.Sheets[name];
  const rows = ws ? XLSX.utils.sheet_to_json(ws, { defval: '' }) as Record<string, unknown>[] : [];
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const aliases = expectedAliases(detectImportKind(rows, requestedKind));
  const columns = headers.map((header): WorkbookColumnAnalysis => {
    const key = normalize(header);
    const mapping = aliases.get(key);
    const values = rows.map((row) => valueText(row[header])).filter(Boolean);
    return {
      source: header,
      normalized: key,
      mappedTo: mapping?.canonical,
      confidence: mapping ? (mapping.exact ? 1 : 0.9) : 0,
      method: mapping ? (mapping.exact ? 'exact' : 'alias') : 'unmapped',
      nonEmptyCount: values.length,
      sampleValues: [...new Set(values)].slice(0, 3),
    };
  });
  let formulaCellCount = 0;
  if (ws) {
    for (const cell of Object.values(ws)) {
      if (cell && typeof cell === 'object' && 'f' in cell) formulaCellCount += 1;
    }
  }
  const emptyRowCount = rows.filter((row) => Object.values(row).every((value) => !valueText(value))).length;
  const detectedKind = detectImportKind(rows, requestedKind);
  return { name, rowCount: rows.length, columnCount: headers.length, headers, columns, formulaCellCount, emptyRowCount, detectedKind };
}

export function analyzeWorkbook(
  wb: XLSX.WorkBook,
  input: { sourceFile?: string; requestedKind?: MasterImportKind; fingerprint?: string } = {}
): WorkbookAnalysis {
  const requestedKind = input.requestedKind;
  const analyses = wb.SheetNames.map((name) => sheetAnalysis(wb, name, requestedKind || 'cables'));
  const selectedSheet = requestedKind ? resolveImportSheetName(wb, requestedKind) : analyses.find((s) => s.rowCount)?.name;
  const selected = (selectedSheet && analyses.find((s) => s.name === selectedSheet)) || analyses.find((s) => s.rowCount);
  const detectedKind = selected?.detectedKind || requestedKind || 'cables';
  const mapped = selected?.columns.filter((column) => column.mappedTo).length || 0;
  const total = selected?.columns.length || 0;
  const confidence = total ? Number((mapped / total).toFixed(3)) : 0;
  const warnings: string[] = [];
  if (!selected) warnings.push('The workbook contains no non-empty worksheet.');
  if (selected && selected.columns.some((column) => column.method === 'unmapped')) warnings.push('One or more columns are unmapped and require review.');
  if (analyses.some((sheet) => sheet.formulaCellCount > 0)) warnings.push('Formula cells were detected; values are analyzed as supplied and are never evaluated server-side.');
  if (analyses.filter((sheet) => sheet.rowCount > 0).length > 1) warnings.push('Multiple non-empty worksheets detected; confirm the selected sheet before execution.');
  const relationships: WorkbookAnalysis['relationships'] = [];
  if (selected) {
    for (const key of ['materialNumber', 'rawMaterial', 'drumCode']) {
      const source = selected.columns.find((column) => column.mappedTo === key)?.source;
      if (!source) continue;
      const values = XLSX.utils.sheet_to_json(wb.Sheets[selected.name], { defval: '' })
        .map((row) => valueText((row as Record<string, unknown>)[source])).filter(Boolean);
      const counts = new Map<string, number>();
      for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
      const duplicates = [...counts.values()].filter((count) => count > 1).reduce((sum, count) => sum + count - 1, 0);
      relationships.push({ key, duplicateCount: duplicates, sampleValues: [...counts.keys()].slice(0, 5) });
    }
  }
  return {
    workbookSha256: crypto.createHash('sha256').update(input.fingerprint || JSON.stringify(wb.SheetNames)).digest('hex'),
    sourceFile: input.sourceFile || 'upload.xlsx',
    requestedKind,
    detectedKind,
    selectedSheet,
    confidence,
    sheets: analyses,
    warnings,
    relationships,
  };
}
