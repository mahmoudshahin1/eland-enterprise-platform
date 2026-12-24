/**
 * The single list of pricing/costing alarm codes (D12). Every alarm is checked by this exact code, never by
 * matching on a human-readable message: a line's `alarmCodes` is the only source of truth for what blocks or
 * needs approval at Issue.
 */

export const ALARM_ZERO_MATERIAL_COST = 'ZERO_MATERIAL_COST';
export const ALARM_ZERO_SELLING_PRICE = 'ZERO_SELLING_PRICE';
/** Owner decision 24 Dec: a cable with no BOM does not stop Costing done; its cost is 0 and the offer cannot be issued with it. */
export const ALARM_BOM_MISSING = 'BOM_MISSING';
/** The BOM import found two weights for a material and nobody has chosen yet: the current BOM was costed. */
export const ALARM_BOM_CONFLICT = 'BOM_CONFLICT';
/** No active Costing Estimate Setting: the cost has no overheads, freight or drums. Raised by Costing done (Sales quotations). */
export const ALARM_ESTIMATE_SETTINGS_MISSING = 'ESTIMATE_SETTINGS_MISSING';
export const ALARM_FALLBACK_0PCT_MARGIN = 'FALLBACK_0PCT_MARGIN';
/** The discount Sales entered is above the limit (the pricing rule's, else 15%), or the price is below the cable's cost. */
export const ALARM_DISCOUNT_ABOVE_LIMIT = 'DISCOUNT_ABOVE_LIMIT';
export const ALARM_PRICE_BELOW_COST = 'PRICE_BELOW_COST';
/** The price leaves less than the pricing rule's own minimum margin. */
export const ALARM_MARGIN_BELOW_MINIMUM = 'MARGIN_BELOW_MINIMUM';
export const ALARM_UNPRICED_RAW_MATERIAL = 'UNPRICED_RAW_MATERIAL';
/** R13-14.5: a raw material price typed by Costing in the quotation counts there and a Costing manager has not approved it yet. */
export const ALARM_PRICE_NOT_APPROVED = 'PRICE_NOT_APPROVED';
export const ALARM_DRUM_PRICE_MISSING = 'DRUM_PRICE_MISSING';
export const ALARM_BOM_UNIT_NOT_KG = 'BOM_UNIT_NOT_KG';
export const ALARM_FX_NOT_CONFIGURED = 'FX_NOT_CONFIGURED';
/** Owner decision 24 Dec: the quotation currency has no exchange rate, so the estimate converted its amounts at 1. */
export const ALARM_QUOTE_FX_NOT_CONFIGURED = 'QUOTE_FX_NOT_CONFIGURED';
export const ALARM_LME_NOT_PUBLISHED = 'LME_NOT_PUBLISHED';
/** R13-7A: the line is packed in spools or coils, which have no price yet. Recorded for the line; it neither blocks nor needs approval. */
export const ALARM_PACKING_NOT_PRICED = 'PACKING_NOT_PRICED';
/** R13-7B: lagging (the cover round a drum) has no price yet, and a lagged weight or size may be missing. Records only; none blocks Costing or needs approval. */
export const ALARM_LAGGING_NOT_PRICED = 'LAGGING_NOT_PRICED';
export const ALARM_LAGGING_WEIGHT_MISSING = 'LAGGING_WEIGHT_MISSING';
export const ALARM_LAGGING_SIZE_MISSING = 'LAGGING_SIZE_MISSING';
/** R13-7A: a drum chosen in the packing could not be priced (its number or length is not given and the drum schedule has no row of that drum). Recorded; it neither blocks nor needs approval. */
export const ALARM_PACKING_DRUM_NOT_PRICED = 'PACKING_DRUM_NOT_PRICED';

/** Issue is refused for these, on every line, with no override by any role. */
export const PRICING_ALARM_HARD_BLOCK_CODES = [ALARM_BOM_MISSING, ALARM_ZERO_MATERIAL_COST, ALARM_ZERO_SELLING_PRICE] as const;

/** Issue is refused unless a Sales Manager (of the quotation's region) or an Admin approves these, with a reason. */
export const PRICING_ALARM_APPROVAL_REQUIRED_CODES = [
  ALARM_FALLBACK_0PCT_MARGIN,
  ALARM_DISCOUNT_ABOVE_LIMIT,
  ALARM_PRICE_BELOW_COST,
  ALARM_MARGIN_BELOW_MINIMUM,
  ALARM_BOM_CONFLICT,
  ALARM_ESTIMATE_SETTINGS_MISSING,
  ALARM_UNPRICED_RAW_MATERIAL,
  ALARM_PRICE_NOT_APPROVED,
  ALARM_DRUM_PRICE_MISSING,
  ALARM_BOM_UNIT_NOT_KG,
  ALARM_FX_NOT_CONFIGURED,
  ALARM_QUOTE_FX_NOT_CONFIGURED,
  ALARM_LME_NOT_PUBLISHED,
] as const;

export type PricingAlarmHardBlockCode = (typeof PRICING_ALARM_HARD_BLOCK_CODES)[number];
export type PricingAlarmApprovalRequiredCode = (typeof PRICING_ALARM_APPROVAL_REQUIRED_CODES)[number];
export type PricingAlarmCode = PricingAlarmHardBlockCode | PricingAlarmApprovalRequiredCode;

const HARD_BLOCK_SET: ReadonlySet<string> = new Set(PRICING_ALARM_HARD_BLOCK_CODES);
const APPROVAL_REQUIRED_SET: ReadonlySet<string> = new Set(PRICING_ALARM_APPROVAL_REQUIRED_CODES);

export function isPricingAlarmHardBlock(code: string): boolean {
  return HARD_BLOCK_SET.has(code);
}

export function isPricingAlarmApprovalRequired(code: string): boolean {
  return APPROVAL_REQUIRED_SET.has(code);
}

/** True when any code in the list is a hard block (Issue always refused, no override). */
export function hasHardBlockAlarm(codes: readonly string[] | null | undefined): boolean {
  return Boolean(codes?.some(isPricingAlarmHardBlock));
}

/** The approval-required codes present in `codes`, de-duplicated, in a stable order. */
export function approvalRequiredAlarms(codes: readonly string[] | null | undefined): PricingAlarmApprovalRequiredCode[] {
  const seen = new Set<string>();
  const result: PricingAlarmApprovalRequiredCode[] = [];
  for (const code of codes || []) {
    if (isPricingAlarmApprovalRequired(code) && !seen.has(code)) {
      seen.add(code);
      result.push(code as PricingAlarmApprovalRequiredCode);
    }
  }
  return result;
}

/** The one wording of a quotation currency without a rate, naming the currency where it is known. */
export function quoteRateMissingText(currency: string | null | undefined): string {
  const code = String(currency ?? '').trim().toUpperCase();
  return `No exchange rate for ${code || 'the quotation currency'}: amounts were converted at 1.`;
}

/** Plain-language label for an alarm code (the approval screen, rule 6, and audit records). Unknown codes pass through. */
const ALARM_LABELS: Readonly<Record<string, string>> = {
  [ALARM_BOM_MISSING]: 'The cable has no BOM.',
  [ALARM_BOM_CONFLICT]: 'The BOM of this cable has two weights for the same material; the current one was used.',
  [ALARM_ESTIMATE_SETTINGS_MISSING]: 'The costing estimate settings are missing: overheads, freight and drums are not in the cost.',
  [ALARM_ZERO_MATERIAL_COST]: 'Material cost is zero.',
  [ALARM_ZERO_SELLING_PRICE]: 'Selling price is zero.',
  [ALARM_FALLBACK_0PCT_MARGIN]: 'No approved pricing rule matched; a 0% margin fallback was used.',
  [ALARM_DISCOUNT_ABOVE_LIMIT]: 'The discount is above the allowed limit.',
  [ALARM_PRICE_BELOW_COST]: 'The price is below the cost.',
  [ALARM_MARGIN_BELOW_MINIMUM]: 'The margin is below the minimum of the pricing rule.',
  [ALARM_UNPRICED_RAW_MATERIAL]: 'A raw material in the BOM has no price.',
  [ALARM_PRICE_NOT_APPROVED]: 'A raw material price typed by Costing is not approved yet.',
  [ALARM_DRUM_PRICE_MISSING]: 'The chosen drum has no price.',
  [ALARM_BOM_UNIT_NOT_KG]: 'A BOM line is not in kilograms.',
  [ALARM_FX_NOT_CONFIGURED]: 'The exchange rate is not configured.',
  [ALARM_QUOTE_FX_NOT_CONFIGURED]: quoteRateMissingText(null),
  [ALARM_LME_NOT_PUBLISHED]: 'The LME metal price has not been published.',
  [ALARM_PACKING_NOT_PRICED]: 'The chosen packing (spool or coil) has no price.',
  [ALARM_LAGGING_NOT_PRICED]: 'Lagging is not priced.',
  [ALARM_LAGGING_WEIGHT_MISSING]: 'The lagged weight of a lagged drum is missing; its weight without lagging was used.',
  [ALARM_LAGGING_SIZE_MISSING]: 'The lagged size of a lagged drum is missing; its size without lagging was used.',
  [ALARM_PACKING_DRUM_NOT_PRICED]: 'A drum chosen in the packing could not be priced: its number or length is not given.',
};

export function pricingAlarmLabel(code: string): string {
  return ALARM_LABELS[code] || code;
}

/** An alarm in words on one quotation: an alarm about its currency names it. */
export function pricingAlarmText(code: string, currency: string | null | undefined): string {
  return code === ALARM_QUOTE_FX_NOT_CONFIGURED ? quoteRateMissingText(currency) : pricingAlarmLabel(code);
}

/** Merges alarm-code lists (e.g. cost-side gate codes with price-side engine codes), de-duplicated, stable order. */
export function mergeAlarmCodes(...lists: Array<readonly string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of lists) {
    for (const code of list || []) {
      if (!seen.has(code)) {
        seen.add(code);
        result.push(code);
      }
    }
  }
  return result;
}

/**
 * Cost-sheet gate codes (src/domain/costing/costSheetTypes.ts / costSheetGates.ts) that carry a pricing alarm.
 * Every other gate code (NO_DRUMS, MATERIAL_NOT_FOUND, INVALID_BOM_LINE, the legacy Gate 1/2/3 markers, ...)
 * is an existing `prepareLine` refusal condition, not an alarm: it blocks Costing done outright (rule 2),
 * it does not enter the alarm vocabulary.
 */
const COST_GATE_CODE_TO_ALARM: Readonly<Record<string, PricingAlarmApprovalRequiredCode>> = {
  MISSING_PRICE: ALARM_UNPRICED_RAW_MATERIAL,
  PRICE_NOT_APPROVED: ALARM_PRICE_NOT_APPROVED,
  MISSING_LME: ALARM_LME_NOT_PUBLISHED,
  FIXED_METAL_BASE_MISSING: ALARM_LME_NOT_PUBLISHED,
  FX_NOT_CONFIGURED: ALARM_FX_NOT_CONFIGURED,
  QUOTE_FX_NOT_CONFIGURED: ALARM_QUOTE_FX_NOT_CONFIGURED,
  DRUM_PRICE_MISSING: ALARM_DRUM_PRICE_MISSING,
  BOM_UNIT_NOT_KG: ALARM_BOM_UNIT_NOT_KG,
};

/** Maps a line's cost-sheet gate codes (`computed.preview.gates[].codes`) onto the pricing-alarm vocabulary. */
export function pricingAlarmsFromCostGates(
  gates: ReadonlyArray<{ codes?: readonly string[] | null }> | null | undefined
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const gate of gates || []) {
    for (const code of gate.codes || []) {
      const alarm = COST_GATE_CODE_TO_ALARM[code];
      if (alarm && !seen.has(alarm)) {
        seen.add(alarm);
        result.push(alarm);
      }
    }
  }
  return result;
}

/** A Json-typed field (CommercialQuotationLine.alarmCodes, ...) read back as a plain string array. */
export function asAlarmCodeArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export interface AlarmApprovalLineCodes {
  lineId: string;
  codes: string[];
}

/** The quotation's live lines that currently carry an approval-required alarm, with those codes, sorted. */
export function approvalRequiredLineSnapshot(
  lines: ReadonlyArray<{ id: string; alarmCodes?: unknown }>
): AlarmApprovalLineCodes[] {
  const result: AlarmApprovalLineCodes[] = [];
  for (const line of lines) {
    const codes = approvalRequiredAlarms(asAlarmCodeArray(line.alarmCodes));
    if (codes.length) result.push({ lineId: line.id, codes: [...codes].sort() });
  }
  return result.sort((a, b) => a.lineId.localeCompare(b.lineId));
}

export interface PricingAlarmLineView {
  lineNumber: number;
  codes: string[];
}

export interface PricingAlarmView {
  /** False for an Eland (VIP) inquiry: D12 does not apply, nothing blocks or needs approval. */
  applies: boolean;
  hardBlockedLines: PricingAlarmLineView[];
  approvalRequiredLines: PricingAlarmLineView[];
  /** Whether the quotation's current approval-required alarms (if any) are covered by a matching approval. */
  approved: boolean;
}

/** A Json-typed field (CommercialQuotation.pricingAlarmApprovedCodes) read back as { lineId, codes }[]. */
export function asAlarmApprovalLineCodes(value: unknown): AlarmApprovalLineCodes[] {
  if (!Array.isArray(value)) return [];
  const result: AlarmApprovalLineCodes[] = [];
  for (const entry of value) {
    if (entry && typeof entry === 'object' && typeof (entry as { lineId?: unknown }).lineId === 'string') {
      result.push({ lineId: (entry as { lineId: string }).lineId, codes: asAlarmCodeArray((entry as { codes?: unknown }).codes) });
    }
  }
  return result;
}

/** The Approve pricing screen's view (rule 6): each line's alarm codes, and whether a stored approval still covers them. */
export function buildPricingAlarmView(
  applies: boolean,
  lines: ReadonlyArray<{ id: string; lineNumber: number; alarmCodes?: unknown }>,
  stored: unknown
): PricingAlarmView {
  if (!applies) return { applies: false, hardBlockedLines: [], approvalRequiredLines: [], approved: true };
  const hardBlockedLines = lines
    .map((l) => ({ lineNumber: l.lineNumber, codes: asAlarmCodeArray(l.alarmCodes).filter(isPricingAlarmHardBlock) }))
    .filter((l) => l.codes.length > 0);
  const approvalRequiredLines = lines
    .map((l) => ({ lineNumber: l.lineNumber, codes: approvalRequiredAlarms(asAlarmCodeArray(l.alarmCodes)) }))
    .filter((l) => l.codes.length > 0);
  const snapshot = approvalRequiredLineSnapshot(lines.map((l) => ({ id: l.id, alarmCodes: l.alarmCodes })));
  return { applies, hardBlockedLines, approvalRequiredLines, approved: alarmApprovalMatches(stored, snapshot) };
}

/** Sorted by lineId, each line's own codes sorted — so two equal sets compare equal regardless of storage order. */
function normalizeAlarmApprovalLines(list: readonly AlarmApprovalLineCodes[]): AlarmApprovalLineCodes[] {
  return list
    .map((l) => ({ lineId: l.lineId, codes: [...l.codes].sort() }))
    .sort((a, b) => a.lineId.localeCompare(b.lineId));
}

/**
 * Whether a stored D12 alarm approval (CommercialQuotation.pricingAlarmApprovedCodes, a { lineId, codes }[]) still
 * matches the quotation's live, per-line set of approval-required alarms. Compared line by line, not as one merged
 * set of codes: a re-cost that moves a code from one line to another, or otherwise changes any line's own alarm set,
 * makes this false even when the aggregate set of codes across all lines looks unchanged — the approval is stale and
 * Issue is refused again until a Sales manager/Admin approves anew.
 */
export function alarmApprovalMatches(stored: unknown, current: readonly AlarmApprovalLineCodes[]): boolean {
  return JSON.stringify(normalizeAlarmApprovalLines(asAlarmApprovalLineCodes(stored))) === JSON.stringify(normalizeAlarmApprovalLines(current));
}
