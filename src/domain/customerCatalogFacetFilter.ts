/**
 * Customer catalog filters on normalized values.
 *
 * Cable Master stores the same construction value under several spellings (Copper / CU, 1 / 1C,
 * None / NONE / Unarmoured, 600/1000V / 0.6/1 kV …) and most rows only carry them in the description.
 * Each row is reduced to one canonical value per filter; filtering is exact equality on those values,
 * and every filter's options come from the rows that match all *other* selected filters, so the
 * dropdowns never offer a combination that returns nothing.
 */
import { mergeCableConstructionDisplay } from './customerCableCatalog';

export const CATALOG_FACET_KEYS = [
  'voltageClass',
  'voltage',
  'conductor',
  'conductorSize',
  'cores',
  'insulation',
  'screen',
  'armour',
  'sheath',
  'standard',
  'sheathColour',
  'coreColour',
] as const;

export type CatalogFacetKey = (typeof CATALOG_FACET_KEYS)[number];
export type CatalogFacetFilters = Partial<Record<CatalogFacetKey, string | null | undefined>>;
export type CatalogFacetValues = Record<CatalogFacetKey, string | null>;
export type CatalogFacetOptions = Record<CatalogFacetKey, string[]>;

export interface CatalogFacetSourceRow {
  description?: string | null;
  family?: string | null;
  voltage?: string | null;
  conductor?: string | null;
  conductorSize?: string | null;
  cores?: string | null;
  insulation?: string | null;
  screen?: string | null;
  armour?: string | null;
  sheath?: string | null;
  standard?: string | null;
  sheathColour?: string | null;
  coreColour?: string | null;
}

const NUMERIC_KEYS: ReadonlySet<CatalogFacetKey> = new Set(['conductorSize', 'cores']);
const VOLTAGE_CLASS_ORDER = ['LV', 'MV', 'HV'];

const clean = (raw: unknown): string => String(raw ?? '').replace(/\s+/g, ' ').trim();

/** "0.6/1 kV", "600/1000V", "6/10 kV" → "Uo/U kV" with kV units; class words (LV/MV/HV) → null. */
export function canonicalVoltage(raw: unknown): string | null {
  const v = clean(raw);
  if (!v) return null;
  if (/^(L\.?V|M\.?V|H\.?V|LOW VOLTAGE|MEDIUM VOLTAGE|HIGH VOLTAGE)$/i.test(v)) return null;
  const volts = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*V$/i);
  if (volts) {
    const kv = (n: string) => String(Number(n) / 1000);
    return `${kv(volts[1])}/${kv(volts[2])} kV`;
  }
  const kv = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*kV$/i);
  if (kv) return `${Number(kv[1])}/${Number(kv[2])} kV`;
  return v;
}

/** Voltage rating read from a description such as "Cu / XLPE / LSHF 0.6/1 kV 1X150 mm2". */
export function voltageFromDescription(description: unknown): string | null {
  const text = clean(description);
  const kv = text.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*kV\b/i);
  if (kv) return canonicalVoltage(`${kv[1]}/${kv[2]} kV`);
  const volts = text.match(/(\d{3,})\s*\/\s*(\d{3,})\s*V\b/i);
  if (volts) return canonicalVoltage(`${volts[1]}/${volts[2]}V`);
  return null;
}

/** LV up to 1 kV, MV up to 36 kV, HV above; falls back to the family / voltage words. */
export function catalogVoltageClass(voltage: string | null, family: unknown, rawVoltage: unknown): string | null {
  const rating = voltage?.match(/\/\s*(\d+(?:\.\d+)?)\s*kV$/i);
  if (rating) {
    const u = Number(rating[1]);
    if (u <= 1) return 'LV';
    if (u <= 36) return 'MV';
    return 'HV';
  }
  const words = `${clean(family)} ${clean(rawVoltage)}`.toUpperCase();
  if (/\bL\.?V\b|LOW VOLTAGE/.test(words)) return 'LV';
  if (/\bM\.?V\b|MEDIUM VOLTAGE/.test(words)) return 'MV';
  if (/\bH\.?V\b|HIGH VOLTAGE/.test(words)) return 'HV';
  return null;
}

/** One spelling per meaning. Unknown values pass through trimmed. */
export function canonicalCatalogValue(key: CatalogFacetKey, raw: unknown): string | null {
  const v = clean(raw);
  if (!v) return null;
  const k = v.toLowerCase();
  switch (key) {
    case 'voltageClass': {
      const upper = v.toUpperCase().replace(/\./g, '');
      if (upper.startsWith('LV') || upper.startsWith('LOW')) return 'LV';
      if (upper.startsWith('MV') || upper.startsWith('MEDIUM')) return 'MV';
      if (upper.startsWith('HV') || upper.startsWith('HIGH')) return 'HV';
      return upper;
    }
    case 'voltage':
      return canonicalVoltage(v);
    case 'conductor':
      if (k === 'cu' || k === 'copper') return 'Copper';
      if (k === 'al' || k.startsWith('alumin')) return 'Aluminium';
      return v;
    case 'cores':
    case 'conductorSize': {
      const n = v.match(/^(\d+(?:\.\d+)?)/);
      return n ? String(Number(n[1])) : v;
    }
    case 'screen':
      if (k === 'none' || k === 'unscreened' || k === 'no screen') return 'Unscreened';
      if (k === 'cws' || k === 'copper wire' || k === 'copper wire screen') return 'CWS';
      if (k === 'cts' || k === 'copper tape' || k === 'copper tape screen') return 'CTS';
      return v;
    case 'armour':
      if (k === 'none' || k === 'unarmoured' || k === 'unarmored' || k === 'no armour') return 'Unarmoured';
      return v.toUpperCase();
    case 'sheath':
    case 'insulation':
      return v.toUpperCase();
    case 'standard':
      return v.toUpperCase().replace(/^IEC\s*/, 'IEC ');
    case 'sheathColour':
      if (k === 'blk' || k === 'black') return 'Black';
      return v;
    default:
      return v;
  }
}

/** The canonical value of every filter for one Cable Master row (columns first, description as fallback). */
export function catalogRowFacetValues(row: CatalogFacetSourceRow): CatalogFacetValues {
  const display = mergeCableConstructionDisplay(row);
  const voltage = canonicalVoltage(row.voltage) ?? voltageFromDescription(row.description);
  return {
    voltageClass: catalogVoltageClass(voltage, row.family, row.voltage),
    voltage,
    conductor: canonicalCatalogValue('conductor', display.conductor),
    conductorSize: canonicalCatalogValue('conductorSize', display.conductorSize),
    cores: canonicalCatalogValue('cores', display.cores),
    insulation: canonicalCatalogValue('insulation', display.insulation),
    screen: canonicalCatalogValue('screen', display.screen),
    armour: canonicalCatalogValue('armour', display.armour),
    sheath: canonicalCatalogValue('sheath', display.sheath),
    standard: canonicalCatalogValue('standard', display.standard),
    sheathColour: canonicalCatalogValue('sheathColour', row.sheathColour),
    coreColour: canonicalCatalogValue('coreColour', row.coreColour),
  };
}

function activeFilters(filters: CatalogFacetFilters, exceptKey?: CatalogFacetKey): Array<[CatalogFacetKey, string]> {
  const out: Array<[CatalogFacetKey, string]> = [];
  for (const key of CATALOG_FACET_KEYS) {
    if (key === exceptKey) continue;
    const wanted = canonicalCatalogValue(key, filters[key]);
    if (wanted) out.push([key, wanted.toLowerCase()]);
  }
  return out;
}

export function catalogRowMatches(values: CatalogFacetValues, filters: CatalogFacetFilters, exceptKey?: CatalogFacetKey): boolean {
  return activeFilters(filters, exceptKey).every(([key, wanted]) => (values[key] || '').toLowerCase() === wanted);
}

export function sortCatalogFacetValues(key: CatalogFacetKey, values: Iterable<string>): string[] {
  const list = [...new Set(values)].filter(Boolean);
  if (key === 'voltageClass') {
    return list.sort((a, b) => {
      const ia = VOLTAGE_CLASS_ORDER.indexOf(a);
      const ib = VOLTAGE_CLASS_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
  }
  if (key === 'voltage') {
    const u = (s: string) => Number(s.match(/\/\s*(\d+(?:\.\d+)?)/)?.[1] ?? Number.MAX_VALUE);
    return list.sort((a, b) => u(a) - u(b) || a.localeCompare(b));
  }
  if (NUMERIC_KEYS.has(key)) {
    const n = (s: string) => {
      const parsed = Number.parseFloat(s);
      return Number.isFinite(parsed) ? parsed : Number.MAX_VALUE;
    };
    return list.sort((a, b) => n(a) - n(b) || a.localeCompare(b));
  }
  return list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Options for every filter, each limited to rows that match all the other selected filters. */
export function buildDependentCatalogFacets(
  rows: readonly CatalogFacetValues[],
  filters: CatalogFacetFilters
): CatalogFacetOptions {
  const out = {} as CatalogFacetOptions;
  for (const key of CATALOG_FACET_KEYS) {
    const values: string[] = [];
    for (const row of rows) {
      const value = row[key];
      if (value && catalogRowMatches(row, filters, key)) values.push(value);
    }
    out[key] = sortCatalogFacetValues(key, values);
  }
  return out;
}
