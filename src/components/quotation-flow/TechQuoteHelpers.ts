/**
 * Pure helpers for the Technical Office quotation page: drum totals, the over/under difference against
 * the required length, the TDS (technical offer) count, and how the decision buttons are grouped.
 * No React here, so the rules can be tested on their own.
 */
import type {
  DrumScheduleValue,
  FlowAction,
  QuotationFlowDetail,
  TechnicalLine,
} from '../../services/quotationFlowApiService';

/** One editable row of the cutting-length dialog. Numbers stay strings while the engineer types. */
export interface TechQuoteCuttingRow {
  key: string;
  drumCode: string;
  noOfDrums: string;
  cuttingLengthM: string;
  drumTolerancePercent: string;
}

const toNumber = (v: unknown): number => {
  if (v === null || v === undefined || v === '') return NaN;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
};

/** Metres of cable on one row: drums × cutting length (0 when either is not a number yet). */
export function rowLengthM(row: { noOfDrums: unknown; cuttingLengthM: unknown }): number {
  const drums = toNumber(row.noOfDrums);
  const length = toNumber(row.cuttingLengthM);
  if (!Number.isFinite(drums) || !Number.isFinite(length)) return 0;
  return drums * length;
}

/** Σ drums × cutting length over every row. */
export function scheduleTotalM(rows: Array<{ noOfDrums: unknown; cuttingLengthM: unknown }>): number {
  return rows.reduce((sum, row) => sum + rowLengthM(row), 0);
}

/** Total number of drums over every row. */
export function scheduleDrumCount(rows: Array<{ noOfDrums: unknown }>): number {
  return rows.reduce((sum, row) => {
    const n = toNumber(row.noOfDrums);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

export type LengthDifferenceTone = 'over' | 'under' | 'exact' | 'unknown';

export interface LengthDifference {
  /** total − required, in metres (0 when the required length is unknown). */
  diffM: number;
  tone: LengthDifferenceTone;
  /** "+120 m", "−50 m", "0 m" or "—". */
  label: string;
}

const METRE_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export function formatMetres(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${METRE_FORMAT.format(value)} m`;
}

/**
 * How far the drums are from the required length. Over (+) means more cable than required,
 * under (−) means less. Tiny floating-point noise counts as exact.
 */
export function lengthDifference(totalM: number, requiredM: number | null | undefined): LengthDifference {
  const required = toNumber(requiredM);
  if (!Number.isFinite(required) || required <= 0) return { diffM: 0, tone: 'unknown', label: '—' };
  const raw = totalM - required;
  const diffM = Math.abs(raw) < 0.005 ? 0 : Math.round(raw * 100) / 100;
  if (diffM === 0) return { diffM: 0, tone: 'exact', label: '0 m' };
  if (diffM > 0) return { diffM, tone: 'over', label: `+${METRE_FORMAT.format(diffM)} m` };
  return { diffM, tone: 'under', label: `−${METRE_FORMAT.format(Math.abs(diffM))} m` };
}

export const DIFFERENCE_CLASS: Record<LengthDifferenceTone, string> = {
  over: 'text-[#0050a2]',
  under: 'text-[#f05335]',
  exact: 'text-green-700',
  unknown: 'text-slate-500',
};

export const DIFFERENCE_WORD: Record<LengthDifferenceTone, string> = {
  over: 'over',
  under: 'under',
  exact: 'exact',
  unknown: '',
};

let rowSeq = 0;
export function newCuttingRowKey(): string {
  rowSeq += 1;
  return `row-${Date.now().toString(36)}-${rowSeq}`;
}

const asText = (v: unknown): string => (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v));

/** The dialog's rows from a saved schedule (empty when there is none). */
export function rowsFromSchedule(schedule: DrumScheduleValue | null | undefined): TechQuoteCuttingRow[] {
  if (!schedule || !Array.isArray(schedule.rows)) return [];
  return schedule.rows.map((r) => ({
    key: newCuttingRowKey(),
    drumCode: asText(r.drumCode),
    noOfDrums: asText(r.noOfDrums),
    cuttingLengthM: asText(r.cuttingLengthM),
    drumTolerancePercent: asText(r.drumTolerancePercent ?? 0),
  }));
}

/** A blank row; the tolerance starts from the cable tolerance. */
export function blankCuttingRow(tolerancePercent: number | string = 0): TechQuoteCuttingRow {
  return { key: newCuttingRowKey(), drumCode: '', noOfDrums: '1', cuttingLengthM: '', drumTolerancePercent: asText(tolerancePercent) || '0' };
}

/** What is wrong with the rows, in one sentence, or null when they can be saved. */
export function cuttingRowsProblem(rows: TechQuoteCuttingRow[], cableTolerancePercent: string | number): string | null {
  const tol = toNumber(cableTolerancePercent);
  if (!Number.isFinite(tol) || tol < 0) return 'The cable tolerance must be zero or more.';
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const n = i + 1;
    if (!r.drumCode.trim()) return `Row ${n}: choose a drum code.`;
    const drums = toNumber(r.noOfDrums);
    if (!Number.isFinite(drums) || drums <= 0 || !Number.isInteger(drums)) return `Row ${n}: the number of drums must be a whole number above zero.`;
    const length = toNumber(r.cuttingLengthM);
    if (!Number.isFinite(length) || length <= 0) return `Row ${n}: the cutting length must be more than zero.`;
    const rowTol = toNumber(r.drumTolerancePercent);
    if (!Number.isFinite(rowTol) || rowTol < 0) return `Row ${n}: the tolerance must be zero or more.`;
  }
  return null;
}

/** The schedule written by Save: the manual rows, or null to clear the drums when there are none. */
export function manualScheduleFromRows(
  rows: TechQuoteCuttingRow[],
  cableTolerancePercent: string | number,
  source: 'MANUAL' | 'AUTO' = 'MANUAL'
): DrumScheduleValue | null {
  if (!rows.length) return null;
  return {
    cableTolerancePercent: toNumber(cableTolerancePercent),
    rows: rows.map((r) => ({
      drumCode: r.drumCode.trim(),
      noOfDrums: toNumber(r.noOfDrums),
      cuttingLengthM: toNumber(r.cuttingLengthM),
      drumTolerancePercent: toNumber(r.drumTolerancePercent),
    })),
    source,
  };
}

/** Short text for the grid: "3 drums · 1,500 m" or "Not set". */
export function cuttingSummary(schedule: DrumScheduleValue | null | undefined): string {
  if (!schedule || !Array.isArray(schedule.rows) || schedule.rows.length === 0) return 'Not set';
  const drums = scheduleDrumCount(schedule.rows);
  return `${METRE_FORMAT.format(drums)} drum${drums === 1 ? '' : 's'} · ${formatMetres(scheduleTotalM(schedule.rows))}`;
}

export interface TdsProgress {
  done: number;
  total: number;
  complete: boolean;
}

/** Release needs a technical offer (TDS) on every cable, and at least one cable. */
export function tdsProgress(lines: Array<Pick<TechnicalLine, 'technicalOffer'>>): TdsProgress {
  const total = lines.length;
  const done = lines.filter((l) => Boolean(l.technicalOffer)).length;
  return { done, total, complete: total > 0 && done === total };
}

export function releaseBlockedReason(progress: TdsProgress): string | null {
  if (progress.total === 0) return 'Add at least one cable before you release.';
  if (!progress.complete) return `Upload the technical offer (TDS) for every cable first: ${progress.done} of ${progress.total} done.`;
  return null;
}

/** The decisions the Technical Office page shows, in the order they appear. */
export const TECH_QUOTE_ACTIONS: FlowAction[] = [
  'take',
  'resume',
  'release',
  'assign',
  'delegate',
  'return_to_box',
  'hold',
  'send_to_procurement',
  'return_to_sales',
  'reject',
];

/** These run with one click; everything else opens the action dialog (Return to box needs a reason). */
export const ONE_CLICK_ACTIONS: ReadonlySet<FlowAction> = new Set<FlowAction>(['take', 'resume']);

export interface DecisionGroups {
  primary: FlowAction | null;
  secondary: FlowAction[];
  reject: boolean;
}

/**
 * Groups the server's availableActions into the buttons: one primary (Take first, then Resume, then
 * Release), the rest secondary, and Reject on its own. Actions the page does not handle are left out.
 */
export function groupDecisions(available: FlowAction[]): DecisionGroups {
  const allowed = TECH_QUOTE_ACTIONS.filter((a) => available.includes(a));
  const primary = (['take', 'resume', 'release'] as FlowAction[]).find((a) => allowed.includes(a)) ?? null;
  return {
    primary,
    secondary: allowed.filter((a) => a !== primary && a !== 'reject'),
    reject: allowed.includes('reject'),
  };
}

/** The current version to point to from an earlier one, if the server lists it. */
export function currentVersionOf(detail: Pick<QuotationFlowDetail, 'inquiryId' | 'isCurrent' | 'versions'>) {
  if (detail.isCurrent) return null;
  return detail.versions.find((v) => v.isCurrent && v.id !== detail.inquiryId) ?? null;
}

export function displayValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  return String(v);
}

// ---------------------------------------------------------------------------------------------------
// Stage strip: Sales ● Technical Office ● Costing ● Sales

export type StageStepState = 'done' | 'current' | 'todo' | 'stopped';

export interface StageStep {
  key: 'SALES_START' | 'TECHNICAL_OFFICE' | 'COSTING' | 'SALES_END';
  label: string;
  state: StageStepState;
}

/**
 * Where the quotation is on its path. Procurement counts as part of the Technical Office step (the
 * engineer is waiting for it); a Costing question from Sales lights Costing; a rejected quotation stops
 * at the Technical Office.
 */
export function flowStageSteps(state: { stage: string; toStatus: string }): StageStep[] {
  const labels: Array<[StageStep['key'], string]> = [
    ['SALES_START', 'Sales'],
    ['TECHNICAL_OFFICE', 'Technical Office'],
    ['COSTING', 'Costing'],
    ['SALES_END', 'Sales'],
  ];
  let current = 0;
  let stopped = false;
  if (state.stage === 'TECHNICAL_OFFICE' || state.stage === 'PROCUREMENT') current = 1;
  else if (state.stage === 'COSTING' || state.stage === 'COSTING_QUESTION') current = 2;
  else if (state.stage === 'SALES' && state.toStatus === 'RELEASED') current = 3;
  else if (state.stage === 'CLOSED') {
    current = 1;
    stopped = state.toStatus === 'REJECTED';
    if (!stopped) current = state.toStatus === 'RELEASED' ? 3 : 0;
  }
  return labels.map(([key, label], i) => ({
    key,
    label,
    state: i < current ? 'done' : i === current ? (stopped ? 'stopped' : 'current') : 'todo',
  }));
}

// ---------------------------------------------------------------------------------------------------
// Cable grid: tolerance, drums, cutting status, and one row per physical drum

type DrumInfo = { drumType: string | null; description: string | null; emptyWeightKg: number | null };

/** The cable tolerance of a line: the saved schedule's, else the line's. Null when neither is set. */
export function lineTolerancePercent(line: Pick<TechnicalLine, 'drumSchedule' | 'cableTolerancePercent'>): number | null {
  const v = line.drumSchedule?.cableTolerancePercent ?? line.cableTolerancePercent;
  const n = toNumber(v);
  return Number.isFinite(n) ? n : null;
}

export function lineDrumCount(line: Pick<TechnicalLine, 'drumSchedule'>): number {
  return scheduleDrumCount(line.drumSchedule?.rows ?? []);
}

export type CuttingTone = 'complete' | 'left' | 'over' | 'unset';

export interface CuttingProgress {
  cutM: number;
  requiredM: number | null;
  /** Metres still to cut (0 when complete or over). */
  leftM: number;
  /** Metres cut above the required length. */
  overM: number;
  /** 0–100, capped. */
  percent: number;
  tone: CuttingTone;
  /** "Complete", "350 m left", "120 m over" or "Not set". */
  label: string;
}

/** How much of the required length is on drums. */
export function cuttingProgress(cutM: number, requiredInput: number | null | undefined): CuttingProgress {
  const required = toNumber(requiredInput);
  const cut = Number.isFinite(cutM) ? Math.max(0, cutM) : 0;
  if (!Number.isFinite(required) || required <= 0) {
    return { cutM: cut, requiredM: null, leftM: 0, overM: 0, percent: 0, tone: 'unset', label: cut > 0 ? formatMetres(cut) : 'Not set' };
  }
  const diff = lengthDifference(cut, required);
  const percent = Math.min(100, Math.round((cut / required) * 1000) / 10);
  if (cut === 0) return { cutM: 0, requiredM: required, leftM: required, overM: 0, percent: 0, tone: 'unset', label: 'Not set' };
  if (diff.tone === 'exact') return { cutM: cut, requiredM: required, leftM: 0, overM: 0, percent: 100, tone: 'complete', label: 'Complete' };
  if (diff.tone === 'over') return { cutM: cut, requiredM: required, leftM: 0, overM: diff.diffM, percent: 100, tone: 'over', label: `${METRE_FORMAT.format(diff.diffM)} m over` };
  const left = Math.abs(diff.diffM);
  return { cutM: cut, requiredM: required, leftM: left, overM: 0, percent, tone: 'left', label: `${METRE_FORMAT.format(left)} m left` };
}

export const CUTTING_TONE_CLASS: Record<CuttingTone, string> = {
  complete: 'text-green-700',
  left: 'text-[#f05335]',
  over: 'text-[#0050a2]',
  unset: 'text-slate-500',
};

export interface PhysicalDrumRow {
  /** 1, 2, 3 … over the whole cable. */
  drumNo: number;
  drumCode: string;
  drumType: string | null;
  lengthM: number;
  tolerancePercent: number | null;
  /** Empty drum + cable (kg/km × length); null when neither is known. */
  weightKg: number | null;
  /** True when only one of the two weights is known. */
  weightPartial: boolean;
}

/** Most drums listed under one cable; a longer schedule says how many more there are. */
export const MAX_PHYSICAL_DRUM_ROWS = 200;

/** One row per drum: a schedule row with 3 drums gives drums 1, 2 and 3. */
export function physicalDrumRows(
  line: Pick<TechnicalLine, 'drumSchedule' | 'weightKgPerKm'>,
  drums: Record<string, DrumInfo> | undefined
): { rows: PhysicalDrumRow[]; total: number } {
  const rows: PhysicalDrumRow[] = [];
  let drumNo = 0;
  const cableKgPerKm = toNumber(line.weightKgPerKm);
  for (const r of line.drumSchedule?.rows ?? []) {
    const count = Math.max(0, Math.floor(toNumber(r.noOfDrums) || 0));
    const length = toNumber(r.cuttingLengthM);
    const info = drums?.[r.drumCode];
    const empty = toNumber(info?.emptyWeightKg);
    const cableKg = Number.isFinite(cableKgPerKm) && Number.isFinite(length) ? (cableKgPerKm * length) / 1000 : NaN;
    const known = [empty, cableKg].filter((v) => Number.isFinite(v));
    const weightKg = known.length ? Math.round(known.reduce((a, b) => a + b, 0)) : null;
    const tol = toNumber(r.drumTolerancePercent);
    for (let i = 0; i < count; i += 1) {
      drumNo += 1;
      if (rows.length >= MAX_PHYSICAL_DRUM_ROWS) continue;
      rows.push({
        drumNo,
        drumCode: r.drumCode,
        drumType: info?.drumType ?? info?.description ?? null,
        lengthM: Number.isFinite(length) ? length : 0,
        tolerancePercent: Number.isFinite(tol) ? tol : null,
        weightKg,
        weightPartial: known.length === 1,
      });
    }
  }
  return { rows, total: drumNo };
}

export function formatKg(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)} kg`;
}

/** The popup's rows from a suggestion (they stay unsaved until Save). */
export function rowsFromSuggestion(rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number; drumTolerancePercent: number }>): TechQuoteCuttingRow[] {
  return rows.map((r) => ({
    key: newCuttingRowKey(),
    drumCode: r.drumCode,
    noOfDrums: asText(r.noOfDrums),
    cuttingLengthM: asText(r.cuttingLengthM),
    drumTolerancePercent: asText(r.drumTolerancePercent ?? 0),
  }));
}

/** True when the rows are exactly the suggested ones (then Save keeps them as AUTO, so Recalculate may update them). */
export function rowsMatchSuggestion(
  rows: TechQuoteCuttingRow[],
  suggestion: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number; drumTolerancePercent: number }> | null
): boolean {
  if (!suggestion || suggestion.length !== rows.length) return false;
  return rows.every((r, i) => {
    const s = suggestion[i];
    return (
      r.drumCode.trim() === s.drumCode &&
      toNumber(r.noOfDrums) === s.noOfDrums &&
      toNumber(r.cuttingLengthM) === s.cuttingLengthM &&
      toNumber(r.drumTolerancePercent) === s.drumTolerancePercent
    );
  });
}

// ---------------------------------------------------------------------------------------------------
// Container 3D view: the drums of the quotation, planned into the selected container type

export type CertifiedContainerKey = '20STD' | '40STD' | '40HQ' | '40OT';

/** The 3D view's container key for a Container Master type code (e.g. 40HQ, 40' HC, 20GP). */
export function certifiedContainerKey(typeCode: string | null | undefined): CertifiedContainerKey | null {
  const code = String(typeCode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return null;
  if (code.startsWith('20')) return '20STD';
  if (!code.startsWith('40')) return null;
  if (code.includes('OT')) return '40OT';
  if (code.includes('HQ') || code.includes('HC')) return '40HQ';
  return '40STD';
}

export interface ContainerDrumInput {
  drumCode: string;
  flangeMm: number;
  widthMm: number;
  grossWeightKg: number;
  quantity: number;
  cuttingLengthM: number;
  cableDesc?: string;
  cableCode?: string;
}

/**
 * One entry per drum row of every cable, with the Drum Master size and the gross weight (empty drum +
 * cable). Rows whose drum has no size in the Drum Master are left out and counted.
 */
export function containerDrumInputs(
  lines: Array<Pick<TechnicalLine, 'drumSchedule' | 'weightKgPerKm' | 'description' | 'materialNumber' | 'itemCode'>>,
  drums: Record<string, { emptyWeightKg: number | null; flangeMm?: number | null; widthMm?: number | null }> | undefined
): { inputs: ContainerDrumInput[]; missingSize: number } {
  const inputs: ContainerDrumInput[] = [];
  let missingSize = 0;
  for (const line of lines) {
    const kgPerKm = toNumber(line.weightKgPerKm);
    for (const r of line.drumSchedule?.rows ?? []) {
      const info = drums?.[r.drumCode];
      const flange = toNumber(info?.flangeMm);
      const width = toNumber(info?.widthMm);
      const count = Math.floor(toNumber(r.noOfDrums) || 0);
      const length = toNumber(r.cuttingLengthM);
      if (count <= 0) continue;
      if (!(flange > 0) || !(width > 0)) {
        missingSize += count;
        continue;
      }
      const empty = toNumber(info?.emptyWeightKg);
      const cable = Number.isFinite(kgPerKm) && Number.isFinite(length) ? (kgPerKm * length) / 1000 : 0;
      inputs.push({
        drumCode: r.drumCode,
        flangeMm: flange,
        widthMm: width,
        grossWeightKg: Math.round((Number.isFinite(empty) ? empty : 0) + cable),
        quantity: count,
        cuttingLengthM: Number.isFinite(length) ? length : 0,
        cableDesc: line.description ?? undefined,
        cableCode: line.materialNumber ?? line.itemCode ?? undefined,
      });
    }
  }
  return { inputs, missingSize };
}

/**
 * A number that changes whenever a cable's drums change, so the container study loads the drum plan
 * again after the engineer saves cutting and drums (its "Physical drums" and Calculate follow the save).
 */
export function containerDrumsRefreshToken(lines: Array<Pick<TechnicalLine, 'id' | 'drumSchedule'>>): number {
  const text = JSON.stringify(lines.map((l) => [l.id, l.drumSchedule ?? null]));
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash;
}
