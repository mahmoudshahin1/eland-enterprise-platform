/**
 * R13-7B (L1): drum lagging (the timber or board cover fixed round a drum over the wound cable) has three levels: the
 * quotation, a cable line and a drum row of that cable. Each level below the quotation is "inherit", "on" or "off"; the
 * nearest explicit choice wins. New lines and drums inherit. Pure: the server enforces who may change it, the screens only
 * show what is resolved here.
 */

export const LAGGING_CHOICES = ['INHERIT', 'ON', 'OFF'] as const;
export type LaggingChoice = (typeof LAGGING_CHOICES)[number];

/** The quotation's own choice: on or off (a new quotation is off). */
export type QuotationLagging = 'ON' | 'OFF';

export type LaggingSource = 'DRUM' | 'LINE' | 'QUOTATION' | 'DEFAULT';

export function isLaggingChoice(value: unknown): value is LaggingChoice {
  return typeof value === 'string' && (LAGGING_CHOICES as readonly string[]).includes(value);
}

/** A stored choice: ON or OFF, anything else (null, a typo) reads as inherit. */
export function readStoredChoice(value: unknown): LaggingChoice {
  return value === 'ON' || value === 'OFF' ? value : 'INHERIT';
}

export function readQuotationLagging(value: unknown): QuotationLagging {
  return value === 'ON' ? 'ON' : 'OFF';
}

export interface ResolvedLagging {
  lagged: boolean;
  /** Which level decided it. */
  source: LaggingSource;
}

export function resolveLagging(levels: { quotation: QuotationLagging | null | undefined; line: LaggingChoice | null | undefined; drum: LaggingChoice | null | undefined }): ResolvedLagging {
  if (levels.drum === 'ON' || levels.drum === 'OFF') return { lagged: levels.drum === 'ON', source: 'DRUM' };
  if (levels.line === 'ON' || levels.line === 'OFF') return { lagged: levels.line === 'ON', source: 'LINE' };
  if (levels.quotation === 'ON' || levels.quotation === 'OFF') return { lagged: levels.quotation === 'ON', source: 'QUOTATION' };
  return { lagged: false, source: 'DEFAULT' };
}

/** The key of a drum row inside a cable line: a row is told apart by its drum code and its cutting length. */
export function drumRowKey(drumCode: string, cuttingLengthM: number): string {
  return `${String(drumCode).trim()}@${Number(cuttingLengthM)}`;
}

/** The drum choices stored on a line (key to ON or OFF); anything unreadable is dropped. */
export function readDrumChoices(value: unknown): Record<string, 'ON' | 'OFF'> {
  const out: Record<string, 'ON' | 'OFF'> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) if (v === 'ON' || v === 'OFF') out[key] = v;
  return out;
}

export interface LineLaggingInput {
  quotation: QuotationLagging;
  lineChoice: LaggingChoice;
  drumChoices: Record<string, 'ON' | 'OFF'>;
  rows: ReadonlyArray<{ drumCode: string; cuttingLengthM: number }>;
}

/**
 * The choice to store after a toggle is pressed: when the new value is what the level inherits anyway, nothing is pinned
 * (INHERIT), so turning the quotation off later still turns this cable and drum off (L1: no hidden choices).
 */
export function choiceAfterToggle(currentlyLagged: boolean, inheritedLagged: boolean): LaggingChoice {
  const next = !currentlyLagged;
  return next === inheritedLagged ? 'INHERIT' : next ? 'ON' : 'OFF';
}

/** The same rule for a choice that arrives from outside (the server never stores a choice equal to what the level inherits). */
export function normalizedChoice(choice: LaggingChoice, inheritedLagged: boolean): LaggingChoice {
  if (choice === 'INHERIT') return 'INHERIT';
  return (choice === 'ON') === inheritedLagged ? 'INHERIT' : choice;
}

export interface RowLagging {
  index: number;
  key: string;
  drumCode: string;
  choice: LaggingChoice;
  lagged: boolean;
  source: LaggingSource;
  /** An explicit choice that differs from what the row would inherit: shown with a "changed here" mark and a reset. */
  changedHere: boolean;
}

export interface LineLagging {
  choice: LaggingChoice;
  lagged: boolean;
  source: LaggingSource;
  changedHere: boolean;
  rows: RowLagging[];
}

/** Every level of one cable resolved: the line, and each of its drum rows. */
export function resolveLineLagging(input: LineLaggingInput): LineLagging {
  const line = resolveLagging({ quotation: input.quotation, line: input.lineChoice, drum: null });
  const quotationLagged = input.quotation === 'ON';
  const rows = input.rows.map((row, index): RowLagging => {
    const key = drumRowKey(row.drumCode, row.cuttingLengthM);
    const choice: LaggingChoice = input.drumChoices[key] ?? 'INHERIT';
    const resolved = resolveLagging({ quotation: input.quotation, line: input.lineChoice, drum: choice });
    return { index, key, drumCode: row.drumCode, choice, lagged: resolved.lagged, source: resolved.source, changedHere: choice !== 'INHERIT' && resolved.lagged !== line.lagged };
  });
  return {
    choice: input.lineChoice,
    lagged: line.lagged,
    source: line.source,
    changedHere: input.lineChoice !== 'INHERIT' && line.lagged !== quotationLagged,
    rows,
  };
}
