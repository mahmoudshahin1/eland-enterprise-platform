import {
  cableWeightKgFromCuttingLength,
  drumCapacityFillPercent,
} from '../services/drumMasterService';

export interface InquiryDrumScheduleRow {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
  drumTolerancePercent: number;
  drumTolerancePositivePercent?: number;
  drumToleranceNegativePercent?: number;
}

export type InquiryDrumScheduleLifecycleStatus = 'DRAFT' | 'CONFIRMED' | 'SUPERSEDED';

/** How the Version A drum schedule was produced (UX-1b). Missing source on legacy rows = MANUAL. */
export type InquiryDrumPlanSource = 'AUTO' | 'MANUAL';

export interface InquiryDrumSchedule {
  cableTolerancePercent: number;
  rows: InquiryDrumScheduleRow[];
  lifecycleStatus?: InquiryDrumScheduleLifecycleStatus;
  versionNo?: number;
  confirmedAt?: string | null;
  source?: InquiryDrumPlanSource;
}

export interface DrumScheduleRowMetrics {
  nominalLineM: number;
  minLineM: number;
  maxLineM: number;
  cableWeightPerDrumKg: number;
  totalLineWeightKg: number;
  fillPercent: number | null;
}

export function computeDrumScheduleRowMetrics(
  row: Pick<
    InquiryDrumScheduleRow,
    'noOfDrums' | 'cuttingLengthM' | 'drumTolerancePercent' | 'drumTolerancePositivePercent' | 'drumToleranceNegativePercent'
  >,
  approxWeightKgKm: number,
  drumCapacityKg?: number | null
): DrumScheduleRowMetrics {
  const nominalLineM = row.noOfDrums * row.cuttingLengthM;
  const positiveTolerance = Math.max(0, row.drumTolerancePositivePercent ?? row.drumTolerancePercent) / 100;
  const negativeTolerance = Math.max(0, row.drumToleranceNegativePercent ?? row.drumTolerancePercent) / 100;
  const minLineM = Math.round(nominalLineM * (1 - negativeTolerance));
  const maxLineM = Math.round(nominalLineM * (1 + positiveTolerance));
  const cableWeightPerDrumKg = cableWeightKgFromCuttingLength(row.cuttingLengthM, approxWeightKgKm);
  const totalLineWeightKg = cableWeightPerDrumKg * row.noOfDrums;
  const fillPercent =
    drumCapacityKg && drumCapacityKg > 0
      ? drumCapacityFillPercent(cableWeightPerDrumKg, drumCapacityKg)
      : null;

  return {
    nominalLineM,
    minLineM,
    maxLineM,
    cableWeightPerDrumKg,
    totalLineWeightKg,
    fillPercent,
  };
}

export function computeCableOrderLengthRange(
  totalNominalM: number,
  cableTolerancePercent: number
): { minM: number; maxM: number } {
  const tolerance = Math.max(0, cableTolerancePercent) / 100;
  return {
    minM: Math.round(totalNominalM * (1 - tolerance)),
    maxM: Math.round(totalNominalM * (1 + tolerance)),
  };
}

export function parseInquiryDrumSchedule(value: unknown): InquiryDrumSchedule | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const cableTolerancePercent = Number(raw.cableTolerancePercent);
  const rawRows = raw.rows;
  if (!Array.isArray(rawRows)) return null;

  const rows: InquiryDrumScheduleRow[] = [];
  for (const entry of rawRows) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const drumCode = String(row.drumCode || '').trim();
    const noOfDrums = Number(row.noOfDrums);
    const cuttingLengthM = Number(row.cuttingLengthM);
    const drumTolerancePercent = Number(row.drumTolerancePercent);
    const drumTolerancePositivePercent = Number(row.drumTolerancePositivePercent ?? drumTolerancePercent);
    const drumToleranceNegativePercent = Number(row.drumToleranceNegativePercent ?? drumTolerancePercent);
    if (!drumCode || !Number.isFinite(noOfDrums) || noOfDrums <= 0) continue;
    if (!Number.isFinite(cuttingLengthM) || cuttingLengthM <= 0) continue;
    if (
      !Number.isFinite(drumTolerancePositivePercent) ||
      drumTolerancePositivePercent < 0 ||
      !Number.isFinite(drumToleranceNegativePercent) ||
      drumToleranceNegativePercent < 0
    ) {
      continue;
    }
    const hasAsymmetricTolerance =
      row.drumTolerancePositivePercent != null || row.drumToleranceNegativePercent != null;
    rows.push({
      drumCode,
      noOfDrums,
      cuttingLengthM,
      drumTolerancePercent: hasAsymmetricTolerance
        ? Math.max(drumTolerancePositivePercent, drumToleranceNegativePercent)
        : drumTolerancePercent,
      ...(hasAsymmetricTolerance ? { drumTolerancePositivePercent, drumToleranceNegativePercent } : {}),
    });
  }

  if (!rows.length || !Number.isFinite(cableTolerancePercent) || cableTolerancePercent < 0) {
    return null;
  }

  const rawStatus = String(raw.lifecycleStatus || '').trim().toUpperCase();
  const lifecycleStatus: InquiryDrumScheduleLifecycleStatus | undefined =
    rawStatus === 'CONFIRMED' || rawStatus === 'DRAFT' || rawStatus === 'SUPERSEDED'
      ? rawStatus
      : undefined;
  const versionNo = Number(raw.versionNo);
  const confirmedAt = typeof raw.confirmedAt === 'string' ? raw.confirmedAt : null;
  const planSourceToken = String(raw.source || '')
    .trim()
    .toUpperCase();
  const planSource: InquiryDrumPlanSource | undefined =
    planSourceToken === 'AUTO' || planSourceToken === 'MANUAL' ? planSourceToken : undefined;

  return {
    cableTolerancePercent,
    rows,
    lifecycleStatus,
    versionNo: Number.isFinite(versionNo) && versionNo > 0 ? versionNo : undefined,
    confirmedAt,
    ...(planSource ? { source: planSource } : {}),
  };
}

export function buildInquiryDrumSchedule(
  rows: InquiryDrumScheduleRow[],
  cableTolerancePercent: number,
  extras: Partial<Pick<InquiryDrumSchedule, 'lifecycleStatus' | 'versionNo' | 'confirmedAt' | 'source'>> = {}
): InquiryDrumSchedule {
  return {
    cableTolerancePercent: Math.max(0, cableTolerancePercent),
    rows,
    ...extras,
  };
}

/** Legacy schedules without source are treated as MANUAL so VIP auto never overwrites them. */
export function inquiryDrumSchedulePlanSource(
  schedule: InquiryDrumSchedule | null | undefined
): InquiryDrumPlanSource | null {
  if (!schedule?.rows.length) return null;
  return schedule.source === 'AUTO' ? 'AUTO' : 'MANUAL';
}

export function inquiryDrumScheduleTotalLengthM(schedule: InquiryDrumSchedule | null | undefined): number {
  if (!schedule?.rows.length) return 0;
  return schedule.rows.reduce((sum, row) => sum + Number(row.noOfDrums) * Number(row.cuttingLengthM), 0);
}

/**
 * VIP Calculate: create/regenerate an AUTO plan when length > 0 and there is no MANUAL plan.
 * Length-stale AUTO plans are regenerated. MANUAL plans are never touched.
 */
export function shouldAutoOptimizeVipDrumPlan(args: {
  lengthM: number;
  schedule: InquiryDrumSchedule | null | undefined;
}): boolean {
  const lengthM = Number(args.lengthM);
  if (!(lengthM > 0)) return false;
  const planSource = inquiryDrumSchedulePlanSource(args.schedule);
  if (planSource === 'MANUAL') return false;
  if (planSource == null) return true;
  const planned = inquiryDrumScheduleTotalLengthM(args.schedule);
  return Math.abs(planned - lengthM) > 1e-6;
}

export function inquiryDrumScheduleIsConfirmed(schedule: InquiryDrumSchedule | null | undefined): boolean {
  return schedule?.lifecycleStatus === 'CONFIRMED';
}

/** Current Version A schedule has physical drum rows (CONFIRMED or not). Does not invent rows. */
export function inquiryDrumScheduleHasPhysicalPopulation(
  schedule: InquiryDrumSchedule | null | undefined
): boolean {
  if (!schedule?.rows.length) return false;
  return schedule.rows.some((row) => {
    const count = Math.floor(Number(row.noOfDrums) || 0);
    const cutting = Number(row.cuttingLengthM);
    return count > 0 && cutting > 0 && Boolean(String(row.drumCode || '').trim());
  });
}

export function canEditInquiryDrumScheduleInPlace(schedule: InquiryDrumSchedule | null | undefined): boolean {
  return schedule?.lifecycleStatus !== 'CONFIRMED';
}

export function inquiryDrumScheduleRowsEquivalent(
  left: InquiryDrumScheduleRow[] | undefined,
  right: InquiryDrumScheduleRow[] | undefined
): boolean {
  const a = left || [];
  const b = right || [];
  if (a.length !== b.length) return false;
  return a.every((row, index) => {
    const other = b[index];
    if (!other) return false;
    const positive = row.drumTolerancePositivePercent ?? row.drumTolerancePercent;
    const negative = row.drumToleranceNegativePercent ?? row.drumTolerancePercent;
    const otherPositive = other.drumTolerancePositivePercent ?? other.drumTolerancePercent;
    const otherNegative = other.drumToleranceNegativePercent ?? other.drumTolerancePercent;
    return (
      row.drumCode === other.drumCode &&
      row.noOfDrums === other.noOfDrums &&
      row.cuttingLengthM === other.cuttingLengthM &&
      positive === otherPositive &&
      negative === otherNegative
    );
  });
}

export function expandPhysicalDrumsFromInquirySchedule(
  schedule: InquiryDrumSchedule,
  inquiryLineId: string
): Array<{
  physicalDrumKey: string;
  sourceLineId: string;
  inquiryLineId: string;
  drumCode: string;
  drumDescription: null;
  drumLabel: string;
  instanceIndex: number;
  cuttingLengthM: number;
  grossWeightKg: null;
}> {
  const out: Array<{
    physicalDrumKey: string;
    sourceLineId: string;
    inquiryLineId: string;
    drumCode: string;
    drumDescription: null;
    drumLabel: string;
    instanceIndex: number;
    cuttingLengthM: number;
    grossWeightKg: null;
  }> = [];
  schedule.rows.forEach((row, rowIndex) => {
    const count = Math.floor(Number(row.noOfDrums) || 0);
    const cutting = Number(row.cuttingLengthM);
    if (!count || !(cutting > 0)) return;
    for (let i = 0; i < count; i += 1) {
      out.push({
        physicalDrumKey: `${inquiryLineId}#${rowIndex + 1}#${i + 1}`,
        sourceLineId: inquiryLineId,
        inquiryLineId,
        drumCode: row.drumCode,
        drumDescription: null,
        drumLabel: row.drumCode,
        instanceIndex: i + 1,
        cuttingLengthM: cutting,
        grossWeightKg: null,
      });
    }
  });
  return out;
}
