/**
 * What the approver of a cable import reads about its drums (pure). R13-14.6: every column of every drum (in the file, now, state), and
 * for each cable of the "Cable drums" sheet its list beside the approved list in force now, with the warnings of the capacity rule.
 */
import type { DrumMasterRecord } from '../../types';
import { evaluateDrumForCutting } from '../drumOptimizationService';
import type { DrumExcelPreviewRow } from '../drumMasterExcelImport';
import { IMPORT_DRUM_COLUMNS, classifyImportDrums, type ImportDrumColumn } from './importDrumSheets';

/** FILLED: the file does not give it and the system writes a value of its own (clearance, max load from capacity, description). */
export type ImportDrumFieldState = 'NEW' | 'SAME' | 'CHANGED' | 'NOT_GIVEN' | 'FILLED';

export interface ImportDrumReviewField {
  label: ImportDrumColumn;
  /** The file's value ('' = not given). */
  file: string;
  /** What the drum holds now ('' when it holds nothing; null for a new drum). */
  current: string | null;
  /** The value the system fills in by itself, never one the file gave. */
  filled: string | null;
  state: ImportDrumFieldState;
}

export interface ImportDrumReview {
  rowId: string;
  sheetRow: number;
  drumCode: string;
  /** True while the row waits: the comparison is with the Drum Master now. */
  live: boolean;
  isNew: boolean;
  fields: ImportDrumReviewField[];
  blockers: string[];
  notes: string[];
}

const KEY_OF: Record<ImportDrumColumn, keyof DrumMasterRecord> = {
  'Drum Code': 'drumCode', Flange: 'flange', Barrel: 'barrel', 'Inner Width': 'innerWidth', 'Outer Width': 'outerWidth', Capacity: 'capacity',
  'Clearance Mm': 'clearanceMm', 'Max Load Kg': 'maxWeight', 'Empty Drum Net Weight Kg': 'emptyDrumNetWeightKg', Description: 'description',
  'Lagged Empty Drum Net Weight Kg': 'laggedEmptyDrumNetWeightKg', 'Lagged Outer Diameter Mm': 'laggedOuterDiameterMm', 'Lagged Outer Width Mm': 'laggedOuterWidthMm',
};

const shown = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const same = (a: string, b: string) => a === b || (a !== '' && b !== '' && Number.isFinite(Number(a)) && Math.abs(Number(a) - Number(b)) < 1e-9);

/** One staged drum row against the drum it would write on (null: a new drum), with the Drum Master's own classification. */
export function compareImportDrum(values: Record<string, string | undefined>, current: DrumMasterRecord | null): { classified: DrumExcelPreviewRow; fields: ImportDrumReviewField[] } {
  const [classified] = classifyImportDrums([{ sheetRow: 0, values }], current ? [current] : []);
  const written = classified.uploaded;
  const fields = IMPORT_DRUM_COLUMNS.map((label): ImportDrumReviewField => {
    const file = values[label] ?? '';
    const now = current ? shown(current[KEY_OF[label]]) : null;
    const after = written ? shown(written[KEY_OF[label]]) : '';
    // The code finds the drum: an existing drum keeps the code as the Drum Master writes it.
    if (label === 'Drum Code') return { label, file, current: now, filled: null, state: current ? 'SAME' : 'NEW' };
    if (file !== '') return { label, file, current: now, filled: null, state: !current ? 'NEW' : same(after || file, now ?? '') ? 'SAME' : 'CHANGED' };
    const filled = after !== '' && (!current || !same(after, now ?? '')) ? after : null;
    return { label, file, current: now, filled, state: filled === null ? 'NOT_GIVEN' : 'FILLED' };
  });
  return { classified, fields };
}

export const drumEnteredLaterMessage = (drumCode: string) => `Drum ${drumCode} entered the Drum Master after the file was uploaded. Upload the file again.`;
export const drumGoneMessage = (drumCode: string) => `Drum ${drumCode} is no longer in the Drum Master.`;

/** Why approval would refuse a waiting drum row, in the words both the screen and the server use. */
export function drumRowBlockers(row: { drumCode: string; existingDrum: boolean; values: Record<string, string | undefined> }, current: DrumMasterRecord | null): string[] {
  if (!row.existingDrum && current) return [drumEnteredLaterMessage(current.drumCode)];
  if (row.existingDrum && !current) return [drumGoneMessage(row.drumCode)];
  const { classified } = compareImportDrum(row.values, current);
  return classified.status === 'ERROR' ? [classified.errors.map((e) => e.message).join(' ')] : [];
}

/** What a waiting row changes on an existing drum: the fields that differ, as { from, to }. */
export function drumChangeOf(fields: readonly ImportDrumReviewField[]): Record<string, { from: string; to: string }> {
  const out: Record<string, { from: string; to: string }> = {};
  for (const f of fields) {
    if (f.current === null || (f.state !== 'CHANGED' && f.state !== 'FILLED')) continue;
    out[f.label] = { from: f.current, to: f.state === 'FILLED' ? `${f.filled} (filled in by the system)` : f.file };
  }
  return out;
}

/* ------------------------------ what the queue screen reads ------------------------------ */

export interface CableImportDrumView {
  id: string;
  sheetRow: number;
  drumCode: string;
  isNew: boolean;
  status: string;
  decisionReason: string | null;
  /** For an existing drum: what differs, as { column: { from, to } }. */
  proposedChange: Record<string, { from: string; to: string }> | null;
  /** For a waiting row: why approval would refuse it. */
  cannotApprove?: string[];
}

/** The drums of one cable in one import. They are picked and decided together. */
export interface CableImportCableDrumView {
  /** The first row of the list. */
  id: string;
  materialNumber: string;
  sheetRows: number[];
  drums: CableDrumEntry[];
  status: string;
  decisionReason: string | null;
  cannotApprove?: string[];
}

/* ------------------------------ a cable's drum list ------------------------------ */

export interface CableDrumEntry {
  drumCode: string;
  lengthM: number;
  isDefault: boolean;
}

export type ImportCableDrumState = 'ADDED' | 'SAME' | 'CHANGED' | 'REMOVED';

export interface ImportCableDrumLine {
  drumCode: string;
  lengthM: number;
  /** Null: the file drops this drum. */
  isDefault: boolean | null;
  /** Null: the cable does not have it now. */
  currentDefault: boolean | null;
  state: ImportCableDrumState;
  warnings: string[];
}

export interface ImportCableDrumReview {
  /** The first row of the cable's list; picking it picks the whole list. */
  id: string;
  materialNumber: string;
  live: boolean;
  lines: ImportCableDrumLine[];
  blockers: string[];
  notes: string[];
}

const pairKey = (e: { drumCode: string; lengthM: number }) => JSON.stringify([e.drumCode.toUpperCase(), Math.round(e.lengthM * 1e6)]);

/** The file's drums of one cable beside its approved list, paired on drum and length: the file's lines, then what the file drops. */
export function pairCableDrums(file: readonly CableDrumEntry[], current: readonly CableDrumEntry[]): ImportCableDrumLine[] {
  const now = new Map(current.map((c) => [pairKey(c), c]));
  const lines = file.map((f): ImportCableDrumLine => {
    const held = now.get(pairKey(f));
    now.delete(pairKey(f));
    return { drumCode: f.drumCode, lengthM: f.lengthM, isDefault: f.isDefault, currentDefault: held ? held.isDefault : null, state: !held ? 'ADDED' : held.isDefault === f.isDefault ? 'SAME' : 'CHANGED', warnings: [] };
  });
  return [...lines, ...[...now.values()].map((c): ImportCableDrumLine => ({ drumCode: c.drumCode, lengthM: c.lengthM, isDefault: null, currentDefault: c.isDefault, state: 'REMOVED', warnings: [] }))];
}

export const cableNotYetMessage = (materialNumber: string) => `Cable ${materialNumber} is not in the Cable Master yet. Approve its cable row first, or together with this.`;
export const drumNotYetMessage = (drumCode: string) => `Drum ${drumCode} is not in the Drum Master yet. Approve its drum row first, or together with this.`;

const figuresKnown = (cable: { diameterMm: number | null; weightKgKm: number | null }) => Number(cable.diameterMm) > 0 && Number(cable.weightKgKm) > 0;

const checkLength = (drum: DrumMasterRecord, cable: { diameterMm: number | null; weightKgKm: number | null }, lengthM: number) =>
  evaluateDrumForCutting({ drum, cable: { cableDiameterMm: Number(cable.diameterMm), approxWeightKgKm: Number(cable.weightKgKm) }, cuttingLengthM: lengthM, cableTolerancePercent: 0 });

/** Whether the capacity rule says the drum holds this length of the cable (false also when it cannot be checked). */
export const drumHolds = (drum: DrumMasterRecord, cable: { diameterMm: number | null; weightKgKm: number | null }, lengthM: number): boolean =>
  figuresKnown(cable) && checkLength(drum, cable, lengthM).evaluationStatus === 'SUITABLE';

/**
 * What the Technical Office's capacity rule says about this length on this drum, as warnings for the approver (empty: it holds it). The
 * rule is the one the drum plan uses (evaluateDrumForCutting: flange, barrel, width, clearance and maximum load), with no tolerance on
 * top, since a quotation's tolerance is not known here.
 */
export function drumLengthWarnings(drum: DrumMasterRecord | null, cable: { diameterMm: number | null; weightKgKm: number | null }, lengthM: number): string[] {
  if (!drum) return [];
  const out: string[] = drum.status === 'INACTIVE' ? [`Drum ${drum.drumCode} is inactive, so it will not be suggested on a quotation.`] : [];
  if (!figuresKnown(cable)) return [...out, 'The length was not checked: the cable has no outer diameter or weight.'];
  const checked = checkLength(drum, cable, lengthM);
  if (checked.evaluationStatus === 'SUITABLE') return out;
  const why = checked.rejectionReasons.join(' ') || checked.decision;
  return [...out, checked.evaluationStatus === 'INCOMPLETE_ENGINEERING_DATA' ? `The length was not checked. ${why}` : why];
}
