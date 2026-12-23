/**
 * The cable import workbook and who may do what with it (pure). R13-9, decision D6.
 *
 * C2 is the source of cable data; until there is a live link, a Technical Office engineer uploads an Excel template. The rows are
 * STAGED (never usable in a quotation or in costing) until a Technical Office manager approves them. The rules:
 *   - the template has a fixed set of columns; a workbook missing one is refused by its name;
 *   - upload: Technical Office engineers and managers (by role; not Sales, not customers, not Admin by role alone);
 *   - decision: any user with the TECHNICAL_OFFICE_MANAGER role (Section Heads included, whatever their label), never Admin by role
 *     alone, never the person who uploaded the batch; a rejection needs a reason;
 *   - an approved new material becomes a cable; an approved change to an existing material is never applied in place.
 * The label "Section Head" (UserAccount.isTechnicalOfficeSectionHead) is not read anywhere here: it carries no permission.
 */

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
}

const cell = (v: unknown): string => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The template columns the header lacks, by their names (the match ignores case, spaces and punctuation). */
export function missingColumns(header: readonly unknown[], expected: readonly string[]): string[] {
  const have = new Set(header.map((h) => keyOf(cell(h))));
  return expected.filter((c) => !have.has(keyOf(c)));
}

function columnIndex(header: readonly unknown[]): (label: string) => number {
  const index = new Map(header.map((h, i) => [keyOf(cell(h)), i]));
  return (label) => index.get(keyOf(label)) ?? -1;
}

export interface ReadCablesResult {
  missingColumns: string[];
  rows: ImportCableRow[];
  /** A row that cannot be staged, said in words with its row number (the whole upload is refused when any exists). */
  problems: string[];
}

/** The cable sheet as rows: the first row is the header. Blank rows are skipped. */
export function readImportCableRows(table: ReadonlyArray<readonly unknown[]>): ReadCablesResult {
  const header = table[0] ?? [];
  const missing = missingColumns(header, IMPORT_CABLE_COLUMNS);
  if (missing.length) return { missingColumns: missing, rows: [], problems: [] };
  const at = columnIndex(header);
  const rows: ImportCableRow[] = [];
  const problems: string[] = [];
  const seen = new Map<string, number>();
  for (let r = 1; r < table.length; r += 1) {
    const raw = table[r] ?? [];
    if (raw.every((c) => !cell(c))) continue;
    const values = Object.fromEntries(IMPORT_CABLE_COLUMNS.map((c) => [c, cell(raw[at(c)])])) as Record<ImportCableColumn, string>;
    const sheetRow = r + 1;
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
  return { missingColumns: [], rows, problems };
}

export interface ReadBomResult {
  missingColumns: string[];
  lines: ImportBomLine[];
  problems: string[];
}

/** The BOM sheet (optional): one line per raw material of a cable of the cable sheet. */
export function readImportBomLines(table: ReadonlyArray<readonly unknown[]>): ReadBomResult {
  const header = table[0] ?? [];
  const missing = missingColumns(header, IMPORT_BOM_COLUMNS);
  if (missing.length) return { missingColumns: missing, lines: [], problems: [] };
  const at = columnIndex(header);
  const lines: ImportBomLine[] = [];
  const problems: string[] = [];
  for (let r = 1; r < table.length; r += 1) {
    const raw = table[r] ?? [];
    if (raw.every((c) => !cell(c))) continue;
    const sheetRow = r + 1;
    const materialNumber = cell(raw[at('Material No.')]);
    const rawMaterialCode = cell(raw[at('Raw Material Code')]);
    const consumption = Number(cell(raw[at('Consumption')]).replace(',', '.'));
    const uom = cell(raw[at('UoM')]);
    if (!materialNumber || !rawMaterialCode) {
      problems.push(`BOM row ${sheetRow}: the Material No. and the Raw Material Code are both needed.`);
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
  return { missingColumns: [], lines, problems };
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
    const to = row.values[column];
    if (!to) continue;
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

const bomKey = (code: string, stage: string) => `${String(code).trim().toUpperCase()}|${String(stage ?? '').trim().toUpperCase()}`;
const bomLabel = (code: string, stage: string) => `BOM ${String(code).trim()}${stage ? ` (${String(stage).trim().toLowerCase()})` : ''}`;
const bomFigure = (consumption: number, uom: string) => `${Number(consumption.toFixed(6))} ${uom}`.trim();

/**
 * What the file's BOM would change on a cable that already has one, line by line, for the approver: a raw material the file adds, one it
 * drops (the file's BOM replaces the cable's BOM as a new BOM version) and one whose quantity or unit differs. A file with no BOM lines for
 * the cable states no BOM and changes none.
 */
export function proposedBomChangeOf(fileLines: readonly ImportBomLine[], current: readonly CurrentBomLine[]): Record<string, { from: string; to: string }> {
  const out: Record<string, { from: string; to: string }> = {};
  if (fileLines.length === 0) return out;
  const now = new Map(current.map((l) => [bomKey(l.rawMaterialCode, l.processStage), l]));
  const file = new Map(fileLines.map((l) => [bomKey(l.rawMaterialCode, l.processStage), l]));
  for (const [key, l] of file) {
    const has = now.get(key);
    if (!has) out[bomLabel(l.rawMaterialCode, l.processStage)] = { from: '—', to: bomFigure(l.consumption, l.uom) };
    else if (Math.abs(has.consumption - l.consumption) > 1e-9 || String(has.uom).toUpperCase() !== String(l.uom).toUpperCase()) {
      out[bomLabel(l.rawMaterialCode, l.processStage)] = { from: bomFigure(has.consumption, has.uom), to: bomFigure(l.consumption, l.uom) };
    }
  }
  for (const [key, l] of now) if (!file.has(key)) out[bomLabel(l.rawMaterialCode, l.processStage)] = { from: bomFigure(l.consumption, l.uom), to: 'removed' };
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
 * May this person decide this batch? Only the TECHNICAL_OFFICE_MANAGER role (read from the role codes, never from a name, an email or the
 * Section Head label), and never the person who uploaded it, whatever their role. Admin has no import approval.
 */
export function cableImportDecisionGate(input: { roleCodes: readonly string[]; userId: string | null | undefined; uploadedByUserId: string }): ImportDecisionGate {
  if (!hasRole(input.roleCodes, TO_MANAGER_ROLE)) return { allowed: false, reason: 'Only a Technical Office manager approves or rejects an import.' };
  if (input.userId && input.userId === input.uploadedByUserId) return { allowed: false, reason: 'You uploaded this file, so another Technical Office manager has to decide it.' };
  return { allowed: true, reason: null };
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
  /** Whether the viewer may approve or reject (false on their own upload and for anyone without the manager role). */
  canDecide: boolean;
  /** Why not, in words, when the viewer is a manager who cannot. */
  cannotDecideBecause: string | null;
  pendingRows: number;
  rows: CableImportRowView[];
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
      const n = Number(String(to).replace(',', '.'));
      if (Number.isFinite(n) && n > 0) data[field] = n;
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
    `${String(l.rawMaterialCode).trim().toUpperCase()}|${(Math.round(Number(l.consumption) * 1e6) / 1e6).toString()}|${String(l.uom).trim().toLowerCase()}|${String(l.processStage ?? '').trim().toUpperCase()}`;
  const x = a.map(key).sort();
  const y = b.map(key).sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
}
