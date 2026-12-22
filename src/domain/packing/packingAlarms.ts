/**
 * R13-7A: the packing alarms. An alarm names what is missing or what does not fit; none of them stops the engineer
 * (a missing weight, price or rule is recorded, never a refusal). "Notice" is information, "alarm" needs a look.
 */

export const PACKING_ALARM = {
  NO_RULE: 'PACKING_NO_RULE',
  CONSTRUCTION_UNKNOWN: 'PACKING_CONSTRUCTION_UNKNOWN',
  NO_CUTTING_LENGTH: 'PACKING_NO_CUTTING_LENGTH',
  NO_PIECE_LENGTH: 'PACKING_NO_PIECE_LENGTH',
  LAST_PIECE_SHORT: 'PACKING_LAST_PIECE_SHORT',
  LENGTH_DIFFERS: 'PACKING_LENGTH_DIFFERS',
  FOOTPRINT_MISSING: 'PACKING_FOOTPRINT_MISSING',
  FOOTPRINT_PENDING: 'PACKING_FOOTPRINT_PENDING',
  PALLET_HEIGHT_MISSING: 'PACKING_PALLET_HEIGHT_MISSING',
  PALLET_WEIGHT_MISSING: 'PACKING_PALLET_WEIGHT_MISSING',
  PALLET_OVER_HEIGHT: 'PACKING_PALLET_OVER_HEIGHT',
  ITEM_WEIGHT_MISSING: 'PACKING_ITEM_WEIGHT_MISSING',
  CABLE_WEIGHT_MISSING: 'PACKING_CABLE_WEIGHT_MISSING',
  PIECES_PER_PALLET_MISSING: 'PACKING_PIECES_PER_PALLET_MISSING',
  NOT_PRICED: 'PACKING_NOT_PRICED',
} as const;

export type PackingAlarmCode = (typeof PACKING_ALARM)[keyof typeof PACKING_ALARM];

export type PackingAlarmLevel = 'ALARM' | 'NOTICE';

export interface PackingAlarm {
  code: PackingAlarmCode;
  level: PackingAlarmLevel;
  message: string;
}

const LABELS: Readonly<Record<PackingAlarmCode, { level: PackingAlarmLevel; message: string }>> = {
  PACKING_NO_RULE: { level: 'ALARM', message: 'No packing rule for this cable size' },
  PACKING_CONSTRUCTION_UNKNOWN: { level: 'ALARM', message: 'The cable construction is not known, so no packing rule can be chosen. Choose the packing by hand.' },
  PACKING_NO_CUTTING_LENGTH: { level: 'ALARM', message: 'The cable has no cutting length, so no packing can be distributed. Enter the cutting length or choose the packing by hand.' },
  PACKING_NO_PIECE_LENGTH: { level: 'ALARM', message: 'No listed piece length fits the cutting length. Choose the packing by hand.' },
  PACKING_LAST_PIECE_SHORT: { level: 'NOTICE', message: 'The last piece is shorter than the listed piece length.' },
  PACKING_LENGTH_DIFFERS: { level: 'NOTICE', message: 'The packed length differs from the ordered length. The ordered quantity is not changed.' },
  PACKING_FOOTPRINT_MISSING: { level: 'ALARM', message: 'The pallet footprint is not set, so layers and height cannot be worked out.' },
  PACKING_FOOTPRINT_PENDING: { level: 'NOTICE', message: 'The pallet footprint is waiting for approval: this packing is provisional.' },
  PACKING_PALLET_HEIGHT_MISSING: { level: 'ALARM', message: "The pallet's own height is not set: the loaded height does not include the pallet." },
  PACKING_PALLET_WEIGHT_MISSING: { level: 'ALARM', message: "The pallet's empty weight is not set: the total weight is incomplete." },
  PACKING_PALLET_OVER_HEIGHT: { level: 'NOTICE', message: 'A loaded pallet is over the 1 m pallet limit.' },
  PACKING_ITEM_WEIGHT_MISSING: { level: 'ALARM', message: "The spool or coil's empty weight is not set: the total weight is incomplete." },
  PACKING_CABLE_WEIGHT_MISSING: { level: 'ALARM', message: "The cable's weight is not known: the total weight is incomplete." },
  PACKING_PIECES_PER_PALLET_MISSING: { level: 'ALARM', message: 'The packing rule has no pieces per pallet, so pallets cannot be counted.' },
  PACKING_NOT_PRICED: { level: 'ALARM', message: 'The chosen packing has no price.' },
};

export function packingAlarm(code: PackingAlarmCode, message?: string): PackingAlarm {
  const base = LABELS[code];
  return { code, level: base.level, message: message ?? base.message };
}

export function packingAlarmLabel(code: string): string {
  return (LABELS as Record<string, { message: string } | undefined>)[code]?.message ?? code;
}

/** Adds an alarm once per code (the first message stays). */
export function pushUnique(list: PackingAlarm[], alarm: PackingAlarm): void {
  if (!list.some((a) => a.code === alarm.code)) list.push(alarm);
}

/**
 * Costing: the alarm codes the packing of a line adds to its cost record, decided from the RESOLVED plan (the one the Technical
 * Office page shows), never from the columns stored on the line. A line packed in spools or coils (any coil row, by rule or by
 * hand) has no packing price yet, so Costing computes the line without it and records "the chosen packing has no price". It is
 * only a record: it never refuses Costing and needs no approval. A drum is priced as before (the drum price alarm).
 */
export function costingPackingAlarmCodes(plan: { rows: ReadonlyArray<{ packingKind: string }> } | null | undefined): string[] {
  return plan?.rows.some((r) => r.packingKind === 'COIL') ? [PACKING_ALARM.NOT_PRICED] : [];
}
