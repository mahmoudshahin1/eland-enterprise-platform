/**
 * Maps the configurator's legacy wording onto Eland's Cable Master wording, for catalog matching only.
 *
 * Port of the legacy `cablecfg.js` `catalogFilters()`: only what the configuration states is used, and an attribute
 * the catalog cannot express (e.g. DSTA armour, Nylon sheath) is left out rather than guessed. Family is never a
 * filter (as in legacy): Eland's Cable Master stores the voltage class in that column.
 */

import { shortVoltageOf } from '../cableParameterRules';
import { cleanSelections, configuratorCoreCount } from './cableConfiguratorEngine';
import type { ConfiguratorFieldKey, ConfiguratorSelections } from './cableConfiguratorFields';

/** Configuration attributes understood by the Cable Master matcher (`cableMatchesConfig`). */
export interface ConfiguratorCatalogFilter {
  conductor?: string;
  conductorSize?: string;
  cores?: string;
  voltage?: string;
  insulation?: string;
  screen?: string;
  armour?: string;
  sheath?: string;
}

const FAMILY_CODES: Readonly<Record<string, string>> = {
  'UGC Power Cable': 'UGC',
  OHL: 'OHL',
  ABC: 'ABC',
  'Single Core': 'SINGLE',
  'Signal & Control': 'CONTROL',
  Telecom: 'TELECOM',
};

const CATALOG_INSULATIONS = ['XLPE', 'EPR', 'PVC'];
const CATALOG_SHEATHS = ['PVC', 'PE', 'HDPE', 'MDPE', 'LSHF'];

/**
 * One option value in Cable Master wording, or `undefined` when the catalog has no equivalent.
 * Values of fields the catalog does not hold are returned unchanged.
 */
export function toCatalogValue(key: ConfiguratorFieldKey, value: string | undefined): string | undefined {
  const v = (value ?? '').trim();
  if (!v) return undefined;
  switch (key) {
    case 'family':
      return FAMILY_CODES[v];
    case 'conductorMaterial':
      return /\(Cu\)/.test(v) ? 'Copper' : /\(Al\)/.test(v) ? 'Aluminium' : undefined;
    case 'voltage': {
      const short = shortVoltageOf(v);
      return short ? `${short} kV` : undefined;
    }
    case 'insulation':
      return CATALOG_INSULATIONS.includes(v) ? v : undefined;
    case 'sheathing':
      return CATALOG_SHEATHS.includes(v) ? v : undefined;
    case 'screenType':
      if (v === 'None') return 'NONE';
      if (/^Copper Tape/.test(v)) return 'CTS';
      if (/^Copper Wire/.test(v)) return 'CWS';
      return undefined;
    case 'armour': {
      if (v === 'None') return 'unarmoured';
      const token = /^(SWA|AWA|STA)\b/.exec(v);
      if (token) return token[1];
      return /^GSWB/.test(v) ? 'SWB' : undefined;
    }
    default:
      return v;
  }
}

/** The catalog filter of a configuration (legacy `catalogFilters`). */
export function catalogFilterOf(sel: ConfiguratorSelections): ConfiguratorCatalogFilter {
  const c = cleanSelections(sel);
  const cores = configuratorCoreCount(c);
  const filter: ConfiguratorCatalogFilter = {
    conductor: toCatalogValue('conductorMaterial', c.conductorMaterial),
    conductorSize: c.conductorSize,
    cores: cores > 0 ? String(cores) : undefined,
    voltage: toCatalogValue('voltage', c.voltage),
    insulation: toCatalogValue('insulation', c.insulation),
    screen: toCatalogValue('screenType', c.screenType),
    armour: toCatalogValue('armour', c.armour),
    sheath: toCatalogValue('sheathing', c.sheathing),
  };
  for (const key of Object.keys(filter) as Array<keyof ConfiguratorCatalogFilter>) {
    if (filter[key] === undefined) delete filter[key];
  }
  return filter;
}

/** Legacy search only runs once conductor, cores and size are stated. */
export function isCatalogSearchable(filter: ConfiguratorCatalogFilter): boolean {
  return Boolean(filter.conductor && filter.cores && filter.conductorSize);
}
