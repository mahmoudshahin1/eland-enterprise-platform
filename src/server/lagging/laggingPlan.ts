import type { Prisma } from '@prisma/client';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { laggingAlarmCodes } from '../../domain/lagging/laggedDrum';
import { resolveLineLagging } from '../../domain/lagging/laggingChoice';
import { drumValuesWithLagging } from '../../domain/lagging/laggedDrum';
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import { readLineLaggingState, readQuotationLaggingMode } from '../../domain/lagging/laggingStorage';
import { buildLineLaggingView } from '../../domain/lagging/lineLaggingView';
import { drumFactsFromMasterRows } from '../../domain/lagging/quotationLagging';

/**
 * R13-7B at Costing: the saved drum plan keeps the lagging with each drum row, and the line's cost record gets the lagging
 * alarms. Costing always computes: a missing lagged value or the missing lagging price is an alarm, never a refusal.
 */

type Db = Prisma.TransactionClient | import('@prisma/client').PrismaClient;

const DRUM_SELECT = {
  drumCode: true,
  emptyDrumNetWeightKg: true,
  flange: true,
  outerWidth: true,
  laggedEmptyDrumNetWeightKg: true,
  laggedOuterDiameterMm: true,
  laggedOuterWidthMm: true,
} as const;

export interface PlanLineLike {
  drumCode: string;
  cuttingLengthM: number;
  cableWeightKg: number | null;
  emptyDrumNetWeightKg: number | null;
  grossLoadedDrumWeightKg: number | null;
  lagged?: boolean;
  laggingIssues?: Array<{ code: string; drumCode: string; message: string }> | null;
}

/** The plan's lines with the lagging applied: a lagged row carries its lagged empty weight (and the gross weight on it); the issue is kept with the row. */
export async function applyLaggingToPlanLines<T extends PlanLineLike>(
  db: Db,
  line: { configurationPayload: unknown; inquiry?: { commercialMetadata: unknown } | null },
  planLines: readonly T[]
): Promise<T[]> {
  const state = readLineLaggingState(line.configurationPayload);
  const quotation = readQuotationLaggingMode(line.inquiry?.commercialMetadata);
  const rows = planLines.map((l) => ({ drumCode: l.drumCode, cuttingLengthM: Number(l.cuttingLengthM) }));
  const resolved = resolveLineLagging({ quotation, lineChoice: state.choice, drumChoices: state.drumChoices, rows });
  if (!resolved.rows.some((r) => r.lagged)) return [...planLines];
  const codes = [...new Set(planLines.map((l) => l.drumCode))];
  const facts = drumFactsFromMasterRows(await db.drumMaster.findMany({ where: { drumCode: { in: codes } }, select: DRUM_SELECT }));
  return planLines.map((l, i) => {
    if (!resolved.rows[i].lagged) return l;
    const drum = facts.get(l.drumCode);
    if (!drum) return { ...l, lagged: true };
    const values = drumValuesWithLagging(drum, true);
    const empty = values.emptyWeightKg ?? l.emptyDrumNetWeightKg;
    return {
      ...l,
      emptyDrumNetWeightKg: empty,
      grossLoadedDrumWeightKg: l.cableWeightKg !== null && empty !== null ? l.cableWeightKg + empty : l.grossLoadedDrumWeightKg,
      lagged: true,
      laggingIssues: values.issues.length ? values.issues : null,
    };
  });
}

/** The lagging alarm codes of one cable line: the missing lagged weight or size of its lagged drums, and "Lagging not priced" when any is lagged. */
export async function laggingAlarmCodesOfLine(db: Db, lineId: string): Promise<string[]> {
  const line = await db.commercialInquiryLine.findUnique({ where: { id: lineId }, select: { configurationPayload: true, drumSchedule: true, inquiry: { select: { commercialMetadata: true } } } });
  if (!line) return [];
  const rows = (parseInquiryDrumSchedule(line.drumSchedule)?.rows ?? []).map((r) => ({ drumCode: r.drumCode, noOfDrums: Number(r.noOfDrums), cuttingLengthM: Number(r.cuttingLengthM) }));
  if (!rows.length) return [];
  const facts = drumFactsFromMasterRows(await db.drumMaster.findMany({ where: { drumCode: { in: [...new Set(rows.map((r) => r.drumCode))] } }, select: DRUM_SELECT }));
  const view = buildLineLaggingView({ quotation: readQuotationLaggingMode(line.inquiry?.commercialMetadata), state: readLineLaggingState(line.configurationPayload), rows, drums: facts, cableWeightKgPerKm: null });
  return laggingAlarmCodes(view.issues, view.anyLagged);
}

export { drumRowKey };
