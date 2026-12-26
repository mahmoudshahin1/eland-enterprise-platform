/**
 * rc8: how a customer states the quantity of one cable line.
 *
 * - Total length (m) is always the quantity of the order.
 * - Drums + cutting length are optional. When both are given, drums × cutting must equal the total.
 * - When they are left empty the Technical Office plans the drums for the total.
 */
export type LengthPlanStatus = 'EMPTY' | 'TOTAL_ONLY' | 'PLANNED' | 'MISMATCH' | 'INCOMPLETE';

export interface LengthPlanInput {
  totalM: string | number | null | undefined;
  drums: string | number | null | undefined;
  cutM: string | number | null | undefined;
}

export interface LengthPlan {
  status: LengthPlanStatus;
  totalM: number | null;
  drums: number | null;
  cutM: number | null;
  /** drums × cutting, when both are set. */
  scheduledM: number | null;
  /** total − scheduled (positive = cable not on a drum yet). */
  diffM: number;
  message: string;
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export const fmtMeters = (m: number) => `${Math.round(m).toLocaleString('en-US')} m`;

export function evaluateLengthPlan(input: LengthPlanInput): LengthPlan {
  const totalM = num(input.totalM);
  const drums = num(input.drums);
  const cutM = num(input.cutM);
  const scheduledM = drums != null && cutM != null ? Math.round(drums * cutM * 1000) / 1000 : null;
  if (drums != null && Math.round(drums) !== drums) {
    return { status: 'INCOMPLETE', totalM, drums, cutM, scheduledM, diffM: 0, message: 'Drums must be a whole number.' };
  }
  if ((drums == null) !== (cutM == null)) {
    return {
      status: 'INCOMPLETE',
      totalM,
      drums,
      cutM,
      scheduledM,
      diffM: 0,
      message: drums == null ? 'Enter the number of drums too, or clear the cutting length.' : 'Enter the cutting length too, or clear the drums.',
    };
  }
  if (totalM == null && scheduledM == null) {
    return { status: 'EMPTY', totalM, drums, cutM, scheduledM, diffM: 0, message: 'Enter the total length.' };
  }
  if (scheduledM == null) {
    return {
      status: 'TOTAL_ONLY',
      totalM,
      drums,
      cutM,
      scheduledM,
      diffM: 0,
      message: `${fmtMeters(totalM as number)} — Energya's Technical Office plans the drums.`,
    };
  }
  if (totalM == null || Math.abs(totalM - scheduledM) <= 0.5) {
    return {
      status: 'PLANNED',
      totalM: totalM ?? scheduledM,
      drums,
      cutM,
      scheduledM,
      diffM: 0,
      message: `${drums} drum${drums === 1 ? '' : 's'} × ${fmtMeters(cutM as number)} = ${fmtMeters(scheduledM)}`,
    };
  }
  const diffM = totalM - scheduledM;
  return {
    status: 'MISMATCH',
    totalM,
    drums,
    cutM,
    scheduledM,
    diffM,
    message: `${drums} × ${fmtMeters(cutM as number)} = ${fmtMeters(scheduledM)}, but the total is ${fmtMeters(totalM)} (${diffM > 0 ? `${fmtMeters(diffM)} not on a drum` : `${fmtMeters(-diffM)} too much`}).`,
  };
}

/** Fill the total from drums × cutting when the total is still empty (the customer planned the drums first). */
export function autoFillTotal<T extends { totalM: string; drums: string; cutM: string }>(row: T, changed: 'totalM' | 'drums' | 'cutM'): T {
  if (changed === 'totalM') return row;
  const d = num(row.drums);
  const c = num(row.cutM);
  if (d != null && c != null && num(row.totalM) == null) return { ...row, totalM: String(Math.round(d * c)) };
  return row;
}

/**
 * The quantity an offer or order line states: its total length in km. An inquiry line's requestedQuantity is its
 * drum count, never a length, so it is not copied there.
 */
export function offerLineQuantity(totalMeters: unknown): { quantity: number; quantityUom: 'KM' } {
  return { quantity: Math.round(Number(totalMeters) * 1000) / 1_000_000, quantityUom: 'KM' };
}

/** The drum count an offer or order line carries: the line's requestedQuantity once drums are stated. */
export function offerLineDrumCount(line: { requestedQuantity: unknown; cuttingLengthMeters: unknown }): number | null {
  return line.cuttingLengthMeters == null || line.requestedQuantity == null ? null : Number(line.requestedQuantity);
}

/** Payload for an inquiry line: requestedQuantity = drums (1 until planned), length in metres. */
export function lengthPlanToLine(plan: LengthPlan): {
  requestedQuantity: number;
  requestedLengthMeters: number;
  cuttingLengthMeters?: number;
  quantityUom: 'M';
} {
  const planned = plan.status === 'PLANNED' && plan.drums != null && plan.cutM != null;
  return {
    requestedQuantity: planned ? (plan.drums as number) : 1,
    requestedLengthMeters: plan.totalM ?? plan.scheduledM ?? 1000,
    cuttingLengthMeters: planned ? (plan.cutM as number) : undefined,
    quantityUom: 'M',
  };
}
