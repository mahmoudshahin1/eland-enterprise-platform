/**
 * What the approver of a cable import sees, row by row (pure). R13-14.1: every template column and every BOM line, before approving.
 *
 * A row that still waits is compared with the cable and the BOM in force NOW (that is what approval applies). A decided row shows the file's
 * values and the change that was stored at upload; it is not compared with anything live.
 */
import {
  IMPORT_CABLE_COLUMNS, IMPORT_COMPARED_FIELDS, bomLabel, importApprovalBlockers, importBomStage, pairImportBom, proposedBomChangeOf, proposedChangeOf, type CurrentBomLine, type ImportBomLine, type ImportCableColumn,
  type ImportCableRow,
} from './cableImport';

export type ImportFieldState = 'NEW' | 'SAME' | 'CHANGED' | 'NOT_GIVEN';
export type ImportBomState = 'ADDED' | 'REMOVED' | 'CHANGED' | 'SAME';

export interface ImportReviewField {
  label: ImportCableColumn;
  /** The file's value ('' = not given). */
  file: string;
  /** The value the cable has now (of a decided row: what it was before a stored change). Null when there is nothing to show. */
  current: string | null;
  state: ImportFieldState;
  /** The file differs, but an import never changes this column: the cable keeps its value. */
  keptByRule: boolean;
}

export interface ImportReviewBomLine {
  rawMaterialCode: string;
  description: string | null;
  processStage: string;
  /** Null on a line the file drops. */
  consumption: number | null;
  uom: string | null;
  currentConsumption: number | null;
  currentUom: string | null;
  state: ImportBomState;
}

export interface ImportRowReview {
  /** R13-14.2: for a waiting row, the TDS files an approval would take, read with the fingerprint. */
  tds?: Array<{ id: string; fileName: string; matchedBy: string | null }>;
  rowId: string;
  /** True while the row waits: the comparison is with what is in force now. */
  live: boolean;
  fields: ImportReviewField[];
  bom: ImportReviewBomLine[];
  /** The file gives no BOM for a cable that is already there: its BOM stays. */
  bomKept: boolean;
  /** For a waiting row: why approval would refuse it ("Cannot be approved: ..."). */
  blockers?: string[];
}

export interface StagedRowForReview {
  id: string;
  materialNumber: string;
  existingMaterial: boolean;
  status: string;
  values: Record<string, string | undefined>;
  bom: readonly ImportBomLine[];
  proposedChange: Record<string, { from: string; to: string }> | null;
}

/** What is in force now for a waiting row of a cable that is already there. */
export interface CurrentCable {
  cable: Record<string, unknown>;
  bom: readonly CurrentBomLine[];
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
const NUMBER_FIELDS = new Set(['diameter', 'weight']);

/** The stored value of a cable column as the screen shows it: a weight or diameter of 0 means none was given. */
const shownCurrent = (field: string, value: unknown): string => (NUMBER_FIELDS.has(field) && Number(value) === 0 ? '' : text(value));

function fieldsOf(row: StagedRowForReview, current: CurrentCable | null, live: boolean): ImportReviewField[] {
  const values = IMPORT_CABLE_COLUMNS.reduce((out, c) => ({ ...out, [c]: text(row.values[c]) }), {} as Record<ImportCableColumn, string>);
  const staged: ImportCableRow = { sheetRow: 0, materialNumber: row.materialNumber, c2No: values['C2 No.'] || null, designation: values.Designation, values };
  const change = live ? (current ? proposedChangeOf(staged, current.cable) : {}) : row.proposedChange ?? {};
  return IMPORT_CABLE_COLUMNS.map((label): ImportReviewField => {
    const file = values[label];
    const compared = IMPORT_COMPARED_FIELDS.find((f) => f.column === label)?.field;
    const base = { label, file, keptByRule: false };
    if (!row.existingMaterial) return { ...base, current: null, state: file ? 'NEW' : 'NOT_GIVEN' };
    if (!compared) {
      // The material number finds the cable and the C2 number is only set when a cable is created.
      const now = live && current ? text(current.cable[label === 'C2 No.' ? 'itemCode' : 'materialNumber']) : null;
      const differs = Boolean(file) && now !== null && file.toUpperCase() !== now.toUpperCase();
      return { ...base, current: now, state: file ? 'SAME' : 'NOT_GIVEN', keptByRule: differs };
    }
    const stored = change[compared];
    const now = live ? (current ? shownCurrent(compared, current.cable[compared]) : null) : stored ? stored.from : null;
    return { ...base, current: now, state: !file ? 'NOT_GIVEN' : stored ? 'CHANGED' : 'SAME' };
  });
}

/** Every line of the file and every line the file drops. */
function liveBomOf(file: readonly ImportBomLine[], current: readonly CurrentBomLine[]): ImportReviewBomLine[] {
  return pairImportBom(file, current).map(({ line, now, state }): ImportReviewBomLine => {
    const of = line ?? now!;
    return {
      rawMaterialCode: of.rawMaterialCode, description: null, processStage: importBomStage(of.processStage), consumption: line ? line.consumption : null, uom: line ? line.uom : null,
      currentConsumption: now ? now.consumption : null, currentUom: now ? now.uom : null, state,
    };
  });
}

/** What a waiting row would change on a cable that is there: the same reading approval uses. The queue's "What changes" is this. */
export function liveImportChange(values: Record<string, string | undefined>, bom: readonly ImportBomLine[], current: CurrentCable): Record<string, { from: string; to: string }> {
  const row: ImportCableRow = { sheetRow: 0, materialNumber: '', c2No: null, designation: text(values.Designation), values: values as Record<ImportCableColumn, string> };
  return { ...proposedChangeOf(row, current.cable), ...proposedBomChangeOf(bom, current.bom) };
}

/** "2.5 kg" as stored in a change. */
function storedQuantity(figure: string): { consumption: number | null; uom: string | null } {
  const [n, ...uom] = figure.split(' ');
  return Number.isFinite(Number(n)) ? { consumption: Number(n), uom: uom.join(' ') } : { consumption: null, uom: null };
}

/** The BOM of a decided row: the file's lines, and what the change stored at upload says about them. */
function storedBomOf(row: StagedRowForReview): ImportReviewBomLine[] {
  const change = row.proposedChange ?? {};
  const used = new Set<string>();
  const lines = row.bom.map((l): ImportReviewBomLine => {
    const label = bomLabel(l.rawMaterialCode, l.processStage);
    const stored = change[label];
    used.add(label);
    const before = stored ? storedQuantity(stored.from) : { consumption: null, uom: null };
    return {
      rawMaterialCode: l.rawMaterialCode, description: null, processStage: importBomStage(l.processStage), consumption: l.consumption, uom: l.uom,
      currentConsumption: before.consumption, currentUom: before.uom,
      state: !row.existingMaterial || stored?.from === '—' ? 'ADDED' : stored ? 'CHANGED' : 'SAME',
    };
  });
  const dropped = Object.entries(change)
    .filter(([label, c]) => label.startsWith('BOM ') && c.to === 'removed' && !used.has(label))
    .map(([label, c]): ImportReviewBomLine => {
      const [, code, stage] = /^BOM (.*?)(?: \(([a-z]+)\))?$/.exec(label)!;
      const before = storedQuantity(c.from);
      return { rawMaterialCode: code, description: null, processStage: importBomStage(stage), consumption: null, uom: null, currentConsumption: before.consumption, currentUom: before.uom, state: 'REMOVED' };
    });
  return [...lines, ...dropped];
}

/**
 * One staged row for the approver. `current` is null for a new cable and for a decided row. `masterNumber` is the number of the cable in the
 * Cable Master the row means now (null: none); left out, a waiting row is checked against `current`. `rawMaterials`: see importApprovalBlockers.
 */
export function buildImportRowReview(row: StagedRowForReview, current: CurrentCable | null, descriptions: ReadonlyMap<string, string>, masterNumber?: string | null, rawMaterials?: ReadonlySet<string>): ImportRowReview {
  const live = row.status === 'PENDING_APPROVAL';
  const bomKept = row.existingMaterial && row.bom.length === 0;
  const lines = bomKept ? [] : live ? liveBomOf(row.bom, current?.bom ?? []) : storedBomOf(row);
  return {
    rowId: row.id, live, bomKept,
    fields: fieldsOf(row, live ? current : null, live),
    bom: lines.map((l) => ({ ...l, description: descriptions.get(l.rawMaterialCode) ?? null })),
    blockers: live ? importApprovalBlockers(row, masterNumber !== undefined ? masterNumber : current ? row.materialNumber : null, rawMaterials).map((b) => `Cannot be approved: ${b}`) : [],
  };
}
