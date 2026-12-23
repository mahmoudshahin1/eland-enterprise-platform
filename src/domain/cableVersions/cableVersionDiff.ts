/**
 * R13-10A: what a cable version keeps (its design and weight as they were) and the plain comparison of two versions.
 * Pure: the same lists are used by the server (what a screen is told) and by the tests. The database trigger
 * `r13_cable_snapshot` keeps exactly these keys; a test pins the two together.
 */

export type CableSnapshotValue = string | number | null;
export type CableSnapshot = Record<string, CableSnapshotValue>;

export const CABLE_VERSION_FIELDS: ReadonlyArray<{ key: string; label: string; numeric?: boolean }> = [
  { key: 'description', label: 'Description' },
  { key: 'family', label: 'Family' },
  { key: 'voltage', label: 'Voltage' },
  { key: 'conductor', label: 'Conductor' },
  { key: 'conductorSize', label: 'Conductor size' },
  { key: 'cores', label: 'Cores' },
  { key: 'insulation', label: 'Insulation' },
  { key: 'screen', label: 'Screen' },
  { key: 'armour', label: 'Armour' },
  { key: 'sheath', label: 'Sheath' },
  { key: 'sheathColour', label: 'Sheath colour' },
  { key: 'coreColour', label: 'Core colour' },
  { key: 'standard', label: 'Standard' },
  { key: 'specialAdditives', label: 'Special additives' },
  { key: 'diameter', label: 'Outer diameter (mm)', numeric: true },
  { key: 'weight', label: 'Weight (kg/km)', numeric: true },
  { key: 'uom', label: 'Unit' },
];

export interface CableVersionDifference {
  key: string;
  label: string;
  from: CableSnapshotValue;
  to: CableSnapshotValue;
}

/** A value as it is compared and shown: text trimmed, blank = none, numbers without the database's trailing zeros. */
export function normalisedSnapshotValue(value: unknown, numeric = false): CableSnapshotValue {
  if (value === null || value === undefined) return null;
  if (numeric || typeof value === 'number') {
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    if (Number.isFinite(n)) return Math.round(n * 1e6) / 1e6;
  }
  const text = String(value).trim();
  return text === '' ? null : text;
}

export function readCableSnapshot(raw: unknown): CableSnapshot {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: CableSnapshot = {};
  for (const f of CABLE_VERSION_FIELDS) out[f.key] = normalisedSnapshotValue(source[f.key], f.numeric);
  return out;
}

/** The fields that differ between two versions, in screen order (what the engineer sees before "Use latest"). */
export function diffCableSnapshots(fromRaw: unknown, toRaw: unknown): CableVersionDifference[] {
  const from = readCableSnapshot(fromRaw);
  const to = readCableSnapshot(toRaw);
  return CABLE_VERSION_FIELDS.filter((f) => from[f.key] !== to[f.key]).map((f) => ({ key: f.key, label: f.label, from: from[f.key], to: to[f.key] }));
}

export function cableVersionLabel(versionNo: number): string {
  return `Version ${versionNo}`;
}

export function describeDifference(d: CableVersionDifference): string {
  const show = (v: CableSnapshotValue) => (v === null ? 'none' : String(v));
  return `${d.label}: ${show(d.from)} to ${show(d.to)}`;
}
