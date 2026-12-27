/**
 * Pure helpers for the Technical Office quotation page: drum totals, the over/under difference against
 * the required length, the TDS (technical offer) count, and how the decision buttons are grouped.
 * No React here, so the rules can be tested on their own.
 */
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import type {
  DrumScheduleValue,
  FlowAction,
  QuotationFlowDetail,
  TechnicalLine,
} from '../../services/quotationFlowApiService';
import { DEFAULT_LINE_TOLERANCE_PERCENT, effectiveLineTolerance, type LineTolerancePercent } from '../../domain/technicalOfficeLine';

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
  over: 'text-brand-500',
  under: 'text-accent-700',
  exact: 'text-green-700',
  unknown: 'text-slate-500',
};

export const DIFFERENCE_WORD: Record<LengthDifferenceTone, string> = {
  over: 'over',
  under: 'under',
  exact: 'exact',
  unknown: '',
};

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
  /** Of `done`, the cables covered only by the Cable Master sheet: not a technical offer for an approved Urgent Issue. */
  sheetOnly?: number;
}

type TdsLine = Pick<TechnicalLine, 'technicalOffer' | 'approvedTds'> & Partial<Pick<TechnicalLine, 'materialNumber' | 'masterState' | 'cableVersion' | 'approvedTdsNote'>>;

/**
 * The cable whose Cable Master sheet is this line's TDS, or null. It is the sheet Sales and the customer get for a chosen cable
 * with no file of its own. A cable still waiting for the master, or a line on an earlier cable version, has none.
 */
export function masterSheetOf(line: TdsLine): string | null {
  if (line.technicalOffer || line.approvedTds || line.approvedTdsNote || line.masterState) return null;
  if (line.cableVersion && !line.cableVersion.isLatest) return null;
  return line.materialNumber || null;
}

/** How many cables have a TDS: uploaded, approved for their cable version, or the Cable Master sheet. Shown only: a TDS is optional. */
export function tdsProgress(lines: TdsLine[]): TdsProgress {
  const total = lines.length;
  const done = lines.filter((l) => Boolean(l.technicalOffer || l.approvedTds || masterSheetOf(l))).length;
  const sheetOnly = lines.filter((l) => masterSheetOf(l)).length;
  return { done, total, complete: total > 0 && done === total, ...(sheetOnly ? { sheetOnly } : {}) };
}

/** Why Release waits, or null. A missing technical offer (TDS) never holds it (owner decision, 24 Dec): see missingTdsNote. */
export function releaseBlockedReason(progress: TdsProgress): string | null {
  return progress.total === 0 ? 'Add at least one cable before you release.' : null;
}

/** What the release says about cables without a technical offer (TDS), or null when every cable has one. */
export function missingTdsNote(progress: TdsProgress, urgentApproved = false): string | null {
  // Issue of an approved Urgent quotation wants an uploaded or approved file, so there the Cable Master sheet does not count.
  const missing = progress.total - progress.done + (urgentApproved ? (progress.sheetOnly ?? 0) : 0);
  if (missing <= 0) return null;
  // With Urgent approved a Cable Master sheet does not count: say what is asked for, so it does not contradict "TDS 3 of 5".
  if (urgentApproved) {
    const sheets = progress.sheetOnly ? ' (Cable Master sheets do not count)' : '';
    return `A TDS uploaded on this quotation is still needed for ${missing} of ${progress.total} cables${sheets}. You can release without it. Urgent is approved, so Costing must upload it before the offer can be issued.`;
  }
  return `No technical offer (TDS) on ${missing} of ${progress.total} cables. You can release without it.`;
}

/** Why Release waits for new cables, or null: only while Administration has quotations wait for the Cable Master. */
export function newCablesAwaitingApproval(lines: ReadonlyArray<Pick<TechnicalLine, 'lineNumber' | 'newCable'>>, quotationWaitsForMaster: boolean): string | null {
  if (!quotationWaitsForMaster) return null;
  const waiting = lines.filter((l) => l.newCable?.status === 'PENDING_APPROVAL');
  if (waiting.length === 0) return null;
  return `Waiting for a Technical Office manager or Section Head to add the new cable on line ${waiting.map((l) => l.lineNumber).join(', ')} to the Cable Master. Release after that.`;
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

/**
 * The + tolerance of a line: the line's own (the Tolerance column), else what its saved drums carry,
 * else 1 % — the same default the server uses for drums.
 */
export function lineTolerancePercent(line: Pick<TechnicalLine, 'drumSchedule' | 'cableTolerancePercent'>): number {
  const own = toNumber(line.cableTolerancePercent);
  if (Number.isFinite(own)) return own;
  const saved = toNumber(line.drumSchedule?.cableTolerancePercent);
  return Number.isFinite(saved) ? saved : DEFAULT_LINE_TOLERANCE_PERCENT;
}

/** The + / − tolerance of a line (1 % each when nobody set it), the way the server reads it. */
export function lineTolerance(line: Pick<TechnicalLine, 'cableTolerancePercent' | 'cableToleranceNegativePercent'>): LineTolerancePercent {
  return effectiveLineTolerance(line);
}

/** The ids in their new order after moving one line from one place to another (unchanged when out of range). */
export function moveLineIds(ids: readonly string[], fromIndex: number, toIndex: number): string[] {
  if (fromIndex < 0 || fromIndex >= ids.length || toIndex < 0 || toIndex >= ids.length || fromIndex === toIndex) return [...ids];
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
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
  left: 'text-accent-700',
  over: 'text-brand-500',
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
  /** R13-7B: this drum is lagged (its weight is the lagged one when that is known). */
  lagged?: boolean;
  /** R13-7B: a lagged value is missing, so the weight is understated; names what is missing. */
  understatedBy?: string[];
}

/** Most drums listed under one cable; a longer schedule says how many more there are. */
export const MAX_PHYSICAL_DRUM_ROWS = 200;

/** One row per drum: a schedule row with 3 drums gives drums 1, 2 and 3. */
export function physicalDrumRows(
  line: Pick<TechnicalLine, 'drumSchedule' | 'weightKgPerKm'> & Partial<Pick<TechnicalLine, 'lagging'>>,
  drums: Record<string, DrumInfo> | undefined
): { rows: PhysicalDrumRow[]; total: number } {
  const rows: PhysicalDrumRow[] = [];
  let drumNo = 0;
  const cableKgPerKm = toNumber(line.weightKgPerKm);
  for (const r of line.drumSchedule?.rows ?? []) {
    const count = Math.max(0, Math.floor(toNumber(r.noOfDrums) || 0));
    const length = toNumber(r.cuttingLengthM);
    const info = drums?.[r.drumCode];
    // R13-7B: a lagged drum weighs what the server resolved (the lagged weight, or the plain one with the issue named).
    const lag = line.lagging?.rows.find((x) => x.key === drumRowKey(r.drumCode, toNumber(r.cuttingLengthM)));
    const empty = lag?.lagged ? toNumber(lag.emptyWeightKg) : toNumber(info?.emptyWeightKg);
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
        ...(lag?.lagged ? { lagged: true, understatedBy: lag.issues.map((i) => i.message) } : {}),
      });
    }
  }
  return { rows, total: drumNo };
}

export function formatKg(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)} kg`;
}
