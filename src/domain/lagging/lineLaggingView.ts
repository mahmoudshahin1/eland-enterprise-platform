/**
 * R13-7B: the lagging of one cable and of the whole quotation as the screens, the PDF, the container study and Costing read it,
 * worked out once here (pure). Every lagged drum row carries its effective weight and size; a missing lagged value is an issue
 * and an understated mark, never a silent old value.
 */
import { drumValuesWithLagging, laggingAlarmCodes, uniqueIssues, type DrumLaggingFacts, type LaggingIssue } from './laggedDrum';
import { resolveLineLagging, type LaggingChoice, type LaggingSource, type QuotationLagging } from './laggingChoice';
import type { LineLaggingState } from './laggingStorage';

export interface ScheduleRowFacts {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
}

export interface LaggingRowView {
  index: number;
  key: string;
  drumCode: string;
  choice: LaggingChoice;
  lagged: boolean;
  source: LaggingSource;
  changedHere: boolean;
  /** The empty weight and size this row uses now: the lagged ones when lagged and known, otherwise the plain ones. */
  emptyWeightKg: number | null;
  outerDiameterMm: number | null;
  outerWidthMm: number | null;
  issues: LaggingIssue[];
  understated: boolean;
}

export interface LineLaggingView {
  choice: LaggingChoice;
  lagged: boolean;
  source: LaggingSource;
  changedHere: boolean;
  rows: LaggingRowView[];
  issues: LaggingIssue[];
  understated: boolean;
  anyLagged: boolean;
  /** Cable and empty drums with the lagging used: null when the cable's weight is not known. */
  grossWeightKg: number | null;
}

export interface QuotationLaggingView {
  mode: QuotationLagging;
  /** True when the reader may change it (the server decides; the screen only shows). */
  canChange: boolean;
  anyLagged: boolean;
  issues: LaggingIssue[];
  understated: boolean;
  grossWeightKg: number | null;
  /** The codes Costing and the alarm strip use. */
  alarmCodes: string[];
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function buildLineLaggingView(input: {
  quotation: QuotationLagging;
  state: LineLaggingState;
  rows: ReadonlyArray<ScheduleRowFacts>;
  drums: ReadonlyMap<string, DrumLaggingFacts> | Record<string, DrumLaggingFacts>;
  cableWeightKgPerKm: number | null;
}): LineLaggingView {
  const facts = (code: string): DrumLaggingFacts | undefined => (input.drums instanceof Map ? input.drums.get(code) : (input.drums as Record<string, DrumLaggingFacts>)[code]);
  const resolved = resolveLineLagging({ quotation: input.quotation, lineChoice: input.state.choice, drumChoices: input.state.drumChoices, rows: input.rows });
  const issues: LaggingIssue[] = [];
  let understated = false;
  let anyLagged = false;
  let gross = 0;
  let grossKnown = input.cableWeightKgPerKm !== null && input.rows.length > 0;
  const rows = resolved.rows.map((r): LaggingRowView => {
    const row = input.rows[r.index];
    const drum = facts(row.drumCode);
    const known: DrumLaggingFacts =
      drum ?? { drumCode: row.drumCode, emptyWeightKg: null, outerDiameterMm: null, outerWidthMm: null, laggedEmptyWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null };
    const values = drumValuesWithLagging(known, r.lagged);
    if (r.lagged) anyLagged = true;
    if (values.understated) understated = true;
    issues.push(...values.issues);
    if (grossKnown) {
      const cableKg = ((input.cableWeightKgPerKm as number) * row.cuttingLengthM) / 1000;
      if (values.emptyWeightKg === null) grossKnown = false;
      else gross += row.noOfDrums * (cableKg + values.emptyWeightKg);
    }
    return {
      index: r.index,
      key: r.key,
      drumCode: row.drumCode,
      choice: r.choice,
      lagged: r.lagged,
      source: r.source,
      changedHere: r.changedHere,
      emptyWeightKg: values.emptyWeightKg,
      outerDiameterMm: values.outerDiameterMm,
      outerWidthMm: values.outerWidthMm,
      issues: values.issues,
      understated: values.understated,
    };
  });
  return {
    choice: resolved.choice,
    lagged: resolved.lagged,
    source: resolved.source,
    changedHere: resolved.changedHere,
    rows,
    issues: uniqueIssues(issues),
    understated,
    anyLagged,
    grossWeightKg: grossKnown ? Math.round(gross * 10) / 10 : null,
  };
}

export function buildQuotationLaggingView(mode: QuotationLagging, canChange: boolean, lines: ReadonlyArray<LineLaggingView>): QuotationLaggingView {
  const issues = uniqueIssues(lines.flatMap((l) => l.issues));
  const anyLagged = lines.some((l) => l.anyLagged);
  const withDrums = lines.filter((l) => l.rows.length > 0);
  const grossKnown = withDrums.length > 0 && withDrums.every((l) => l.grossWeightKg !== null);
  return {
    mode,
    canChange,
    anyLagged,
    issues,
    understated: lines.some((l) => l.understated),
    grossWeightKg: grossKnown ? Math.round(withDrums.reduce((n, l) => n + (l.grossWeightKg as number), 0) * 10) / 10 : null,
    alarmCodes: laggingAlarmCodes(issues, anyLagged),
  };
}

export { num as laggingNum };
