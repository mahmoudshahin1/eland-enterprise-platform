import type { Prisma } from '@prisma/client';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { ALARM_LAGGING_NOT_PRICED, pricingAlarmLabel } from '../../domain/pricingAlarms';
import { drumRowKey, resolveLineLagging } from '../../domain/lagging/laggingChoice';
import { drumValuesWithLagging, laggingAlarmCodes, unknownDrumFacts } from '../../domain/lagging/laggedDrum';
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
    // A drum that is not in the Drum Master has no lagged values either: the page view raises both alarms for it, so does the saved plan.
    const values = drumValuesWithLagging(facts.get(l.drumCode) ?? unknownDrumFacts(l.drumCode), true);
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

/** The lagging of one cable line as it is now (its drum schedule, the Drum Master's lagged values and the choices); null when the line has no drums. */
async function laggingViewOfLine(db: Db, lineId: string) {
  const line = await db.commercialInquiryLine.findUnique({ where: { id: lineId }, select: { configurationPayload: true, drumSchedule: true, inquiry: { select: { commercialMetadata: true } } } });
  if (!line) return null;
  const rows = (parseInquiryDrumSchedule(line.drumSchedule)?.rows ?? []).map((r) => ({ drumCode: r.drumCode, noOfDrums: Number(r.noOfDrums), cuttingLengthM: Number(r.cuttingLengthM) }));
  if (!rows.length) return null;
  const facts = drumFactsFromMasterRows(await db.drumMaster.findMany({ where: { drumCode: { in: [...new Set(rows.map((r) => r.drumCode))] } }, select: DRUM_SELECT }));
  return buildLineLaggingView({ quotation: readQuotationLaggingMode(line.inquiry?.commercialMetadata), state: readLineLaggingState(line.configurationPayload), rows, drums: facts, cableWeightKgPerKm: null });
}

/** The lagging alarm codes of one cable line: the missing lagged weight or size of its lagged drums, and "Lagging not priced" when any is lagged. */
export async function laggingAlarmCodesOfLine(db: Db, lineId: string): Promise<string[]> {
  const view = await laggingViewOfLine(db, lineId);
  return view ? laggingAlarmCodes(view.issues, view.anyLagged) : [];
}

/**
 * The words Costing's cost preview shows for the lagging of each cable (the same alarms the saved cost record gets): the missing lagged
 * weight or size, each naming its drum, and "Lagging is not priced." They are warnings: they never stop Costing done.
 */
export async function laggingPreviewWarnings(db: Db, lineIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const id of lineIds) {
    const view = await laggingViewOfLine(db, id);
    if (!view) continue;
    const words = [...new Set(view.issues.map((i) => i.message)), ...(view.anyLagged ? [pricingAlarmLabel(ALARM_LAGGING_NOT_PRICED)] : [])];
    if (words.length) out.set(id, words);
  }
  return out;
}

export { drumRowKey };

/**
 * The lagging a drum schedule document shows to this reader. The Technical Office, Costing and Sales read the lagged rows (starred) and
 * the note about a missing lagged weight; a customer does not, until the owner says whether the customer's drum schedule shows lagging
 * (open question O29 and "the technical offer"): the customer's document is built with no lagging at all.
 */
export function laggingForScheduleDocument<T>(actor: { userType?: string | null }, lagging: T | null | undefined): T | null {
  return actor.userType === 'customer' ? null : (lagging ?? null);
}

