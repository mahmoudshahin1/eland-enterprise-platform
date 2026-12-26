/**
 * BOM lines of the CostSheet estimate: which unit can be costed, and the scrap choice per BOM line.
 *
 * OneFlow lets Costing pick, per BOM line of a cost sheet, the scrap rule and the "scrap from drums" tick, and keeps
 * both (by material code) when the cable's lines are loaded again. Here the choice is stored per quotation line in the
 * quotation's commercialMetadata under BOM_SCRAP_META_KEY: { [inquiryLineId]: { [rawMaterialCode]: choice } }.
 * A material without a stored choice takes the automatic rule (csAutoRule) and no drum scrap.
 * Pure domain: no Prisma / Express / React.
 */
import type { CostSheetGateError } from './costSheetTypes';
import { canonicalizePriceUom } from '../priceUom';
import { DRUM_SCRAP_NEEDS_STANDARD_LENGTH, readDrumStandardLengths } from './costSheetDrumStandardLength';

export const BOM_SCRAP_META_KEY = 'costSheetBomScrap';

export interface CostSheetBomScrapChoice {
  /** Scrap rule name; '' = no scrap rule; null = the automatic rule. */
  rule: string | null;
  /** True = scrap from the drum plan (standard production length minus the drum length) instead of the rule. */
  drum: boolean;
}

export type CostSheetBomScrapChoices = Record<string, CostSheetBomScrapChoice>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const codeKey = (code: string) => code.trim().toUpperCase();

/**
 * True when a BOM line's unit is kg (the consumption is kg per km of cable): "kg", and "kg/km" written in any case
 * or spacing ("KG/KM", "kg / km", "kg per km").
 */
export function isBomKgUnit(uom: string | null | undefined): boolean {
  const raw = String(uom ?? '').trim();
  if (/^kgs?\s*(\/|per)\s*km$/i.test(raw)) return true;
  // Any other unit with a slash ("EGP/kg", "kg/m") is a price or another quantity, not kg per km of cable.
  if (raw.includes('/')) return false;
  return canonicalizePriceUom(raw) === 'KG';
}

/** True when a BOM line's unit is square metres (per km of cable): "m2", "m²", "sqm", "m2/km". */
export function isBomSquareMetreUnit(uom: string | null | undefined): boolean {
  return /^(m2|m²|sqm)(\s*(\/|per)\s*km)?$/i.test(String(uom ?? '').trim());
}

/**
 * The kg per km of a BOM line: as it is for a kg line; for an m2 line, its m2 times the weight of one m2 of the material (owner decision,
 * 26 Dec 2026: tapes are priced by the kg). Null when it cannot be told: another unit, or no weight entered.
 */
export function bomLineKgPerKm(line: { uom: string | null | undefined; consumption: number }, kgPerM2: number | null | undefined): number | null {
  if (isBomKgUnit(line.uom)) return line.consumption;
  if (isBomSquareMetreUnit(line.uom) && kgPerM2 != null && kgPerM2 > 0) return Number((line.consumption * kgPerM2).toFixed(6));
  return null;
}

/** Error for a BOM line whose unit is not kg: the line is left out of the cost and Costing done is refused. */
export function bomUnitNotKgError(code: string, description: string | null | undefined, uom: string | null | undefined): CostSheetGateError {
  const name = description ? `${code} (${description})` : code;
  const unit = uom && String(uom).trim() ? String(uom).trim() : 'no unit';
  return {
    code: 'BOM_UNIT_NOT_KG',
    message: isBomSquareMetreUnit(uom)
      ? `BOM line ${name} is in m2 and the weight of one m2 is not entered: it is left out of the cost. An administrator enters it in Administration, Platform settings.`
      : `BOM line ${name} is in ${unit}, not kg: it is left out of the cost. Change it to kg per km in the BOM.`,
    materialCode: code,
  };
}

function readChoice(v: unknown): CostSheetBomScrapChoice | null {
  if (!isRecord(v)) return null;
  const rule = v.rule === null || v.rule === undefined ? null : typeof v.rule === 'string' ? v.rule : null;
  return { rule, drum: v.drum === true };
}

/** The stored choices of one quotation line (keys upper-cased material codes). */
export function readBomScrapChoices(metadata: unknown, inquiryLineId: string | null | undefined): CostSheetBomScrapChoices {
  if (!inquiryLineId || !isRecord(metadata)) return {};
  const all = metadata[BOM_SCRAP_META_KEY];
  if (!isRecord(all)) return {};
  const line = all[inquiryLineId];
  if (!isRecord(line)) return {};
  const out: CostSheetBomScrapChoices = {};
  for (const [code, raw] of Object.entries(line)) {
    const choice = readChoice(raw);
    if (choice) out[codeKey(code)] = choice;
  }
  return out;
}

/** The scrap rule and drum tick a BOM line is costed with: the stored choice, else the automatic rule. */
export function resolveBomLineScrap(
  code: string,
  autoRule: string,
  choices: CostSheetBomScrapChoices
): { rule: string; drum: boolean; chosen: boolean } {
  const c = choices[codeKey(code)];
  if (!c) return { rule: autoRule, drum: false, chosen: false };
  return { rule: c.rule === null ? autoRule : c.rule, drum: c.drum, chosen: true };
}

export type BomScrapInputCheck =
  | { ok: true; materialCode: string; choice: CostSheetBomScrapChoice | null }
  | { ok: false; error: string };

/**
 * Checks a change Costing asks for. `choice` null in the result means "back to automatic" (rule automatic, no drum
 * scrap), which removes the stored choice.
 */
export function checkBomScrapInput(
  body: unknown,
  context: {
    bomCodes: readonly string[];
    ruleNames: readonly string[];
    /**
     * False when no drum of the line has a standard production length: ticking "Scrap from drums" is then refused.
     * A line already ticked (storedChoices) may still change its rule, or keep the tick, after the lengths were cleared.
     */
    drumScrapAvailable?: boolean;
    /** The choices stored for this quotation line now (readBomScrapChoices), to tell a new tick from a kept one. */
    storedChoices?: CostSheetBomScrapChoices;
  }
): BomScrapInputCheck {
  if (!isRecord(body)) return { ok: false, error: 'Send the material code, the scrap rule and the drum tick.' };
  const code = typeof body.materialCode === 'string' ? body.materialCode.trim() : '';
  if (!code) return { ok: false, error: 'The material code is required.' };
  const bomCode = context.bomCodes.find((c) => codeKey(c) === codeKey(code));
  if (!bomCode) return { ok: false, error: `Material ${code} is not in the BOM of this cable.` };
  if (body.drum !== undefined && typeof body.drum !== 'boolean') return { ok: false, error: 'The drum tick must be true or false.' };
  const drum = body.drum === true;
  const tickedBefore = context.storedChoices?.[codeKey(bomCode)]?.drum === true;
  if (drum && !tickedBefore && context.drumScrapAvailable === false) return { ok: false, error: DRUM_SCRAP_NEEDS_STANDARD_LENGTH };
  let rule: string | null;
  if (body.rule === null || body.rule === undefined) rule = null;
  else if (typeof body.rule !== 'string') return { ok: false, error: 'The scrap rule must be a rule name.' };
  else {
    const name = body.rule.trim();
    if (name && !context.ruleNames.includes(name)) return { ok: false, error: `Scrap rule ${name} is not an active scrap rule.` };
    rule = name;
  }
  return { ok: true, materialCode: codeKey(bomCode), choice: rule === null && !drum ? null : { rule, drum } };
}

/** The metadata with one line's choice for one material set (or removed when `choice` is null). Never mutates. */
export function withBomScrapChoice(
  metadata: unknown,
  inquiryLineId: string,
  materialCode: string,
  choice: CostSheetBomScrapChoice | null
): Record<string, unknown> {
  const meta: Record<string, unknown> = isRecord(metadata) ? { ...metadata } : {};
  const all: Record<string, unknown> = isRecord(meta[BOM_SCRAP_META_KEY]) ? { ...(meta[BOM_SCRAP_META_KEY] as Record<string, unknown>) } : {};
  const line: Record<string, unknown> = isRecord(all[inquiryLineId]) ? { ...(all[inquiryLineId] as Record<string, unknown>) } : {};
  const key = codeKey(materialCode);
  for (const k of Object.keys(line)) if (codeKey(k) === key) delete line[k];
  if (choice) line[key] = { rule: choice.rule, drum: choice.drum };
  if (Object.keys(line).length > 0) all[inquiryLineId] = line;
  else delete all[inquiryLineId];
  if (Object.keys(all).length > 0) meta[BOM_SCRAP_META_KEY] = all;
  else delete meta[BOM_SCRAP_META_KEY];
  return meta;
}

const sortedEntries = <T>(r: Record<string, T>) => Object.keys(r).sort().map((k) => [k, r[k]] as const);

/**
 * What Costing entered for one quotation line that the costing reads from the quotation's metadata (the scrap choice
 * per BOM line and the standard production length per drum row), as one comparable text. Costing done compares it
 * between the costing and the save: a change in between is a conflict, not a cost on inputs that are no longer there.
 */
export function costSheetScrapInputsKey(metadata: unknown, inquiryLineId: string): string {
  const choices = readBomScrapChoices(metadata, inquiryLineId);
  const lengths = readDrumStandardLengths(metadata, inquiryLineId);
  return JSON.stringify({
    scrap: sortedEntries(choices).map(([k, c]) => [k, c.rule, c.drum]),
    lengths: sortedEntries(lengths),
  });
}
