/**
 * Fills blank Cable Master construction columns from what the cable's own description states.
 *
 * The official Energya cable list ("Energya Cable Master Data.xlsx") has no construction columns, so
 * conductor, size, cores, insulation, screen, armour, sheath, standard and voltage are read from the
 * description. A value already stored (from a sheet column or the Cables Parameters workbook) always wins.
 *
 * Colour coding is not part of any description. It is copied only from sibling cables of the same
 * construction (same conductor, insulation, screen, armour, sheath, standard, voltage class and number of
 * cores; size may differ) whose stored colours all agree, e.g. the Cables Parameters workbook rows.
 */
import { parseCableDescriptionConstruction, parseCableDescriptionVoltage } from './customerCableCatalog';
import { canonicalCatalogValue, canonicalVoltage, catalogVoltageClass, voltageFromDescription } from './customerCatalogFacetFilter';

export const CABLE_CONSTRUCTION_FILL_KEYS = [
  'voltage',
  'conductor',
  'conductorSize',
  'cores',
  'insulation',
  'screen',
  'armour',
  'sheath',
  'standard',
] as const;

export type CableConstructionFillKey = (typeof CABLE_CONSTRUCTION_FILL_KEYS)[number];
export type CableColourKey = 'coreColour' | 'sheathColour';
export type CableConstructionFill = Partial<Record<CableConstructionFillKey, string>>;

export type CableConstructionRow = {
  materialNumber?: string;
  description?: string | null;
  family?: string | null;
} & Partial<Record<CableConstructionFillKey | CableColourKey, string | null>>;

export function isBlankCableValue(value: unknown): boolean {
  return value == null || String(value).trim() === '';
}

/** Values the description states for the columns that are blank. Never returns a key that already has a value. */
export function cableConstructionFillFromDescription(row: CableConstructionRow): CableConstructionFill {
  const parsed = parseCableDescriptionConstruction(row.description);
  const fromDescription: Record<CableConstructionFillKey, string | null> = {
    voltage: parseCableDescriptionVoltage(row.description),
    conductor: parsed.conductor,
    conductorSize: parsed.conductorSize,
    cores: parsed.cores,
    insulation: parsed.insulation,
    screen: parsed.screen,
    armour: parsed.armour,
    sheath: parsed.sheath,
    standard: parsed.standard,
  };
  const fill: CableConstructionFill = {};
  for (const key of CABLE_CONSTRUCTION_FILL_KEYS) {
    const value = fromDescription[key];
    if (value && isBlankCableValue(row[key])) fill[key] = value;
  }
  return fill;
}

/** The row with its blank construction columns filled from the description (stored values untouched). */
export function withCableConstructionFill<T extends CableConstructionRow>(row: T): T & CableConstructionFill {
  return { ...row, ...cableConstructionFillFromDescription(row) };
}

/* ------------------------------------------------------------------ */
/* Which stored values were derived, so they can follow the description. */
/* ------------------------------------------------------------------ */

export type CableDerivedKey = CableConstructionFillKey | CableColourKey;

/**
 * The values the system filled itself (from the description, or colour coding from siblings), with the
 * description they were read from. Only these may be changed again; a value from a sheet or an edit never is.
 */
export interface CableDerivedRecord {
  description: string | null;
  fields: Partial<Record<CableDerivedKey, string>>;
}

const DERIVED_KEYS: readonly CableDerivedKey[] = [...CABLE_CONSTRUCTION_FILL_KEYS, 'coreColour', 'sheathColour'];

export function readCableDerivedRecord(json: unknown): CableDerivedRecord | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const raw = json as Record<string, unknown>;
  const fields: CableDerivedRecord['fields'] = {};
  const src = raw.fields && typeof raw.fields === 'object' ? (raw.fields as Record<string, unknown>) : {};
  for (const key of DERIVED_KEYS) if (typeof src[key] === 'string' && String(src[key]).trim()) fields[key] = String(src[key]);
  return { description: typeof raw.description === 'string' ? raw.description : null, fields };
}

const sameText = (a: unknown, b: unknown) => !isBlankCableValue(a) && !isBlankCableValue(b) && String(a).trim() === String(b).trim();
const sameDescription = (a: unknown, b: unknown) => String(a ?? '').replace(/\s+/g, ' ').trim() === String(b ?? '').replace(/\s+/g, ' ').trim();

/**
 * Fills blank construction columns from the description and keeps the record of what was derived. When the
 * description changed since the values were derived, every value still as it was derived (not changed since,
 * and not now given by the caller in `authoritative`) is cleared and read again from the new description;
 * colour coding is cleared so the sibling fill can set it again. Any other stored value is never touched.
 * `values` holds only the columns to write (null clears one).
 */
export function rederiveCableConstruction(
  row: CableConstructionRow,
  previous: CableDerivedRecord | null,
  authoritative: ReadonlySet<CableDerivedKey> = new Set()
): { values: Partial<Record<CableDerivedKey, string | null>>; record: CableDerivedRecord } {
  const working: CableConstructionRow = { ...row };
  const values: Partial<Record<CableDerivedKey, string | null>> = {};
  const carried: CableDerivedRecord['fields'] = {};
  const stale = Boolean(previous) && !sameDescription(previous?.description, row.description);
  // Still exactly as derived, and not given by the caller now: only these may change.
  const stillDerived = (key: CableDerivedKey) => {
    const derived = previous?.fields[key];
    return derived && !authoritative.has(key) && sameText(working[key], derived) ? derived : null;
  };
  for (const key of CABLE_CONSTRUCTION_FILL_KEYS) {
    const derived = stillDerived(key);
    if (!derived) continue;
    if (stale) {
      working[key] = null;
      values[key] = null;
    } else {
      carried[key] = derived;
    }
  }
  const fill = cableConstructionFillFromDescription(working);
  for (const [key, value] of Object.entries(fill) as Array<[CableConstructionFillKey, string]>) {
    working[key] = value;
    // Unchanged after a clear and refill: nothing to write.
    if (values[key] === null && sameText(row[key], value)) delete values[key];
    else values[key] = value;
  }
  // Colour coding came from siblings of the same construction: it follows only when the construction changed.
  const constructionChanged = CABLE_CONSTRUCTION_FILL_KEYS.some((k) => !(isBlankCableValue(working[k]) && isBlankCableValue(row[k])) && !sameText(working[k], row[k]));
  for (const key of ['coreColour', 'sheathColour'] as const) {
    const derived = stillDerived(key);
    if (!derived) continue;
    if (stale && constructionChanged) values[key] = null;
    else carried[key] = derived;
  }
  return { values, record: { description: row.description ?? null, fields: { ...carried, ...fill } } };
}

/**
 * The row with every value the system derived itself (from the description, or colour coding from siblings)
 * blanked, so that only sheet, edited or approved values remain. A value changed since it was derived is kept.
 * Used where only authoritative values may count, e.g. matching configurator fields against a cable that has no
 * approved engineering mapping; display and search keep the derived values.
 */
export function withoutDerivedCableValues<T extends Partial<Record<CableDerivedKey, string | null>>>(
  row: T,
  record: CableDerivedRecord | null | undefined
): T {
  if (!record) return row;
  const out: T = { ...row };
  for (const key of DERIVED_KEYS) {
    const derived = record.fields[key];
    if (derived && sameText(row[key], derived)) (out as Partial<Record<CableDerivedKey, string | null>>)[key] = null;
  }
  return out;
}

export function sameCableDerivedRecord(a: CableDerivedRecord | null, b: CableDerivedRecord | null): boolean {
  if (!a || !b) return a === b;
  if (!sameDescription(a.description, b.description)) return false;
  return DERIVED_KEYS.every((k) => (a.fields[k] ?? null) === (b.fields[k] ?? null));
}

/** Construction family a cable belongs to for colour coding: everything but the size. Null when too little is known. */
export function cableColourFamilyKey(row: CableConstructionRow): string | null {
  const filled = withCableConstructionFill(row);
  const conductor = canonicalCatalogValue('conductor', filled.conductor);
  const insulation = canonicalCatalogValue('insulation', filled.insulation);
  const sheath = canonicalCatalogValue('sheath', filled.sheath);
  const cores = canonicalCatalogValue('cores', filled.cores);
  const voltage = canonicalVoltage(filled.voltage) ?? voltageFromDescription(filled.description);
  const voltageClass = catalogVoltageClass(voltage, filled.family, filled.voltage);
  if (!conductor || !insulation || !sheath || !cores || !voltageClass) return null;
  const screen = canonicalCatalogValue('screen', filled.screen) ?? 'Unscreened';
  const armour = canonicalCatalogValue('armour', filled.armour) ?? 'Unarmoured';
  const standard = canonicalCatalogValue('standard', filled.standard) ?? '';
  return [conductor, insulation, screen, armour, sheath, standard, voltageClass, cores].join('|').toLowerCase();
}

/**
 * Colours for rows whose colour columns are blank, taken from siblings of the same construction family
 * when every sibling that has the colour agrees. Keyed by materialNumber; only blank colours are returned.
 */
export function inferCableColoursFromSiblings(
  rows: readonly CableConstructionRow[]
): Map<string, Partial<Record<CableColourKey, string>>> {
  const keyOf = new Map<CableConstructionRow, string | null>();
  // Per family and colour: normalised value → the spelling first stored, so a filled row reads like its siblings.
  const known = new Map<string, Record<CableColourKey, Map<string, string>>>();
  for (const row of rows) {
    const key = cableColourFamilyKey(row);
    keyOf.set(row, key);
    if (!key) continue;
    const entry = known.get(key) ?? { coreColour: new Map<string, string>(), sheathColour: new Map<string, string>() };
    for (const colour of ['coreColour', 'sheathColour'] as const) {
      const value = normaliseColourList(row[colour]);
      if (value && !entry[colour].has(value.toLowerCase())) entry[colour].set(value.toLowerCase(), String(row[colour]).trim());
    }
    known.set(key, entry);
  }
  const out = new Map<string, Partial<Record<CableColourKey, string>>>();
  for (const row of rows) {
    const key = keyOf.get(row);
    if (!key || !row.materialNumber) continue;
    const entry = known.get(key);
    if (!entry) continue;
    const patch: Partial<Record<CableColourKey, string>> = {};
    for (const colour of ['coreColour', 'sheathColour'] as const) {
      if (isBlankCableValue(row[colour]) && entry[colour].size === 1) patch[colour] = [...entry[colour].values()][0];
    }
    if (Object.keys(patch).length) out.set(row.materialNumber, patch);
  }
  return out;
}

/** "Brown,Black , grey" → "Brown, Black, Grey": one spelling so siblings compare equal, and for display. */
export function normaliseColourList(value: unknown): string | null {
  const parts = String(value ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (/^[a-z]/.test(p) ? p.charAt(0).toUpperCase() + p.slice(1) : p));
  return parts.length ? parts.join(', ') : null;
}

/** "Cores: Brown, Black, Grey · Sheath: Black" style text for one cable; null when neither colour is known. */
export function formatCableColourCoding(coreColour: unknown, sheathColour: unknown): string | null {
  const cores = normaliseColourList(coreColour);
  const sheath = normaliseColourList(sheathColour);
  if (!cores && !sheath) return null;
  return [cores ? `Cores ${cores}` : null, sheath ? `Sheath ${sheath}` : null].filter(Boolean).join(' · ');
}
