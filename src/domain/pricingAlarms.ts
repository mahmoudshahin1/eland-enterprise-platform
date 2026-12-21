/**
 * The single list of pricing/costing alarm codes (D12). Every alarm is checked by this exact code, never by
 * matching on a human-readable message: a line's `alarmCodes` is the only source of truth for what blocks or
 * needs approval at Issue.
 */

export const ALARM_ZERO_MATERIAL_COST = 'ZERO_MATERIAL_COST';
export const ALARM_ZERO_SELLING_PRICE = 'ZERO_SELLING_PRICE';
export const ALARM_FALLBACK_0PCT_MARGIN = 'FALLBACK_0PCT_MARGIN';
export const ALARM_UNPRICED_RAW_MATERIAL = 'UNPRICED_RAW_MATERIAL';
export const ALARM_DRUM_PRICE_MISSING = 'DRUM_PRICE_MISSING';
export const ALARM_BOM_UNIT_NOT_KG = 'BOM_UNIT_NOT_KG';
export const ALARM_FX_NOT_CONFIGURED = 'FX_NOT_CONFIGURED';
export const ALARM_LME_NOT_PUBLISHED = 'LME_NOT_PUBLISHED';

/** Issue is refused for these, on every line, with no override by any role. */
export const PRICING_ALARM_HARD_BLOCK_CODES = [ALARM_ZERO_MATERIAL_COST, ALARM_ZERO_SELLING_PRICE] as const;

/** Issue is refused unless a Sales Manager (of the quotation's region) or an Admin approves these, with a reason. */
export const PRICING_ALARM_APPROVAL_REQUIRED_CODES = [
  ALARM_FALLBACK_0PCT_MARGIN,
  ALARM_UNPRICED_RAW_MATERIAL,
  ALARM_DRUM_PRICE_MISSING,
  ALARM_BOM_UNIT_NOT_KG,
  ALARM_FX_NOT_CONFIGURED,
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

/** Plain-language label for an alarm code (the approval screen, rule 6, and audit records). Unknown codes pass through. */
const ALARM_LABELS: Readonly<Record<string, string>> = {
  [ALARM_ZERO_MATERIAL_COST]: 'Material cost is zero.',
  [ALARM_ZERO_SELLING_PRICE]: 'Selling price is zero.',
  [ALARM_FALLBACK_0PCT_MARGIN]: 'No approved pricing rule matched; a 0% margin fallback was used.',
  [ALARM_UNPRICED_RAW_MATERIAL]: 'A raw material in the BOM has no price.',
  [ALARM_DRUM_PRICE_MISSING]: 'The chosen drum has no price.',
  [ALARM_BOM_UNIT_NOT_KG]: 'A BOM line is not in kilograms.',
  [ALARM_FX_NOT_CONFIGURED]: 'The exchange rate is not configured.',
  [ALARM_LME_NOT_PUBLISHED]: 'The LME metal price has not been published.',
};

export function pricingAlarmLabel(code: string): string {
  return ALARM_LABELS[code] || code;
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
  MISSING_LME: ALARM_LME_NOT_PUBLISHED,
  FX_NOT_CONFIGURED: ALARM_FX_NOT_CONFIGURED,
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

/** The Approve pricing screen's view (rule 6): each line's alarm codes, and whether a stored approval still covers them. */
export function buildPricingAlarmView(
  applies: boolean,
  lines: ReadonlyArray<{ id: string; lineNumber: number; alarmCodes?: unknown }>,
  stored: { lineIds: unknown; codes: unknown } | null | undefined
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

/**
 * Whether a stored D12 alarm approval (CommercialQuotation.pricingAlarmApprovedLineIds/Codes) still matches the
 * quotation's live set of approval-required alarms. A re-cost that adds, removes or changes any line's alarm set
 * makes this false: the approval is stale and Issue is refused again until a Sales manager/Admin approves anew.
 */
export function alarmApprovalMatches(
  stored: { lineIds: unknown; codes: unknown } | null | undefined,
  current: readonly AlarmApprovalLineCodes[]
): boolean {
  const currentLineIds = current.map((c) => c.lineId).sort();
  if (!stored) return currentLineIds.length === 0;
  const storedLineIds = asAlarmCodeArray(stored.lineIds).slice().sort();
  if (JSON.stringify(storedLineIds) !== JSON.stringify(currentLineIds)) return false;
  const storedCodes = asAlarmCodeArray(stored.codes).slice().sort();
  const currentCodes = mergeAlarmCodes(...current.map((c) => c.codes)).sort();
  return JSON.stringify(storedCodes) === JSON.stringify(currentCodes);
}
