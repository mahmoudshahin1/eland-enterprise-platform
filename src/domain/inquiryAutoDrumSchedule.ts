/**
 * One-click "Auto-optimize drums" on an inquiry line (server-side orchestration helpers, pure).
 *
 * Turns an AuthoritativeDrumPlan produced by the existing drum optimization engine into the
 * Version A inquiry drum schedule rows that are persisted and CONFIRMED, and builds the short
 * summary shown inline on the Cable Lines row. Never invents engineering data: if the engine
 * cannot produce a valid plan the caller gets a blocking reason instead of a schedule.
 */

import type { AuthoritativeDrumPlan } from './drumOptimizationService';

export interface AutoDrumScheduleRow {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
  drumTolerancePercent: number;
  drumTolerancePositivePercent: number;
  drumToleranceNegativePercent: number;
}

export interface AutoDrumScheduleSummary {
  drumCount: number;
  totalLengthM: number;
  /** e.g. "2 × 1,000 m (EWD1100-0)". */
  expression: string;
}

export type AutoDrumScheduleResult =
  | { ok: true; rows: AutoDrumScheduleRow[]; summary: AutoDrumScheduleSummary; warnings: string[] }
  | { ok: false; reason: string; warnings: string[] };

/** Parses the total length the customer typed; null when empty, non-numeric or ≤ 0. */
export function parseAutoOptimizeTotalLength(value: unknown): number | null {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim().replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function autoDrumScheduleFromPlan(plan: AuthoritativeDrumPlan, requestedTotalLengthM: number): AutoDrumScheduleResult {
  const warnings = plan.warnings ?? [];
  if (!plan.isValid || plan.lines.length === 0) {
    return {
      ok: false,
      reason: plan.blockingReasons[0] || 'No drum plan could be produced for this length.',
      warnings,
    };
  }
  const rows: AutoDrumScheduleRow[] = plan.lines.map((line) => ({
    drumCode: line.drumCode,
    noOfDrums: line.numberOfDrums,
    cuttingLengthM: line.cuttingLengthM,
    drumTolerancePercent: line.drumTolerancePercent,
    drumTolerancePositivePercent: line.drumTolerancePercent,
    drumToleranceNegativePercent: line.drumTolerancePercent,
  }));
  if (rows.some((row) => !row.drumCode || !(row.noOfDrums > 0) || !(row.cuttingLengthM > 0))) {
    return { ok: false, reason: 'The drum plan contains an incomplete row.', warnings };
  }
  const totalLengthM = rows.reduce((acc, row) => acc + row.noOfDrums * row.cuttingLengthM, 0);
  if (Math.abs(totalLengthM - requestedTotalLengthM) > 0.001) {
    // Every requested metre must be allocated; the engine never rounds a length away silently.
    return {
      ok: false,
      reason: `The drum plan allocates ${totalLengthM} m, not the requested ${requestedTotalLengthM} m.`,
      warnings,
    };
  }
  const drumCount = rows.reduce((acc, row) => acc + row.noOfDrums, 0);
  const expression = rows
    .map((row) => `${row.noOfDrums} × ${row.cuttingLengthM.toLocaleString('en-US')} m (${row.drumCode})`)
    .join(' + ');
  return { ok: true, rows, summary: { drumCount, totalLengthM, expression }, warnings };
}

/** Compact inline label for a confirmed schedule, e.g. "2 Drums". */
export function drumCountLabel(drumCount: number): string {
  return `${drumCount} ${drumCount === 1 ? 'Drum' : 'Drums'}`;
}
