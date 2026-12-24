/**
 * Customer Cable Products catalog — read-time mapping over Cable Master.
 * There is no Product Category column. Do not rewrite master rows.
 */

import { CABLE_SEARCH_FORBIDDEN_RESULT_KEYS } from './v2AdvancedCableSearch';

export const CUSTOMER_CATALOG_CATEGORIES = [
  'POWER',
  'CONTROL',
  'INSTRUMENTATION',
  'LV',
  'MV',
  'SPECIAL',
] as const;

export type CustomerCatalogCategory = (typeof CUSTOMER_CATALOG_CATEGORIES)[number];

export const CUSTOMER_CATALOG_PAGE_SIZES = [25, 50, 100] as const;
export const CUSTOMER_CATALOG_DEFAULT_PAGE_SIZE = 50;
export const CUSTOMER_CATALOG_EXPORT_ROW_CAP = 10_000;

export const CUSTOMER_CATALOG_SORT_FIELDS = [
  'material',
  'description',
  'voltage',
  'conductor',
  'size',
  'recent',
] as const;

export type CustomerCatalogSortField = (typeof CUSTOMER_CATALOG_SORT_FIELDS)[number];
export type CustomerCatalogSortDir = 'asc' | 'desc';

export type CustomerCatalogCategoryMeta = {
  id: CustomerCatalogCategory;
  title: string;
  crumb: string;
  subtitle: string;
  tileId: string;
  imageSrc: string;
  voltageClassHint: string | null;
};

export const CUSTOMER_CATALOG_CATEGORY_META: Record<CustomerCatalogCategory, CustomerCatalogCategoryMeta> = {
  POWER: {
    id: 'POWER',
    title: 'Power Cables',
    crumb: 'Power Cables',
    subtitle: 'Power cables for electrical distribution.',
    tileId: 'power',
    imageSrc: '/customer-home/categories/power-cables.jpg',
    voltageClassHint: null,
  },
  CONTROL: {
    id: 'CONTROL',
    title: 'Control Cables',
    crumb: 'Control Cables',
    subtitle: 'Control cables for industrial signalling and control circuits.',
    tileId: 'control',
    imageSrc: '/customer-home/categories/control-cables.jpg',
    voltageClassHint: null,
  },
  INSTRUMENTATION: {
    id: 'INSTRUMENTATION',
    title: 'Instrumentation Cables',
    crumb: 'Instrumentation Cables',
    subtitle: 'Instrumentation cables for measurement and process signals.',
    tileId: 'instrumentation',
    imageSrc: '/customer-home/categories/instrumentation-cables.jpg',
    voltageClassHint: null,
  },
  LV: {
    id: 'LV',
    title: 'LV Cables',
    crumb: 'LV Cables',
    subtitle: 'Low voltage cables for power distribution.',
    tileId: 'lv',
    imageSrc: '/customer-home/categories/lv-cables.jpg',
    voltageClassHint: 'LV',
  },
  MV: {
    id: 'MV',
    title: 'MV Cables',
    crumb: 'MV Cables',
    subtitle: 'Medium voltage cables for reliable power distribution.',
    tileId: 'mv',
    imageSrc: '/customer-home/categories/mv-cables.jpg',
    voltageClassHint: 'MV',
  },
  SPECIAL: {
    id: 'SPECIAL',
    title: 'Special Cables',
    crumb: 'Special Cables',
    subtitle: 'Special-purpose cables for demanding applications.',
    tileId: 'special',
    imageSrc: '/customer-home/categories/special-cables.jpg',
    voltageClassHint: null,
  },
};

const TILE_TO_CATEGORY: Record<string, CustomerCatalogCategory> = {
  power: 'POWER',
  control: 'CONTROL',
  instrumentation: 'INSTRUMENTATION',
  lv: 'LV',
  mv: 'MV',
  special: 'SPECIAL',
};

export function parseCustomerCatalogCategory(raw: unknown): CustomerCatalogCategory | null {
  const value = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+CABLES?$/i, '')
    .replace(/[\s-]+/g, '_');
  if ((CUSTOMER_CATALOG_CATEGORIES as readonly string[]).includes(value)) {
    return value as CustomerCatalogCategory;
  }
  const fromTile = TILE_TO_CATEGORY[String(raw || '').trim().toLowerCase()];
  return fromTile || null;
}

/**
 * Family/voltage keys used for a category filter.
 * POWER = LV ∪ MV because those are the only power-distribution families stored today.
 * CONTROL / INSTRUMENTATION / SPECIAL have no family values in current Cable Master.
 */
export function catalogCategoryFamilyKeys(category: CustomerCatalogCategory): string[] {
  switch (category) {
    case 'POWER':
      return ['LV', 'MV'];
    case 'LV':
      return ['LV'];
    case 'MV':
      return ['MV'];
    case 'CONTROL':
      return ['CONTROL'];
    case 'INSTRUMENTATION':
      return ['INSTRUMENT'];
    case 'SPECIAL':
      return ['SPECIAL'];
    default:
      return [];
  }
}

/**
 * Product Category dropdown: LV / MV are voltage classes (they have their own Voltage Class filter and are
 * part of Power Cables), so they are only listed while one is the active category (home tile deep link).
 */
export const CUSTOMER_CATALOG_DROPDOWN_CATEGORIES: CustomerCatalogCategory[] = ['POWER', 'CONTROL', 'INSTRUMENTATION', 'SPECIAL'];

export function catalogCategoryDropdownOptions(active: string | null | undefined): CustomerCatalogCategory[] {
  const current = parseCustomerCatalogCategory(active);
  return current && !CUSTOMER_CATALOG_DROPDOWN_CATEGORIES.includes(current)
    ? [...CUSTOMER_CATALOG_DROPDOWN_CATEGORIES, current]
    : CUSTOMER_CATALOG_DROPDOWN_CATEGORIES;
}

/** Case-insensitive de-duplication of one facet list (keeps the first spelling seen). */
export function dedupeFacetValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = String(raw || '').trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/**
 * A value belongs to one filter only: conductor metals (Copper / Aluminium) that the description parser
 * also picked up as a sheath are dropped from Sheath, so each value appears under its own filter.
 */
export function cleanCatalogFacets<T extends { conductor: string[]; sheath: string[] } & Record<string, unknown>>(facets: T): T {
  const next: Record<string, unknown> = { ...facets };
  for (const [key, value] of Object.entries(facets)) {
    if (Array.isArray(value) && value.every((v) => typeof v === 'string')) next[key] = dedupeFacetValues(value as string[]);
  }
  const conductorKeys = new Set((next.conductor as string[]).map((v) => v.toLowerCase()));
  next.sheath = (next.sheath as string[]).filter((v) => !conductorKeys.has(v.toLowerCase()) && !/^(copper|aluminium|aluminum|cu|al)$/i.test(v));
  return next as T;
}

export function parseCatalogPage(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export function parseCatalogPageSize(raw: unknown): number {
  const n = Number(raw);
  if ((CUSTOMER_CATALOG_PAGE_SIZES as readonly number[]).includes(n)) return n;
  return CUSTOMER_CATALOG_DEFAULT_PAGE_SIZE;
}

export function parseCatalogSortField(raw: unknown): CustomerCatalogSortField {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'materialnumber' || v === 'material') return 'material';
  if ((CUSTOMER_CATALOG_SORT_FIELDS as readonly string[]).includes(v)) {
    return v as CustomerCatalogSortField;
  }
  return 'material';
}

export function parseCatalogSortDir(raw: unknown, sortBy?: CustomerCatalogSortField): CustomerCatalogSortDir {
  if (String(raw || '').trim().toLowerCase() === 'desc') return 'desc';
  if (String(raw || '').trim().toLowerCase() === 'asc') return 'asc';
  return sortBy === 'recent' ? 'desc' : 'asc';
}

export function catalogPrismaSort(sortBy: CustomerCatalogSortField): {
  field: 'materialNumber' | 'description' | 'voltage' | 'conductor' | 'conductorSize' | 'createdAt';
  dir: 'asc' | 'desc';
} {
  switch (sortBy) {
    case 'description':
      return { field: 'description', dir: 'asc' };
    case 'voltage':
      return { field: 'voltage', dir: 'asc' };
    case 'conductor':
      return { field: 'conductor', dir: 'asc' };
    case 'size':
      return { field: 'conductorSize', dir: 'asc' };
    case 'recent':
      return { field: 'createdAt', dir: 'desc' };
    default:
      return { field: 'materialNumber', dir: 'asc' };
  }
}

export type CableConstructionDisplay = {
  conductor: string | null;
  conductorSize: string | null;
  cores: string | null;
  insulation: string | null;
  screen: string | null;
  armour: string | null;
  sheath: string | null;
  standard: string | null;
};

const CONDUCTOR_TOKEN: Record<string, string> = {
  cu: 'Copper',
  copper: 'Copper',
  tcu: 'Tinned Copper',
  'tinned copper': 'Tinned Copper',
  al: 'Aluminium',
  aluminum: 'Aluminium',
  aluminium: 'Aluminium',
  aluminuim: 'Aluminium',
};

/** Aliases so a facet value still matches stored column variants and description tokens. */
export function catalogFilterAliases(field: string, value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  const key = trimmed.toLowerCase();
  if (field === 'conductor') {
    if (key === 'copper' || key === 'cu') return ['Copper', 'CU', 'Cu'];
    if (key === 'aluminium' || key === 'aluminum' || key === 'aluminuim' || key === 'al') {
      return ['Aluminium', 'Aluminum', 'Aluminuim', 'Al'];
    }
  }
  return [trimmed];
}

/**
 * Reads the construction out of a cable description. Follows the Energya description schema
 * (data/source/Description Schema.xlsx):
 *   [Conductor] / [Insulation] / [Bedding] / [Lead] / [Armour] / [Outer Sheath]  [Voltage]  [Screen]  [Cores X Size & Shape]  [Standard]
 *   e.g. "Cu / XLPE / SWA / PVC 0.6/1 kV 3X120 mm2 SM IEC 60502-1"
 * and also reads common other forms ("XLPE/SWA/PVC 4x70 mm2 CU", "NA2XY 4x240 mm2", "4C 16mm2", "3x240+120 mm2").
 * Pure: it never writes Cable Master. Returns null for anything the text does not state.
 */
export function parseCableDescriptionConstruction(description: string | null | undefined): CableConstructionDisplay {
  const result: CableConstructionDisplay = {
    conductor: null,
    conductorSize: null,
    cores: null,
    insulation: null,
    screen: null,
    armour: null,
    sheath: null,
    standard: null,
  };
  const text = String(description || '').replace(/\s+/g, ' ').trim();
  if (!text) return result;

  // The layer prefix ends at the first word that starts with a digit (voltage or cores x size).
  const words = text.split(' ');
  const firstNumeric = words.findIndex((w) => /^\(?\d/.test(w));
  const prefix = (firstNumeric < 0 ? words : words.slice(0, firstNumeric)).join(' ');
  const layers = prefix
    .split('/')
    .map((layer) => layer.trim().split(' ')[0] || '')
    .filter(Boolean);

  let rest = layers;
  const firstConductor = layers.length ? CONDUCTOR_TOKEN[layers[0].toLowerCase()] : undefined;
  if (firstConductor) {
    result.conductor = firstConductor;
    rest = layers.slice(1);
  } else {
    result.conductor = conductorFromLooseText(text, layers.length === 1 ? layers[0] : '');
  }

  // Layers only count when the prefix is a "/"-separated construction, not a single designation code.
  const layered = layers.length >= 2;
  if (layered && rest.length) {
    const insulation = INSULATION_TOKEN[rest[0].toUpperCase()];
    if (insulation) result.insulation = insulation;
    for (const layer of rest.slice(1)) {
      const armour = ARMOUR_TOKEN[layer.toUpperCase()];
      if (armour) result.armour = armour;
    }
    const last = rest[rest.length - 1].toUpperCase();
    if (rest.length >= 2 && SHEATH_TOKEN[last]) result.sheath = SHEATH_TOKEN[last];
    // The schema writes nothing for an unarmoured cable, so a full construction without an armour layer is unarmoured.
    if (!result.armour && result.conductor && result.insulation && result.sheath) result.armour = 'Unarmoured';
  }

  // A screen layer stands alone ("Cu/XLPE/CTS/PVC", "Cu / XLPE / CWS / PVC") or as a word.
  const screen = text.match(/(?:^|[\s/])(CTS\s*\+\s*CWS|CWS\s*\+\s*CTS|CWS|CTS|AWS|AF)(?=[\s/]|$)/i);
  if (screen) result.screen = SCREEN_TOKEN[screen[1].replace(/\s+/g, '').toUpperCase()] ?? screen[1].toUpperCase();
  else if (/\b(?:Al|Alumini?um)\s*foil\b/i.test(text)) result.screen = 'AF';

  const coresAndSize = parseCoresAndSize(text);
  result.cores = coresAndSize.cores;
  result.conductorSize = coresAndSize.size;

  const standard = text.match(
    /(?:^|[\s(])((?:IEC|BS|EN|HD|VDE|DIN|NFC|NF C|ICEA|AS\/NZS|SANS|UL|SASO|GSO)\s*\d[\dA-Za-z.\-]*(?:\s*(?:Pt|Part)\.?\s*[\dA-Za-z.\-]+)?)/i
  );
  if (standard) result.standard = standard[1].replace(/\s+/g, ' ').trim();
  return result;
}

/** Voltage rating as written in the description, e.g. "0.6/1 kV" or "450/750 V". */
export function parseCableDescriptionVoltage(description: string | null | undefined): string | null {
  const text = String(description || '');
  const kv = text.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?:\s*\(\s*\d+(?:\.\d+)?\s*\))?\s*kV\b/i);
  if (kv) return `${kv[1]}/${kv[2]} kV`;
  const volts = text.match(/(?<![\d.])(\d{3,})\s*\/\s*(\d{3,})\s*V\b/);
  if (volts) return `${volts[1]}/${volts[2]} V`;
  return null;
}

const INSULATION_TOKEN: Record<string, string> = {
  XLPE: 'XLPE',
  PVC: 'PVC',
  EPR: 'EPR',
  HEPR: 'HEPR',
  PE: 'PE',
  EPDM: 'EPDM',
  SIR: 'SIR',
};

const ARMOUR_TOKEN: Record<string, string> = {
  SWA: 'SWA',
  AWA: 'AWA',
  STA: 'STA',
  DSTA: 'STA',
  GSTA: 'GSTA',
  GDSTA: 'GSTA',
  ATA: 'ATA',
  DATA: 'ATA',
  SWB: 'SWB',
};

const SHEATH_TOKEN: Record<string, string> = {
  PVC: 'PVC',
  MDPE: 'MDPE',
  HDPE: 'HDPE',
  LLDPE: 'LLDPE',
  PE: 'PE',
  LSHF: 'LSHF',
  LSZH: 'LSZH',
  LSOH: 'LSOH',
  PCP: 'PCP',
  CSP: 'CSP',
  PUR: 'PUR',
};

const SCREEN_TOKEN: Record<string, string> = {
  CWS: 'CWS',
  CTS: 'CTS',
  AWS: 'AWS',
  AF: 'AF',
  'CTS+CWS': 'CTS+CWS',
  'CWS+CTS': 'CTS+CWS',
};

/** Metal named anywhere as its own word (not "AL Foil"), else a VDE designation code (NA… = aluminium, N… = copper). */
function conductorFromLooseText(text: string, designation: string): string | null {
  const metal = text.match(/(?:^|[\s(/])(TCu|Cu|Al|Copper|Tinned Copper|Alumini?u?i?m|Aluminum)(?![\w])(?!\s*foil)/i);
  if (metal) return CONDUCTOR_TOKEN[metal[1].toLowerCase()] ?? null;
  const vde = designation.match(/^\(?N(A)?\)?(?:2X|Y)/);
  if (vde) return vde[1] ? 'Aluminium' : 'Copper';
  return null;
}

const NUM = '\\d+(?:\\.\\d+)?';

/** "1X120/16 mm2" → 1 core, 120; "3x240+120" / "3X240+1X120" → 4 cores, "240+120"; "10x2x0.5" → 20 cores, 0.5; "4C 16mm2" → 4, 16. */
function parseCoresAndSize(text: string): { cores: string | null; size: string | null } {
  const pairs = text.match(new RegExp(`(?<![\\w.])(\\d+)\\s*[xX×]\\s*(\\d+)\\s*[xX×]\\s*(${NUM})`));
  if (pairs) return { cores: String(Number(pairs[1]) * Number(pairs[2])), size: pairs[3] };
  const main = text.match(
    new RegExp(`(?<![\\w.])(${NUM})\\s*[xX×]\\s*(${NUM})(?:\\s*\\/\\s*${NUM})?(?:\\s*\\+\\s*(?:(\\d+)\\s*[xX×]\\s*)?(${NUM})(?:\\s*\\/\\s*${NUM})?)?`)
  );
  if (main) {
    const [, cores, size, extraCores, extraSize] = main;
    if (extraSize) return { cores: String(Number(cores) + Number(extraCores || 1)), size: `${size}+${extraSize}` };
    return { cores, size };
  }
  const coreWord = text.match(/(?<![\w.])(\d+)\s*(?:C|cores?)(?![a-wyz])/i) ?? (/\bsingle[\s-]?core\b/i.test(text) ? [null, '1'] : null);
  const coreSize = text.match(new RegExp(`(?<![\\w.])\\d+\\s*C\\s*[xX×]\\s*(${NUM})`, 'i'));
  const plainSize = text.match(new RegExp(`(?<![\\w.])(${NUM})\\s*(?:mm2|mm²|sq\\.?\\s*mm|sqmm)`, 'i'));
  return {
    cores: coreWord ? String(coreWord[1]) : null,
    size: coreSize ? coreSize[1] : plainSize ? plainSize[1] : null,
  };
}

export function mergeCableConstructionDisplay(row: {
  conductor?: string | null;
  conductorSize?: string | null;
  cores?: string | null;
  insulation?: string | null;
  screen?: string | null;
  armour?: string | null;
  sheath?: string | null;
  standard?: string | null;
  description?: string | null;
}): CableConstructionDisplay {
  const parsed = parseCableDescriptionConstruction(row.description);
  const pick = (stored: string | null | undefined, fallback: string | null) => {
    const v = String(stored || '').trim();
    return v || fallback;
  };
  return {
    conductor: pick(row.conductor, parsed.conductor),
    conductorSize: pick(row.conductorSize, parsed.conductorSize),
    cores: pick(row.cores, parsed.cores),
    insulation: pick(row.insulation, parsed.insulation),
    screen: pick(row.screen, parsed.screen),
    armour: pick(row.armour, parsed.armour),
    sheath: pick(row.sheath, parsed.sheath),
    standard: pick(row.standard, parsed.standard),
  };
}

export function formatCatalogSize(size: string | null | undefined): string {
  const v = String(size || '').trim();
  if (!v) return '—';
  if (/mm/i.test(v)) return v.replace(/mm2/i, 'mm²');
  return `${v} mm²`;
}

export function formatCatalogCores(cores: string | null | undefined): string {
  const v = String(cores || '').trim();
  if (!v) return '—';
  return v.replace(/c$/i, '');
}

export function catalogProductHasCostingLeak(product: object): boolean {
  const keys = Object.keys(product);
  return CABLE_SEARCH_FORBIDDEN_RESULT_KEYS.some((k) => keys.includes(k));
}

export function catalogShowingLabel(page: number, pageSize: number, total: number): string {
  if (total <= 0) return 'Showing 0 of 0';
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  return `Showing ${start.toLocaleString()} – ${end.toLocaleString()} of ${total.toLocaleString()} products`;
}

export function catalogPageWindow(page: number, pageCount: number): Array<number | 'ellipsis'> {
  if (pageCount <= 7) {
    return Array.from({ length: Math.max(pageCount, 0) }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, pageCount, page, page - 1, page + 1, 2, 3, 4, 5]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= pageCount).sort((a, b) => a - b);
  const out: Array<number | 'ellipsis'> = [];
  for (const p of sorted) {
    const prev = out[out.length - 1];
    if (typeof prev === 'number' && p - prev > 1) out.push('ellipsis');
    out.push(p);
  }
  return out;
}

export type CustomerCatalogProduct = {
  materialNumber: string;
  itemCode: string;
  customerCode: string;
  description: string;
  family: string | null;
  voltage: string | null;
  conductor: string | null;
  conductorSize: string | null;
  cores: string | null;
  insulation: string | null;
  screen: string | null;
  armour: string | null;
  sheath: string | null;
  standard: string | null;
  diameterMm: number | null;
  weightKgKm: number | null;
  display: CableConstructionDisplay;
};

export function toCustomerCatalogProduct(row: {
  materialNumber: string;
  itemCode: string;
  customerCode: string;
  description: string;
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
  diameter?: unknown;
  weight?: unknown;
}): CustomerCatalogProduct {
  const num = (v: unknown): number | null => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const display = mergeCableConstructionDisplay(row);
  return {
    materialNumber: row.materialNumber,
    itemCode: row.itemCode,
    customerCode: row.customerCode,
    description: row.description,
    family: row.family ?? null,
    voltage: row.voltage ?? null,
    conductor: row.conductor ?? null,
    conductorSize: row.conductorSize ?? null,
    cores: row.cores ?? null,
    insulation: row.insulation ?? null,
    screen: row.screen ?? null,
    armour: row.armour ?? null,
    sheath: row.sheath ?? null,
    standard: row.standard ?? null,
    diameterMm: num(row.diameter),
    weightKgKm: num(row.weight),
    display,
  };
}
