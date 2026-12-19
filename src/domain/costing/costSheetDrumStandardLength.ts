/**
 * The standard production length of a drum row (OneFlow CostSheet drum schedule column `cut`, Master Prompt §5.2):
 * the length production makes for one drum, at least the length wound on it. "Scrap from drums" on a BOM line is
 * Σ kg/1000 × (standard length − drum length) × drums, so a drum row without a standard length gives no scrap.
 *
 * Costing enters it per drum row before Costing done. Until then the drum rows are the Technical Office's
 * Cutting & Drums, so the value is kept in the quotation's commercialMetadata under DRUM_STANDARD_LENGTH_META_KEY:
 * { [inquiryLineId]: { ["DRUMCODE|length"]: standardLengthM } }, keyed by drum code and drum length so a drum row the
 * Technical Office changes no longer carries it. Costing done copies it onto the drum plan lines it writes
 * (V2DrumPlanLine.standardProductionLengthM). Pure domain: no Prisma / Express / React.
 */
import type { CostSheetBomLine, CostSheetDrumRow } from './costSheetTypes';

export const DRUM_STANDARD_LENGTH_META_KEY = 'costSheetDrumStandardLength';

/** A drum row of the plan the costing reads, with Costing's standard production length when one is set. */
export interface CostSheetPlanDrumRow {
  drumCode: string;
  numberOfDrums: number;
  cuttingLengthM: number;
  /** Standard production length per drum, metres (>= cuttingLengthM); null / absent = none entered. */
  standardProductionLengthM?: number | null;
}

/** The longest standard production length per drum, metres (OneFlow's limit for a length per drum). */
export const DRUM_STANDARD_LENGTH_MAX_M = 50_000;

export const DRUM_SCRAP_NEEDS_STANDARD_LENGTH =
  'Scrap from drums needs a standard production length on at least one drum of this cable. Enter it in the drum rows first.';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The key of one drum row: drum code (upper case) and drum length rounded to the millimetre. */
export function drumRowKey(drumCode: string, cuttingLengthM: number): string {
  return `${String(drumCode).trim().toUpperCase()}|${round3(Number(cuttingLengthM))}`;
}

/** The standard lengths Costing entered for one quotation line, by drum row key. */
export function readDrumStandardLengths(metadata: unknown, inquiryLineId: string | null | undefined): Record<string, number> {
  if (!inquiryLineId || !isRecord(metadata)) return {};
  const all = metadata[DRUM_STANDARD_LENGTH_META_KEY];
  if (!isRecord(all) || !isRecord(all[inquiryLineId])) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(all[inquiryLineId] as Record<string, unknown>)) {
    const n = Number(raw);
    if (raw !== null && raw !== '' && Number.isFinite(n) && n > 0) out[key] = n;
  }
  return out;
}

/** The standard length of one drum row, when one was entered and still fits the row (>= its length). */
export function standardLengthOf(lengths: Readonly<Record<string, number>>, drumCode: string, cuttingLengthM: number): number | null {
  const v = lengths[drumRowKey(drumCode, cuttingLengthM)];
  return v != null && v >= round3(Number(cuttingLengthM)) ? v : null;
}

/** Each drum row with its standard length (null when none). */
export function withStandardLengths<T extends { drumCode: string; cuttingLengthM: number }>(
  rows: readonly T[],
  lengths: Readonly<Record<string, number>>
): Array<T & { standardProductionLengthM: number | null }> {
  return rows.map((r) => ({ ...r, standardProductionLengthM: standardLengthOf(lengths, r.drumCode, r.cuttingLengthM) }));
}

/** True when at least one drum row has a standard length: only then can a BOM line take scrap from drums. */
export function hasDrumStandardLength(rows: ReadonlyArray<{ standardProductionLengthM?: number | null }>): boolean {
  return rows.some((r) => r.standardProductionLengthM != null && r.standardProductionLengthM > 0);
}

/** The engine's `cut` of a drum row: the standard length when it is set and not below the drum length, else the length. */
export function drumCutLength(lengthM: number, standardLengthM: number | null | undefined): number {
  const s = standardLengthM == null ? Number.NaN : Number(standardLengthM);
  return Number.isFinite(s) && s >= lengthM ? s : lengthM;
}

export type DrumStandardLengthInputCheck =
  | { ok: true; key: string; drumCode: string; cuttingLengthM: number; standardLengthM: number | null }
  | { ok: false; error: string };

/**
 * Checks what Costing sends for one drum row: the drum code and drum length of a row of this line's drums, and a
 * standard length (metres, positive, not below the drum length, at most 50,000 m) or null to clear it.
 */
export function checkDrumStandardLengthInput(
  body: unknown,
  rows: ReadonlyArray<{ drumCode: string; cuttingLengthM: number }>
): DrumStandardLengthInputCheck {
  if (!isRecord(body)) return { ok: false, error: 'Send the drum code, the drum length and the standard production length.' };
  const drumCode = typeof body.drumCode === 'string' ? body.drumCode.trim() : '';
  if (!drumCode) return { ok: false, error: 'The drum code is required.' };
  const length = Number(body.cuttingLengthM);
  if (body.cuttingLengthM === null || body.cuttingLengthM === '' || !Number.isFinite(length) || length <= 0) {
    return { ok: false, error: 'The drum length is required.' };
  }
  const key = drumRowKey(drumCode, length);
  const row = rows.find((r) => drumRowKey(r.drumCode, r.cuttingLengthM) === key);
  if (!row) return { ok: false, error: `Drum ${drumCode} with ${round3(length)} m is not in the drums of this cable.` };
  const raw = body.standardLengthM;
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, key, drumCode: row.drumCode, cuttingLengthM: round3(row.cuttingLengthM), standardLengthM: null };
  }
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: 'The standard production length must be a positive number of metres.' };
  if (round3(value) > DRUM_STANDARD_LENGTH_MAX_M) {
    return { ok: false, error: 'The standard production length can be at most 50,000 m per drum.' };
  }
  const drumLength = round3(row.cuttingLengthM);
  if (round3(value) < drumLength) {
    return { ok: false, error: `The standard production length must be at least the drum length (${drumLength} m).` };
  }
  return { ok: true, key, drumCode: row.drumCode, cuttingLengthM: drumLength, standardLengthM: round3(value) };
}

/** The metadata with one drum row's standard length set (or removed when null). Never mutates. */
export function withDrumStandardLength(
  metadata: unknown,
  inquiryLineId: string,
  key: string,
  standardLengthM: number | null
): Record<string, unknown> {
  const meta: Record<string, unknown> = isRecord(metadata) ? { ...metadata } : {};
  const all: Record<string, unknown> = isRecord(meta[DRUM_STANDARD_LENGTH_META_KEY]) ? { ...(meta[DRUM_STANDARD_LENGTH_META_KEY] as Record<string, unknown>) } : {};
  const line: Record<string, unknown> = isRecord(all[inquiryLineId]) ? { ...(all[inquiryLineId] as Record<string, unknown>) } : {};
  if (standardLengthM === null) delete line[key];
  else line[key] = standardLengthM;
  if (Object.keys(line).length > 0) all[inquiryLineId] = line;
  else delete all[inquiryLineId];
  if (Object.keys(all).length > 0) meta[DRUM_STANDARD_LENGTH_META_KEY] = all;
  else delete meta[DRUM_STANDARD_LENGTH_META_KEY];
  return meta;
}

/**
 * Warnings for BOM lines ticked "Scrap from drums" whose drums give no scrap (no drum has a standard length above its
 * length): such a line is costed with 0 % scrap instead of its scrap rule.
 */
export function drumScrapZeroWarnings(bom: readonly CostSheetBomLine[], drums: readonly CostSheetDrumRow[]): string[] {
  const lost = drums.reduce((a, d) => a + (d.cut - d.len) * d.count, 0);
  if (lost > 0) return [];
  return bom
    .filter((b) => b.drum)
    .map(
      (b) =>
        `Scrap from drums is ticked for ${b.materialCode}, but no drum has a standard production length above its length: ` +
        `${b.materialCode} is costed with 0 % scrap instead of its scrap rule.`
    );
}
