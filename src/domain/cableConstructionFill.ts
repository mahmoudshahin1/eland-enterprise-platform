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
