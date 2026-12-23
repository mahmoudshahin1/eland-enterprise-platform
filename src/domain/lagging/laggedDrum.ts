/**
 * R13-7B (L4, L5): a lagged drum uses its lagged values everywhere. Where a lagged value is missing the plain value is used, the
 * issue is named ("Lagging weight missing for drum X", "Lagging size missing for drum X") and the total is marked understated. The plain
 * value is never used silently, and no lagged value is ever estimated.
 */

export const LAGGING_ALARM = {
  WEIGHT_MISSING: 'LAGGING_WEIGHT_MISSING',
  SIZE_MISSING: 'LAGGING_SIZE_MISSING',
  NOT_PRICED: 'LAGGING_NOT_PRICED',
} as const;

export type LaggingAlarmCode = (typeof LAGGING_ALARM)[keyof typeof LAGGING_ALARM];

export interface LaggingIssue {
  code: LaggingAlarmCode;
  drumCode: string;
  message: string;
}

export interface DrumLaggingFacts {
  drumCode: string;
  emptyWeightKg: number | null;
  /** The drum's outer diameter (the flange). */
  outerDiameterMm: number | null;
  outerWidthMm: number | null;
  laggedEmptyWeightKg: number | null;
  laggedOuterDiameterMm: number | null;
  laggedOuterWidthMm: number | null;
}

export interface DrumValues {
  emptyWeightKg: number | null;
  outerDiameterMm: number | null;
  outerWidthMm: number | null;
  lagged: boolean;
  issues: LaggingIssue[];
  /** A lagged value was missing, so a weight or a size is smaller than the lagged drum really is. */
  understated: boolean;
}

const positive = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function laggingIssueMessage(code: LaggingAlarmCode, drumCode: string): string {
  if (code === LAGGING_ALARM.WEIGHT_MISSING) return `Lagging weight missing for drum ${drumCode}`;
  if (code === LAGGING_ALARM.SIZE_MISSING) return `Lagging size missing for drum ${drumCode}`;
  return 'Lagging not priced';
}

/** A drum that is not in the Drum Master: nothing is known about it, so a lagged row of it raises both alarms (nothing is estimated). */
export function unknownDrumFacts(drumCode: string): DrumLaggingFacts {
  return { drumCode, emptyWeightKg: null, outerDiameterMm: null, outerWidthMm: null, laggedEmptyWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null };
}

export function drumValuesWithLagging(drum: DrumLaggingFacts, lagged: boolean): DrumValues {
  if (!lagged) {
    return { emptyWeightKg: drum.emptyWeightKg, outerDiameterMm: drum.outerDiameterMm, outerWidthMm: drum.outerWidthMm, lagged: false, issues: [], understated: false };
  }
  const issues: LaggingIssue[] = [];
  const weightKnown = positive(drum.laggedEmptyWeightKg);
  const diameterKnown = positive(drum.laggedOuterDiameterMm);
  const widthKnown = positive(drum.laggedOuterWidthMm);
  if (!weightKnown) issues.push({ code: LAGGING_ALARM.WEIGHT_MISSING, drumCode: drum.drumCode, message: laggingIssueMessage(LAGGING_ALARM.WEIGHT_MISSING, drum.drumCode) });
  if (!diameterKnown || !widthKnown) issues.push({ code: LAGGING_ALARM.SIZE_MISSING, drumCode: drum.drumCode, message: laggingIssueMessage(LAGGING_ALARM.SIZE_MISSING, drum.drumCode) });
  return {
    emptyWeightKg: weightKnown ? (drum.laggedEmptyWeightKg as number) : drum.emptyWeightKg,
    outerDiameterMm: diameterKnown ? (drum.laggedOuterDiameterMm as number) : drum.outerDiameterMm,
    outerWidthMm: widthKnown ? (drum.laggedOuterWidthMm as number) : drum.outerWidthMm,
    lagged: true,
    issues,
    understated: issues.length > 0,
  };
}

/** The alarm codes of a set of issues, plus "not priced" when any drum is lagged (L7: the price is not given; Costing computes without it). */
export function laggingAlarmCodes(issues: readonly LaggingIssue[], anyLagged: boolean): string[] {
  const codes = new Set<string>(issues.map((i) => i.code));
  if (anyLagged) codes.add(LAGGING_ALARM.NOT_PRICED);
  return [...codes];
}

/** One alarm per code and drum, in the order met. */
export function uniqueIssues(issues: readonly LaggingIssue[]): LaggingIssue[] {
  const seen = new Set<string>();
  const out: LaggingIssue[] = [];
  for (const i of issues) {
    const key = `${i.code}|${i.drumCode}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(i);
    }
  }
  return out;
}
