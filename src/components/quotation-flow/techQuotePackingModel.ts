import type { LinePacking, PackingAlarmView, PackingRowView } from '../../services/quotationFlowApiService';

/** R13-7A: the words and the small calculations the Packing panel of a cable shows. No prices anywhere. */

export const COIL_TYPE_WORD: Record<NonNullable<PackingRowView['coilType']>, string> = {
  AIR_COIL: 'Air coil',
  PLASTIC_SPOOL: 'Plastic spool',
  CARTON_SPOOL: 'Carton spool',
  PLYWOOD_SPOOL: 'Plywood spool',
};

export const PACKING_OFF_TEXT = 'Packing is off: this cable uses the drums below, as before.';

export function packingKindWord(row: Pick<PackingRowView, 'packingKind' | 'coilType'>): string {
  return row.packingKind === 'DRUM' ? 'Drum' : row.coilType ? COIL_TYPE_WORD[row.coilType] : 'Coil';
}

export function packingIsOn(packing: LinePacking | undefined): boolean {
  return Boolean(packing?.enabled);
}

/** The short line under the button: what the cable is packed in, or why nothing was worked out. */
export function packingSummary(packing: LinePacking | undefined): string {
  if (!packing?.enabled) return 'Off';
  const plan = packing.plan;
  if (!plan || plan.rows.length === 0) return 'On, no packing worked out';
  const first = plan.rows[0];
  const more = plan.rows.length > 1 ? ` + ${plan.rows.length - 1} more` : '';
  return `On: ${first.code}${more}`;
}

export function alarmsOf(packing: LinePacking | undefined): { alarms: PackingAlarmView[]; notices: PackingAlarmView[] } {
  const all = packing?.plan?.alarms ?? [];
  return { alarms: all.filter((a) => a.level === 'ALARM'), notices: all.filter((a) => a.level === 'NOTICE') };
}

export function weightText(value: number | null): string {
  return value === null ? 'not known' : `${value.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;
}

export function dash(value: number | null): string {
  return value === null ? '-' : String(value);
}

export function palletsText(row: PackingRowView): string {
  if (row.pallets === null) return '-';
  const partial = row.lastPalletPieces && row.lastPalletPieces > 0 ? ` (last pallet ${row.lastPalletPieces} pieces)` : '';
  return `${row.pallets}${partial}`;
}

/** The loaded height of the pallets of a row: the full pallet, and the last one when it is partly loaded. */
export function heightText(row: PackingRowView): string {
  if (row.loadedHeightFullMm === null && row.loadedHeightLastMm === null) return '-';
  if (row.loadedHeightFullMm === null) return `${row.loadedHeightLastMm} (last pallet)`;
  return row.loadedHeightLastMm === null ? String(row.loadedHeightFullMm) : `${row.loadedHeightFullMm} (last ${row.loadedHeightLastMm})`;
}
