/**
 * The cable import workbook and who may do what with it (pure). R13-9, decision D6.
 *
 * C2 is the source of cable data; until there is a live link, a Technical Office engineer uploads an Excel template. The rows are
 * STAGED (never usable in a quotation or in costing) until a Technical Office manager approves them. The rules:
 *   - the template has a fixed set of columns; a workbook missing one is refused by its name;
 *   - upload: Technical Office engineers and managers (by role; not Sales, not customers, not Admin by role alone);
 *   - decision: the TECHNICAL_OFFICE_MANAGER role, or a Technical Office engineer marked Section Head; also on their own upload (owner
 *     decision, 26 Dec 2026); never Admin by role alone; a rejection needs a reason;
 *   - an approved new material becomes a cable; an approved change to an existing material is never applied in place.
 * The mark "Section Head" (UserAccount.isTechnicalOfficeSectionHead) is read from the database with the account, never from a request.
 */

import { normalizeBomStage } from '../customCableBom';
import type { CableImportCableDrumView, CableImportDrumView } from './importDrumReview';
import { cellFault, cellNumber, cellText, identifierFault, isBlankCell, type CellNumber } from './importCells';

export const IMPORT_CABLES_SHEET = 'Cables';
export const IMPORT_BOM_SHEET = 'BOM';

/** The cable sheet's columns, in order. Every one must be in the header; the Material No. and Designation cells must hold a value. */
export const IMPORT_CABLE_COLUMNS = [
  'Material No.', 'C2 No.', 'Designation', 'Family', 'Voltage', 'Conductor', 'Size mm2', 'Cores', 'Insulation', 'Screen', 'Armour', 'Sheath',
  'Outer Diameter mm', 'Weight kg/km', 'Standard',
] as const;
export type ImportCableColumn = (typeof IMPORT_CABLE_COLUMNS)[number];

export const IMPORT_BOM_COLUMNS = ['Material No.', 'Raw Material Code', 'Consumption', 'UoM', 'Process Stage'] as const;
export type ImportBomColumn = (typeof IMPORT_BOM_COLUMNS)[number];

export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_BOM_MAX_LINES = 20000;
/** How far down a sheet is read (the header row and the longest BOM); a sheet that goes further is refused. */
export const IMPORT_MAX_SHEET_ROWS = IMPORT_BOM_MAX_LINES + 1;

/** The template's number columns that may be left empty; anything else in them must be a clear number above zero. */
const IMPORT_NUMBER_COLUMNS: readonly ImportCableColumn[] = ['Outer Diameter mm', 'Weight kg/km'];

export interface ImportCableRow {
  /** The row number in the file (the header is row 1). */
  sheetRow: number;
  materialNumber: string;
  c2No: string | null;
  designation: string;
  values: Record<ImportCableColumn, string>;
}

export interface ImportBomLine {
  sheetRow: number;
  materialNumber: string;
  rawMaterialCode: string;
  consumption: number;
  uom: string;
  processStage: string;
  /** Read from a BOM file with a material nobody loaded yet: its description there. Approval adds the material, without a price. */
  newMaterial?: string;
}

const cell = cellText;
export const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The template columns the header lacks, by their names (the match ignores case, spaces and punctuation). */
export function missingColumns(header: readonly unknown[], expected: readonly string[]): string[] {
  const have = new Set(header.map((h) => keyOf(cell(h))));
  return expected.filter((c) => !have.has(keyOf(c)));
}

export function columnIndex(header: readonly unknown[]): (label: string) => number {
  const index = new Map(header.map((h, i) => [keyOf(cell(h)), i]));
  return (label) => index.get(keyOf(label)) ?? -1;
}

/** The header is the first row that holds anything; `at` is its index, so a row's number is always its Excel row number. */
export function headerOf(table: ReadonlyArray<readonly unknown[]>): { header: readonly unknown[]; at: number } {
  const at = Math.max(0, table.findIndex((r) => (r ?? []).some((c) => !isBlankCell(c))));
  return { header: table[at] ?? [], at };
}

/** A template column written twice: which of the two is meant cannot be known. */
export function duplicateColumnProblems(header: readonly unknown[], expected: readonly string[], sheet: string): string[] {
  const keys = header.map((h) => keyOf(cell(h)));
  return expected.filter((c) => keys.filter((k) => k === keyOf(c)).length > 1).map((c) => `The "${sheet}" sheet has the column ${c} more than once.`);
}

const columnLetter = (index: number): string => (index >= 26 ? columnLetter(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));

/** A column the template does not know that has a value under it: said, never dropped silently. */
export function unreadColumnNotes(table: ReadonlyArray<readonly unknown[]>, headerAt: number, expected: readonly string[], prefix: string): string[] {
  const known = new Set(expected.map(keyOf));
  const header = table[headerAt] ?? [];
  const used = new Set<number>();
  for (let r = headerAt + 1; r < table.length; r += 1) (table[r] ?? []).forEach((c, i) => { if (!isBlankCell(c)) used.add(i); });
  return [...used]
    .sort((a, b) => a - b)
    .filter((i) => !known.has(keyOf(cell(header[i]))) || !keyOf(cell(header[i])))
    .map((i) => `${prefix}olumn ${cell(header[i]) || `${columnLetter(i)} (no heading)`} is not in the template and was not read.`);
}

const IDENTIFIER_COLUMNS = new Set(['Material No.', 'C2 No.', 'Raw Material Code', 'Drum Code']);

/** The cells of one row that cannot be read at all (an Excel error, a formula with no result, a date, a reformatted code), named by sheet, row and column. */
export function faultsOfRow(raw: readonly unknown[], columns: readonly string[], at: (label: string) => number, sheet: string, sheetRow: number): string[] {
  return columns.flatMap((column) => {
    const fault = cellFault(raw[at(column)]) ?? (IDENTIFIER_COLUMNS.has(column) ? identifierFault(raw[at(column)]) : null);
    return fault ? [`Sheet "${sheet}", row ${sheetRow}, column ${column}: ${fault}`] : [];
  });
}

/**
 * The number a stored weight, outer diameter or consumption means. The review and the approval both use it: a row staged before the reading
 * was corrected may hold the displayed text ("1,235"), which is refused rather than guessed.
 */
export function storedImportNumber(stored: unknown): CellNumber {
  const t = cellText(stored);
  if (!t) return { ok: true, value: null };
  // What this step stages is the number itself; anything else is read like a number typed as text.
  const plain = Number(t);
  const read: CellNumber = Number.isFinite(plain) && String(plain) === t ? { ok: true, value: plain } : cellNumber(t);
  if (read.ok && read.value !== null && !(read.value > 0)) return { ok: false, reason: `"${t}" is not a number above zero.` };
  return read;
}

export const enteredLaterMessage = (materialNumber: string) => `Material number ${materialNumber} entered the Cable Master after the file was uploaded. Upload the file again.`;
export const cableGoneMessage = (materialNumber: string) => `Cable ${materialNumber} is no longer in the Cable Master.`;
export const unknownRawMaterialMessage = (sheetRow: number, rawMaterialCode: string) => `BOM row ${sheetRow}: raw material ${rawMaterialCode} is not in the raw material master.`;

/**
 * Why approval would refuse a waiting row, in the words both the screen and the server use. `masterNumber` is the number of the cable in the
 * Cable Master that the row's material number means now (null: none). `rawMaterials`, when given, are the codes of the BOM that are in the
 * raw material master now.
 */
export function importApprovalBlockers(row: { materialNumber: string; existingMaterial: boolean; values: Record<string, string | undefined>; bom: readonly ImportBomLine[] }, masterNumber: string | null, rawMaterials?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  if (!row.existingMaterial && masterNumber !== null) out.push(enteredLaterMessage(masterNumber));
  if (row.existingMaterial && masterNumber === null) out.push(cableGoneMessage(row.materialNumber));
  if (rawMaterials) for (const line of row.bom) if (!rawMaterials.has(line.rawMaterialCode) && line.newMaterial === undefined) out.push(unknownRawMaterialMessage(line.sheetRow, line.rawMaterialCode));
  const unreadable: string[] = [];
  for (const column of IMPORT_NUMBER_COLUMNS) {
    const n = storedImportNumber(row.values[column]);
    if (n.ok === false) unreadable.push(`column ${column}: ${n.reason}`);
  }
  for (const line of row.bom) {
    const n = storedImportNumber(line.consumption);
    if (n.ok === false || n.value === null) unreadable.push(`BOM row ${line.sheetRow}, column Consumption: ${n.ok === false ? n.reason : 'it is empty.'}`);
  }
  if (unreadable.length) out.push(`${unreadable.join(' ')} Reject it and upload the file again.`);
  return out;
}

export interface ReadCablesResult {
  missingColumns: string[];
  rows: ImportCableRow[];
  /** A row that cannot be staged, said in words with its row number (the whole upload is refused when any exists). */
  problems: string[];
  /** What was not read, for the uploader and the approver. */
  notes: string[];
}

/** The cable sheet as rows: the header is the first row that holds anything. Blank rows are skipped. */
export function readImportCableRows(table: ReadonlyArray<readonly unknown[]>): ReadCablesResult {
  const { header, at: headerAt } = headerOf(table);
  const missing = missingColumns(header, IMPORT_CABLE_COLUMNS);
  if (missing.length) return { missingColumns: missing, rows: [], problems: [], notes: [] };
  const twice = duplicateColumnProblems(header, IMPORT_CABLE_COLUMNS, IMPORT_CABLES_SHEET);
  if (twice.length) return { missingColumns: [], rows: [], problems: twice, notes: [] };
  const at = columnIndex(header);
  const rows: ImportCableRow[] = [];
  const problems: string[] = [];
  const seen = new Map<string, number>();
  for (let r = headerAt + 1; r < table.length; r += 1) {
    const raw = table[r] ?? [];
    if (raw.every(isBlankCell)) continue;
    const sheetRow = r + 1;
    const faults = faultsOfRow(raw, IMPORT_CABLE_COLUMNS, at, IMPORT_CABLES_SHEET, sheetRow);
    if (faults.length) {
      problems.push(...faults);
      continue;
    }
    const values = Object.fromEntries(IMPORT_CABLE_COLUMNS.map((c) => [c, cell(raw[at(c)])])) as Record<ImportCableColumn, string>;
    for (const column of IMPORT_NUMBER_COLUMNS) {
      const n = cellNumber(raw[at(column)]);
      if (n.ok === false) problems.push(`Row ${sheetRow}, column ${column}: ${n.reason}`);
      else if (n.value !== null && !(n.value > 0)) problems.push(`Row ${sheetRow}, column ${column}: the value must be a number above zero.`);
      // Stored as a plain number, so "1,234.5" is read the same way at approval.
      else values[column] = n.value === null ? '' : String(n.value);
    }
    if (!values['Material No.']) {
      problems.push(`Row ${sheetRow}: the Material No. is empty.`);
      continue;
    }
    if (!values.Designation) {
      problems.push(`Row ${sheetRow}: the Designation is empty.`);
      continue;
    }
    if (values['Material No.'].length > 40) {
      problems.push(`Row ${sheetRow}: the Material No. is longer than 40 characters.`);
      continue;
    }
    const dup = seen.get(values['Material No.'].toUpperCase());
    if (dup) {
      problems.push(`Row ${sheetRow}: Material No. ${values['Material No.']} is already on row ${dup}.`);
      continue;
    }
    seen.set(values['Material No.'].toUpperCase(), sheetRow);
    rows.push({ sheetRow, materialNumber: values['Material No.'], c2No: values['C2 No.'] || null, designation: values.Designation, values });
  }
  if (rows.length > IMPORT_MAX_ROWS) problems.push(`The sheet has ${rows.length} cables; at most ${IMPORT_MAX_ROWS} are imported at once.`);
  return { missingColumns: [], rows, problems, notes: unreadColumnNotes(table, headerAt, IMPORT_CABLE_COLUMNS, 'C') };
}

export interface ReadBomResult {
  missingColumns: string[];
  lines: ImportBomLine[];
  problems: string[];
  notes: string[];
}

/** The BOM sheet (optional): one line per raw material of a cable of the cable sheet. */
export function readImportBomLines(table: ReadonlyArray<readonly unknown[]>): ReadBomResult {
  const { header, at: headerAt } = headerOf(table);
  const missing = missingColumns(header, IMPORT_BOM_COLUMNS);
  if (missing.length) return { missingColumns: missing, lines: [], problems: [], notes: [] };
  const twice = duplicateColumnProblems(header, IMPORT_BOM_COLUMNS, IMPORT_BOM_SHEET);
  if (twice.length) return { missingColumns: [], lines: [], problems: twice, notes: [] };
  const at = columnIndex(header);
  const lines: ImportBomLine[] = [];
  const problems: string[] = [];
  for (let r = headerAt + 1; r < table.length; r += 1) {
    const raw = table[r] ?? [];
    if (raw.every(isBlankCell)) continue;
    const sheetRow = r + 1;
    const faults = faultsOfRow(raw, IMPORT_BOM_COLUMNS, at, IMPORT_BOM_SHEET, sheetRow);
    if (faults.length) {
      problems.push(...faults);
      continue;
    }
    const materialNumber = cell(raw[at('Material No.')]);
    const rawMaterialCode = cell(raw[at('Raw Material Code')]);
    const read = cellNumber(raw[at('Consumption')]);
    const consumption = read.ok ? read.value ?? 0 : 0;
    const uom = cell(raw[at('UoM')]);
    if (!materialNumber || !rawMaterialCode) {
      problems.push(`BOM row ${sheetRow}: the Material No. and the Raw Material Code are both needed.`);
      continue;
    }
    if (read.ok === false && read.ambiguous) {
      problems.push(`BOM row ${sheetRow}, column Consumption: ${read.reason}`);
      continue;
    }
    if (!(consumption > 0)) {
      problems.push(`BOM row ${sheetRow}: the Consumption must be a number above zero.`);
      continue;
    }
    if (!uom) {
      problems.push(`BOM row ${sheetRow}: the UoM is empty.`);
      continue;
    }
    lines.push({ sheetRow, materialNumber, rawMaterialCode, consumption, uom, processStage: cell(raw[at('Process Stage')]) });
  }
  if (lines.length > IMPORT_BOM_MAX_LINES) problems.push(`The "${IMPORT_BOM_SHEET}" sheet has ${lines.length} lines; at most ${IMPORT_BOM_MAX_LINES} are imported at once.`);
  return { missingColumns: [], lines, problems, notes: unreadColumnNotes(table, headerAt, IMPORT_BOM_COLUMNS, 'BOM sheet: c') };
}

/** The stage a BOM line is stored with: an empty one is OTHER. Lines are compared on this, never on the stage as typed. */
export const importBomStage = (stage: string | null | undefined): string => normalizeBomStage(String(stage ?? '').trim());

/** The same raw material twice in one stage of one cable: approval would fail on the unique line, so the upload refuses it. */
export function repeatedBomLineProblems(lines: readonly ImportBomLine[]): string[] {
  const seen = new Map<string, number>();
  const problems: string[] = [];
  for (const line of lines) {
    const stage = importBomStage(line.processStage);
    const key = `${line.materialNumber.toUpperCase()}|${line.rawMaterialCode.toUpperCase()}|${stage}`;
    const first = seen.get(key);
    if (first !== undefined) problems.push(`BOM row ${line.sheetRow}: ${line.rawMaterialCode} is repeated for ${line.materialNumber} in the ${stage.toLowerCase()} stage (first on row ${first}). Give each raw material once per stage; an empty stage is the other stage.`);
    else seen.set(key, line.sheetRow);
  }
  return problems;
}

/** The fields of an existing Cable Master cable that the template can change, with the template column that carries each. */
export const IMPORT_COMPARED_FIELDS: ReadonlyArray<{ column: ImportCableColumn; field: string }> = [
  { column: 'Designation', field: 'description' },
  { column: 'Family', field: 'family' },
  { column: 'Voltage', field: 'voltage' },
  { column: 'Conductor', field: 'conductor' },
  { column: 'Size mm2', field: 'conductorSize' },
  { column: 'Cores', field: 'cores' },
  { column: 'Insulation', field: 'insulation' },
  { column: 'Screen', field: 'screen' },
  { column: 'Armour', field: 'armour' },
  { column: 'Sheath', field: 'sheath' },
  { column: 'Standard', field: 'standard' },
  { column: 'Outer Diameter mm', field: 'diameter' },
  { column: 'Weight kg/km', field: 'weight' },
];

const same = (a: unknown, b: unknown): boolean => {
  const x = cell(a).toUpperCase();
  const y = cell(b).toUpperCase();
  if (!x || !y) return x === y;
  const nx = Number(x.replace(',', '.'));
  const ny = Number(y.replace(',', '.'));
  return Number.isFinite(nx) && Number.isFinite(ny) && /^[\d.,\s-]+$/.test(x) && /^[\d.,\s-]+$/.test(y) ? Math.abs(nx - ny) < 1e-6 : x === y;
};

/**
 * What the workbook would change on a cable that is already in the Cable Master: every compared field the file states and that differs.
 * A field the file leaves empty changes nothing. The change is stored for the approver and for R13-10A; it is never applied in place.
 */
export function proposedChangeOf(row: ImportCableRow, existing: Record<string, unknown>): Record<string, { from: string; to: string }> {
  const out: Record<string, { from: string; to: string }> = {};
  for (const { column, field } of IMPORT_COMPARED_FIELDS) {
    let to = row.values[column];
    if (!to) continue;
    if (IMPORT_NUMBER_COLUMNS.includes(column)) {
      const n = storedImportNumber(to);
      if (n.ok && n.value !== null) to = String(n.value);
      // A figure that cannot be read one way is shown as it is stored, and is a difference: approval refuses the row.
      else {
        out[field] = { from: cell(existing[field]), to };
        continue;
      }
    }
    if (!same(existing[field], to)) out[field] = { from: cell(existing[field]), to };
  }
  return out;
}

/** One line of the BOM a cable has now (the BOM version in force). */
export interface CurrentBomLine {
  rawMaterialCode: string;
  processStage: string;
  consumption: number;
  uom: string;
}

export const bomKey = (code: string, stage: string) => `${String(code).trim().toUpperCase()}|${importBomStage(stage)}`;
export const bomLabel = (code: string, stage: string) => `BOM ${String(code).trim()}${stage ? ` (${String(stage).trim().toLowerCase()})` : ''}`;
const bomFigure = (consumption: number, uom: string) => `${Number(consumption.toFixed(6))} ${uom}`.trim();

/** One rule of "the same quantity", for the screen and for approval: six decimals, and the unit whatever its case. */
export function sameBomQuantity(a: number, aUom: string, b: number, bUom: string): boolean {
  const six = (n: number) => Math.round(Number(n) * 1e6);
  return six(a) === six(b) && String(aUom).trim().toLowerCase() === String(bUom).trim().toLowerCase();
}

export interface PairedBomLine {
  line: ImportBomLine | null;
  now: CurrentBomLine | null;
  state: 'ADDED' | 'REMOVED' | 'CHANGED' | 'SAME';
}

/** The file's lines beside the lines in force, paired on raw material and stage: every line of the file, then every line the file drops. */
export function pairImportBom(fileLines: readonly ImportBomLine[], current: readonly CurrentBomLine[]): PairedBomLine[] {
  const waiting = new Map<string, CurrentBomLine[]>();
  for (const l of current) {
    const key = bomKey(l.rawMaterialCode, l.processStage);
    waiting.set(key, [...(waiting.get(key) ?? []), l]);
  }
  const pairs = fileLines.map((line): PairedBomLine => {
    const held = waiting.get(bomKey(line.rawMaterialCode, line.processStage)) ?? [];
    // Where one stage holds a material twice (old data), the equal line is the pair.
    const equal = held.findIndex((h) => sameBomQuantity(h.consumption, h.uom, line.consumption, line.uom));
    const now = held.splice(Math.max(equal, 0), 1)[0] ?? null;
    return { line, now, state: !now ? 'ADDED' : equal >= 0 ? 'SAME' : 'CHANGED' };
  });
  return [...pairs, ...[...waiting.values()].flat().map((now): PairedBomLine => ({ line: null, now, state: 'REMOVED' }))];
}

/**
 * What the file's BOM would change on a cable that already has one, line by line, for the approver: a raw material the file adds, one it
 * drops (the file's BOM replaces the cable's BOM as a new BOM version) and one whose quantity or unit differs. A file with no BOM lines for
 * the cable states no BOM and changes none.
 */
export function proposedBomChangeOf(fileLines: readonly ImportBomLine[], current: readonly CurrentBomLine[]): Record<string, { from: string; to: string }> {
  const out: Record<string, { from: string; to: string }> = {};
  if (fileLines.length === 0) return out;
  for (const { line, now, state } of pairImportBom(fileLines, current)) {
    if (state === 'SAME') continue;
    const of = line ?? now!;
    out[bomLabel(of.rawMaterialCode, of.processStage)] = { from: now ? bomFigure(now.consumption, now.uom) : '—', to: line ? bomFigure(line.consumption, line.uom) : 'removed' };
  }
  return out;
}

/* ------------------------------ who may do what ------------------------------ */

export const TO_MANAGER_ROLE = 'TECHNICAL_OFFICE_MANAGER';
export const TO_ENGINEER_ROLE = 'TECHNICAL_OFFICE_ENGINEER';

const hasRole = (roleCodes: readonly string[], code: string) => roleCodes.some((r) => String(r).toUpperCase() === code);

/** Upload: Technical Office engineers and managers, by role. */
export function canUploadCableImport(roleCodes: readonly string[]): boolean {
  return hasRole(roleCodes, TO_ENGINEER_ROLE) || hasRole(roleCodes, TO_MANAGER_ROLE);
}

/** See the queue: the same people (engineers see what is waiting and what was decided; only managers decide). */
export const canSeeCableImports = canUploadCableImport;

export interface ImportDecisionGate {
  allowed: boolean;
  reason: string | null;
}

/**
 * May this person add cables to the Cable Master (approve or reject an import)? A Technical Office manager, or a Technical Office engineer
 * marked Section Head; their own upload included, unless Administration turned that off (`ownUploadBlocked`). Admin has no import approval by
 * role alone. A Section Head decides for the own team only: `teamRefusal` is what sectionHeadCableRefusal said of who brought the cable
 * (the server always gives it; left out, the answer is the right in principle).
 */
export function cableImportDecisionGate(input: { roleCodes: readonly string[]; isSectionHead?: boolean; ownUploadBlocked?: boolean; teamRefusal?: string | null }): ImportDecisionGate {
  const manager = hasRole(input.roleCodes, TO_MANAGER_ROLE);
  if (manager || (input.isSectionHead === true && hasRole(input.roleCodes, TO_ENGINEER_ROLE))) {
    if (!manager && input.teamRefusal) return { allowed: false, reason: input.teamRefusal };
    return input.ownUploadBlocked ? { allowed: false, reason: 'You uploaded this file, so another Technical Office manager or Section Head has to decide it.' } : { allowed: true, reason: null };
  }
  return { allowed: false, reason: 'Only a Technical Office manager or Section Head approves or rejects an import.' };
}

/* ------------------------------ what the queue screen reads ------------------------------ */

export interface CableImportRowView {
  id: string;
  sheetRow: number;
  materialNumber: string;
  c2No: string | null;
  designation: string;
  existingMaterial: boolean;
  proposedChange: Record<string, { from: string; to: string }> | null;
  bomLines: number;
  status: string;
  appliedMaterialNumber: string | null;
  decisionReason: string | null;
  /** For a waiting row: why approval would refuse it. */
  cannotApprove?: string[];
  /** R13-14.2: the TDS files on this row (removed ones left out). */
  tds?: CableImportTdsView[];
}

export interface CableImportTdsView {
  id: string;
  fileName: string;
  status: string;
  uploadedByName: string | null;
  /** Once approved: by whom, when, and for which version of the cable. */
  approved?: { byName: string | null; at: string; versionNo: number };
}

/** R13-14.2: a PDF that no cable of the batch was chosen for. It is not used by any approval. */
export interface CableImportUnmatchedTds {
  id: string;
  fileName: string;
  why: string;
}

export interface CableImportBatchView {
  id: string;
  fileName: string;
  uploadedByName: string | null;
  uploadedByYou: boolean;
  createdAt: string;
  status: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  /** Whether the viewer may approve or reject: Technical Office managers and Section Heads, their own upload included. */
  canDecide: boolean;
  /** Why somebody who decides cables does not decide this one (another team's, or no team is set). */
  cannotDecide?: string | null;
  /** The quotation it was uploaded on, which goes on meanwhile; null when uploaded on the Cable import page. */
  quotation?: { inquiryId: string; inquiryNumber: string; customerName: string } | null;
  pendingRows: number;
  /** What the upload did not read (columns the template does not know). */
  readNotes?: string[];
  rows: CableImportRowView[];
  /** R13-14.6: the rows of the "Drums" sheet and the drum lists of the "Cable drums" sheet (left out when the file had none). */
  drums?: CableImportDrumView[];
  cableDrums?: CableImportCableDrumView[];
  unmatchedTds?: CableImportUnmatchedTds[];
  /** Whether the viewer may add, match and remove TDS files now. */
  canChangeTds?: boolean;
}

/* ------------------- what an approved row changes on an existing cable (R13-10A) ------------------- */

export interface ImportCableColumnsChange {
  /** The Cable Master columns the file changes (numbers for the outer diameter and the weight, text for the rest). */
  data: Record<string, string | number>;
  /** The compared fields that differ, for the version's reason and the audit. */
  changedFields: string[];
}

/**
 * The Cable Master columns a staged row changes on a cable that is already there, worked out at approval time against the cable as it is
 * then. A field the file leaves empty changes nothing; an outer diameter or weight that is not a positive number is not applied.
 */
export function importChangeForExistingCable(values: Record<string, string | undefined>, existing: Record<string, unknown>): ImportCableColumnsChange {
  const row = { sheetRow: 0, materialNumber: '', c2No: null, designation: values.Designation ?? '', values: values as Record<ImportCableColumn, string> } as ImportCableRow;
  const diff = proposedChangeOf(row, existing);
  const data: Record<string, string | number> = {};
  for (const [field, { to }] of Object.entries(diff)) {
    if (field === 'diameter' || field === 'weight') {
      const n = storedImportNumber(to);
      if (n.ok && n.value !== null) data[field] = n.value;
    } else {
      data[field] = to;
    }
  }
  return { data, changedFields: Object.keys(data) };
}

/** Two BOMs are the same when they hold the same lines (raw material, consumption, unit and stage), whatever the order. */
export function sameImportBom(
  a: ReadonlyArray<{ rawMaterialCode: string; consumption: number; uom: string; processStage: string }>,
  b: ReadonlyArray<{ rawMaterialCode: string; consumption: number; uom: string; processStage: string }>
): boolean {
  const key = (l: { rawMaterialCode: string; consumption: number; uom: string; processStage: string }) =>
    `${String(l.rawMaterialCode).trim().toUpperCase()}|${(Math.round(Number(l.consumption) * 1e6) / 1e6).toString()}|${String(l.uom).trim().toLowerCase()}|${importBomStage(l.processStage)}`;
  const x = a.map(key).sort();
  const y = b.map(key).sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
}
