import { parseInquiryDrumSchedule } from './inquiryDrumSchedule';
import { drumRowKey } from './lagging/laggingChoice';
import type { LineLaggingView } from './lagging/lineLaggingView';

/**
 * Drum schedule section of the customer commercial offer.
 *
 * Shape agreed in the quotation-flow workshop: one block per cable, each block lists its drum rows
 * (quantity x cutting length, drum type) and the cable total. A cable with no drum schedule yet is
 * listed with `hasSchedule: false` so the offer never silently drops it.
 */

export interface DrumScheduleLineInput {
  lineNumber: number;
  materialNumber?: string | null;
  cableDescription: string;
  /** Raw `CommercialInquiryLine.drumSchedule` JSON. */
  drumSchedule?: unknown;
  /** R13-7B: the lagging resolved for this cable; a lagged row carries its lagged empty weight. */
  lagging?: LineLaggingView | null;
}

export interface DrumScheduleSectionRow {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
  totalLengthM: number;
  toleranceLabel: string;
  /** R13-7B: the drum is lagged; `emptyWeightKg` is then the lagged empty weight (or the plain one when the lagged one is missing: `understated`). */
  lagged?: boolean;
  emptyWeightKg?: number | null;
  understated?: boolean;
}

export interface DrumScheduleSection {
  lineNumber: number;
  materialNumber: string | null;
  cableDescription: string;
  hasSchedule: boolean;
  rows: DrumScheduleSectionRow[];
  totalLengthM: number;
  totalDrums: number;
}

export interface DrumScheduleDocument {
  sections: DrumScheduleSection[];
  grandTotalLengthM: number;
  grandTotalDrums: number;
}

function toleranceLabel(positive?: number, negative?: number, symmetric?: number): string {
  const pos = positive ?? symmetric ?? 0;
  const neg = negative ?? symmetric ?? 0;
  if (pos === 0 && neg === 0) return '0%';
  if (pos === neg) return `+/- ${pos}%`;
  return `+${pos}% / -${neg}%`;
}

/**
 * Drum type shown on the schedule, derived from the drum code prefix (EWD-160 → Wooden).
 * Falls back to the drum master's own type text, or null when neither says anything.
 */
export function drumTypeLabelFromCode(drumCode: string, masterType?: string | null): string | null {
  const code = String(drumCode || '').trim().toUpperCase();
  if (/^(EWD|WD|WR|WOOD)/.test(code)) return 'Wooden';
  if (/^(ESD|SD|STD|ST|STL|STEEL)/.test(code)) return 'Steel';
  if (/^(EPD|PD|PL|PLY)/.test(code)) return 'Plywood';
  const fallback = String(masterType || '').trim();
  return fallback || null;
}

function laggingOfRow(lagging: LineLaggingView | null | undefined, drumCode: string, cuttingLengthM: number): Pick<DrumScheduleSectionRow, 'lagged' | 'emptyWeightKg' | 'understated'> {
  const found = lagging?.rows.find((r) => r.key === drumRowKey(drumCode, cuttingLengthM));
  return found?.lagged ? { lagged: true, emptyWeightKg: found.emptyWeightKg, understated: found.understated } : {};
}

export function buildDrumScheduleSection(line: DrumScheduleLineInput): DrumScheduleSection {
  const schedule = parseInquiryDrumSchedule(line.drumSchedule);
  const rows: DrumScheduleSectionRow[] = (schedule?.rows ?? []).map((row) => {
    const drums = Number(row.noOfDrums) || 0;
    const cutting = Number(row.cuttingLengthM) || 0;
    return {
      drumCode: row.drumCode,
      noOfDrums: drums,
      cuttingLengthM: cutting,
      totalLengthM: Math.round(drums * cutting * 100) / 100,
      toleranceLabel: toleranceLabel(row.drumTolerancePositivePercent, row.drumToleranceNegativePercent, row.drumTolerancePercent),
      ...laggingOfRow(line.lagging, row.drumCode, cutting),
    };
  });
  const totalLengthM = Math.round(rows.reduce((sum, r) => sum + r.totalLengthM, 0) * 100) / 100;
  const totalDrums = rows.reduce((sum, r) => sum + r.noOfDrums, 0);
  return {
    lineNumber: line.lineNumber,
    materialNumber: line.materialNumber ?? null,
    cableDescription: line.cableDescription,
    hasSchedule: rows.length > 0,
    rows,
    totalLengthM,
    totalDrums,
  };
}

export function buildDrumScheduleDocument(lines: DrumScheduleLineInput[]): DrumScheduleDocument {
  const sections = [...lines].sort((a, b) => a.lineNumber - b.lineNumber).map(buildDrumScheduleSection);
  return {
    sections,
    grandTotalLengthM: Math.round(sections.reduce((sum, s) => sum + s.totalLengthM, 0) * 100) / 100,
    grandTotalDrums: sections.reduce((sum, s) => sum + s.totalDrums, 0),
  };
}
