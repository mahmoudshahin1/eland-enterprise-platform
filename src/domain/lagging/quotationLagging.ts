/**
 * R13-7B: the lagging of every cable of a quotation and of the quotation itself, from what is stored (pure). The Technical Office
 * page, the drum schedule PDF, Costing done and the container study all start from here, so they cannot disagree.
 */
import { parseInquiryDrumSchedule } from '../inquiryDrumSchedule';
import type { DrumLaggingFacts } from './laggedDrum';
import { readLineLaggingState, readQuotationLaggingMode } from './laggingStorage';
import { buildLineLaggingView, buildQuotationLaggingView, laggingNum, type LineLaggingView, type QuotationLaggingView } from './lineLaggingView';

export interface DrumMasterLaggingRow {
  drumCode: string;
  emptyDrumNetWeightKg?: unknown;
  /** The plain outer diameter (the flange) and overall width. */
  flange?: unknown;
  outerWidth?: unknown;
  laggedEmptyDrumNetWeightKg?: unknown;
  laggedOuterDiameterMm?: unknown;
  laggedOuterWidthMm?: unknown;
}

export function drumFactsFromMasterRows(rows: readonly DrumMasterLaggingRow[]): Map<string, DrumLaggingFacts> {
  const out = new Map<string, DrumLaggingFacts>();
  for (const r of rows) {
    out.set(r.drumCode, {
      drumCode: r.drumCode,
      emptyWeightKg: laggingNum(r.emptyDrumNetWeightKg),
      outerDiameterMm: laggingNum(r.flange),
      outerWidthMm: laggingNum(r.outerWidth),
      laggedEmptyWeightKg: laggingNum(r.laggedEmptyDrumNetWeightKg),
      laggedOuterDiameterMm: laggingNum(r.laggedOuterDiameterMm),
      laggedOuterWidthMm: laggingNum(r.laggedOuterWidthMm),
    });
  }
  return out;
}

export interface QuotationLaggingLine {
  id: string;
  configurationPayload: unknown;
  drumSchedule: unknown;
  cableWeightKgPerKm: number | null;
}

export function laggingForQuotation(input: {
  commercialMetadata: unknown;
  canChange: boolean;
  lines: readonly QuotationLaggingLine[];
  drums: ReadonlyMap<string, DrumLaggingFacts>;
}): { quotation: QuotationLaggingView; byLine: Map<string, LineLaggingView> } {
  const mode = readQuotationLaggingMode(input.commercialMetadata);
  const byLine = new Map<string, LineLaggingView>();
  for (const line of input.lines) {
    const rows = (parseInquiryDrumSchedule(line.drumSchedule)?.rows ?? []).map((r) => ({ drumCode: r.drumCode, noOfDrums: Number(r.noOfDrums), cuttingLengthM: Number(r.cuttingLengthM) }));
    byLine.set(
      line.id,
      buildLineLaggingView({ quotation: mode, state: readLineLaggingState(line.configurationPayload), rows, drums: input.drums, cableWeightKgPerKm: line.cableWeightKgPerKm })
    );
  }
  return { quotation: buildQuotationLaggingView(mode, input.canChange, [...byLine.values()]), byLine };
}
