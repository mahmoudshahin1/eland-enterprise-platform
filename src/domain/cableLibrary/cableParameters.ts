/**
 * Cable parameters (pure). One shape for a cable read from a customer file, typed by an engineer, taken from
 * the Cable Master, a C2 design BOM, an earlier quotation line or an earlier VIP request, so every source is
 * compared the same way. Text is read with the RFQ intake parser; diameter, weight, length and tolerance are
 * read here because a design file states them and the drum suggestion needs them.
 */
import {
  ARMOURS,
  INSULATIONS,
  SCREENS,
  SHEATHS,
  firstMatch,
  normaliseVoltage,
  parseCableRequest,
  type ParsedCableRequest,
} from './cableRequestParser';

export interface CableParams extends ParsedCableRequest {
  /** Overall (outer) diameter in mm. Stored on a line under the VIP key `outerDiameterMm`. */
  outerDiameterMm?: number;
  /** Approximate cable weight in kg/km. Stored on a line under the VIP key `approxWeightKgKm`. */
  approxWeightKgKm?: number;
}

export type CableParamKey = keyof CableParams;

export interface CableParamField {
  key: CableParamKey;
  label: string;
  kind: 'text' | 'number';
  /** Weight in the match %: the core construction counts most. */
  weight: number;
  unit?: string;
}

export const CABLE_PARAM_FIELDS: readonly CableParamField[] = [
  { key: 'conductor', label: 'Conductor', kind: 'text', weight: 3 },
  { key: 'cores', label: 'Cores', kind: 'number', weight: 3 },
  { key: 'sizeMm2', label: 'Size', kind: 'number', weight: 3, unit: 'mm²' },
  { key: 'voltage', label: 'Voltage', kind: 'text', weight: 3, unit: 'kV' },
  { key: 'insulation', label: 'Insulation', kind: 'text', weight: 2 },
  { key: 'armour', label: 'Armour', kind: 'text', weight: 2 },
  { key: 'sheath', label: 'Sheath', kind: 'text', weight: 2 },
  { key: 'screen', label: 'Screen', kind: 'text', weight: 1 },
  { key: 'screenMm2', label: 'Screen size', kind: 'number', weight: 1, unit: 'mm²' },
  { key: 'standard', label: 'Standard', kind: 'text', weight: 1 },
  { key: 'colour', label: 'Colour', kind: 'text', weight: 0.5 },
  { key: 'outerDiameterMm', label: 'Diameter', kind: 'number', weight: 1, unit: 'mm' },
  { key: 'approxWeightKgKm', label: 'Weight', kind: 'number', weight: 1, unit: 'kg/km' },
];

/*
 * Voltage is kept as the "Uo/U" pair in kV ("0.6/1", "12/20"). Low-voltage cables are often rated in volts
 * ("300/500 V", "450/750 V") and the Cable Master writes those pairs without a unit ("450/750"), so a pair
 * written in volts, or one of the volt ratings written without a unit, is converted to kV ("0.3/0.5").
 */
const VOLT_RATINGS = new Set(['300/300', '300/500', '450/750', '600/1000', '1800/3000', '3600/6000']);
const PAIR = String.raw`(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)`;

function kvFigure(n: number): string {
  return String(Number(n.toFixed(4)));
}

function kvFromVolts(uo: string, u: string): string | undefined {
  const a = Number(uo.replace(',', '.'));
  const b = Number(u.replace(',', '.'));
  if (!(a > 0 && b >= a)) return undefined;
  return `${kvFigure(a / 1000)}/${kvFigure(b / 1000)}`;
}

/** The Uo/U pair in kV from any voltage text: "0.6/1 kV" → "0.6/1", "300/500 V" → "0.3/0.5", "450/750" → "0.45/0.75". */
export function cableVoltageKv(raw: unknown): string | undefined {
  const text = String(raw ?? '');
  if (!text.trim()) return undefined;
  const kvPair = text.match(new RegExp(`${PAIR}\\s*(?:\\(\\s*\\d+(?:[.,]\\d+)?\\s*\\)\\s*)?k\\s*v`, 'i'));
  if (kvPair) return normaliseVoltage(kvPair[0]);
  const voltPair = text.match(new RegExp(`${PAIR}\\s*v\\b`, 'i'));
  if (voltPair) return kvFromVolts(voltPair[1], voltPair[2]);
  // A known volt rating written without a unit, not part of a size such as "1x300/500".
  for (const m of text.matchAll(new RegExp(`(?<![\\dx×.,/])${PAIR}(?![\\d.,/])`, 'gi'))) {
    if (VOLT_RATINGS.has(`${Number(m[1])}/${Number(m[2])}`)) return kvFromVolts(m[1], m[2]);
  }
  return normaliseVoltage(text);
}

/** A voltage for people to read: "0.3/0.5 kV". Text that is no voltage pair is shown as written. */
export function cableVoltageLabel(raw: unknown): string {
  const kv = cableVoltageKv(raw);
  return kv ? `${kv} kV` : String(raw ?? '').trim();
}

export const CORE_PARAM_KEYS: readonly CableParamKey[] = ['conductor', 'cores', 'sizeMm2', 'voltage'];

export function paramLabel(key: CableParamKey): string {
  return CABLE_PARAM_FIELDS.find((f) => f.key === key)?.label ?? String(key);
}

/** "1,500" is fifteen hundred; "32,5" is thirty-two and a half. */
export function num(text: string): number {
  const t = String(text).trim();
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ''));
  return Number(t.replace(',', '.'));
}

function positive(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : num(String(value).trim().replace(/\s+/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Diameter, weight, length and tolerance as a design file or a BOQ states them. */
export interface CableFigures {
  outerDiameterMm?: number;
  approxWeightKgKm?: number;
  lengthMeters?: number;
  tolerancePercent?: number;
}

const NUMBER = '(\\d[\\d,]*(?:\\.\\d+)?)';

export function readCableFigures(raw: string): CableFigures {
  const text = ` ${String(raw || '').replace(/\s+/g, ' ')} `;
  const out: CableFigures = {};
  const dia =
    text.match(new RegExp(`(?:diameter|dia\\.?|\\bO\\.?D\\.?)[^0-9]{0,24}?${NUMBER}\\s*mm\\b`, 'i')) ||
    text.match(new RegExp(`${NUMBER}\\s*mm\\s*(?:O\\.?D\\b|diameter|dia\\b)`, 'i'));
  if (dia) out.outerDiameterMm = positive(dia[1]);
  const weight = text.match(new RegExp(`${NUMBER}\\s*kg\\s*/\\s*km\\b`, 'i'));
  if (weight) out.approxWeightKgKm = positive(weight[1]);
  const tolerance = text.match(/tolerance[^0-9]{0,12}?(\d+(?:[.,]\d+)?)\s*%/i);
  if (tolerance) out.tolerancePercent = positive(tolerance[1]);
  // A length: "1,500 m", "2 km", "Length: 750 m". "240 mm2" and "kg/km" are not lengths.
  const length = text.match(new RegExp(`(?<![/\\w.])${NUMBER}\\s*(km|kms|m|mtr|mtrs|meters?|metres?|lm)\\b(?!\\s*(?:m|2|²))`, 'i'));
  if (length) {
    const value = positive(length[1]);
    if (value) out.lengthMeters = /^km/i.test(length[2]) ? value * 1000 : value;
  }
  return out;
}

/** Every parameter one free-text description states. */
export function readCableParameters(text: string): CableParams {
  const parsed = parseCableRequest(text);
  const figures = readCableFigures(text);
  const out: CableParams = { ...parsed };
  const voltage = cableVoltageKv(text);
  if (voltage) out.voltage = voltage;
  if (figures.outerDiameterMm) out.outerDiameterMm = figures.outerDiameterMm;
  if (figures.approxWeightKgKm) out.approxWeightKgKm = figures.approxWeightKgKm;
  return out;
}

/* ------------------------------------------------------------------ */
/* One value per named field (a table column, a "Label: value" line). */
/* ------------------------------------------------------------------ */

export type CableFieldName = CableParamKey | 'description' | 'length' | 'quantity' | 'unit' | 'tolerance';

const FIELD_NAMES: Array<[RegExp, CableFieldName]> = [
  [/^(description|cable|cable description|item description|specification|cable type|type|size\s*&?\s*type|designation|material|item)$/i, 'description'],
  [/^(no\.?\s*of\s*)?cores?$|^core count$|^number of cores$/i, 'cores'],
  [/^(conductor\s*)?(size|cross[-\s]?section(al area)?|csa|nominal (cross[-\s]?)?section|mm2|mm²)(\s*\(.*\))?$/i, 'sizeMm2'],
  [/^conductor(\s*material)?$|^material of conductor$/i, 'conductor'],
  [/^insulation(\s*material)?$/i, 'insulation'],
  [/^armou?r(ing)?(\s*type)?$/i, 'armour'],
  [/^(outer\s*)?(sheath|jacket)(ing)?(\s*material)?$/i, 'sheath'],
  [/^(metallic\s*)?screen(\s*type)?$/i, 'screen'],
  [/^(rated\s*)?voltage(\s*\(.*\))?$|^uo\s*\/\s*u$/i, 'voltage'],
  [/^standard$|^specification standard$/i, 'standard'],
  [/^(sheath\s*)?colou?r$/i, 'colour'],
  [/(outer|overall|approx\.?)?\s*(diameter|o\.?d\.?)(\s*\(.*\))?$/i, 'outerDiameterMm'],
  [/^(approx\.?\s*)?(cable\s*)?(net\s*)?weight(\s*\(.*\))?$/i, 'approxWeightKgKm'],
  [/^(required\s*|total\s*)?length(\s*\(.*\))?$/i, 'length'],
  [/^(qty|quantity|qnty|req\.?\s*qty|required quantity)(\s*\(.*\))?$/i, 'quantity'],
  [/^(unit|uom|u\.?o\.?m\.?|units)$/i, 'unit'],
  [/^(length\s*)?tolerance(\s*\(.*\))?$/i, 'tolerance'],
];

/** The field a column header or a label names, if any. */
export function cableFieldOf(label: string): CableFieldName | null {
  const text = String(label || '').trim().replace(/[:：]$/, '').trim();
  if (!text || text.length > 60) return null;
  for (const [re, field] of FIELD_NAMES) if (re.test(text)) return field;
  return null;
}

/** A unit written in a header, e.g. "Length (km)" or "Qty (m)". */
export function headerUnit(label: string): 'M' | 'KM' | null {
  const m = String(label || '').match(/\(\s*(km|m|mtr|meters?|metres?)\s*\)/i);
  if (!m) return null;
  return /^km/i.test(m[1]) ? 'KM' : 'M';
}

/** Sets one named field from a cell or a "Label: value" line. Returns false when the value says nothing. */
export function applyCableField(params: CableParams, field: CableParamKey, rawValue: unknown): boolean {
  const value = String(rawValue ?? '').trim();
  if (!value || value === '-' || value === '—') return false;
  const word = ` ${value} `;
  switch (field) {
    case 'conductor': {
      const c = parseCableRequest(word).conductor ?? (/^\s*(cu|copper)\s*$/i.test(value) ? 'CU' : /^\s*(al|alu|aluminium|aluminum)\s*$/i.test(value) ? 'AL' : undefined);
      if (c) params.conductor = c;
      return Boolean(c);
    }
    case 'cores': {
      const n = positive(value.match(/\d+/)?.[0]);
      if (n) params.cores = n;
      return Boolean(n);
    }
    case 'sizeMm2': {
      const csa = parseCableRequest(word);
      if (csa.cores && csa.sizeMm2) {
        params.cores = params.cores ?? csa.cores;
        params.sizeMm2 = csa.sizeMm2;
        if (csa.screenMm2) params.screenMm2 = csa.screenMm2;
        return true;
      }
      const n = positive(value.match(/\d+(?:[.,]\d+)?/)?.[0]);
      if (n) params.sizeMm2 = n;
      return Boolean(n);
    }
    case 'insulation': {
      const v = firstMatch(word, INSULATIONS);
      if (v) params.insulation = v;
      return Boolean(v);
    }
    case 'armour': {
      const v = firstMatch(word, ARMOURS) ?? (/^\s*(none|no|unarmou?red)\s*$/i.test(value) ? 'NONE' : undefined);
      if (v) params.armour = v;
      return Boolean(v);
    }
    case 'sheath': {
      const v = firstMatch(word, SHEATHS);
      if (v) params.sheath = v;
      return Boolean(v);
    }
    case 'screen': {
      const v = firstMatch(word, SCREENS);
      if (v) params.screen = v;
      return Boolean(v);
    }
    case 'voltage': {
      const v = cableVoltageKv(/k\s*v|\/|v\b/i.test(value) ? value : `${value} kV`);
      if (v) params.voltage = v;
      return Boolean(v);
    }
    case 'standard': {
      const v = parseCableRequest(word).standard ?? value.toUpperCase().slice(0, 40);
      params.standard = v;
      return true;
    }
    case 'colour': {
      params.colour = value.toUpperCase().replace('GRAY', 'GREY').slice(0, 30);
      return true;
    }
    case 'outerDiameterMm':
    case 'approxWeightKgKm':
    case 'screenMm2': {
      const n = positive(value.match(/\d[\d,]*(?:\.\d+)?/)?.[0]);
      if (n) params[field] = n;
      return Boolean(n);
    }
    default:
      return false;
  }
}

/** A short construction description built from the parameters, e.g. "Cu / XLPE / SWA / PVC 0.6/1 kV 4x240 mm2". */
export function describeCableParams(p: CableParams): string {
  const layers = [p.conductor === 'CU' ? 'Cu' : p.conductor === 'AL' ? 'Al' : null, p.insulation, p.screen, p.armour && p.armour !== 'NONE' ? p.armour : null, p.sheath]
    .filter(Boolean)
    .join(' / ');
  const voltage = p.voltage ? cableVoltageLabel(p.voltage) : '';
  const csa = p.cores && p.sizeMm2 ? `${p.cores}x${p.sizeMm2}${p.screenMm2 ? `/${p.screenMm2}` : ''} mm2` : '';
  return [layers, voltage, csa, p.standard].filter(Boolean).join(' ').trim();
}

/** The parameters with only the keys that hold a value (stable for storage and comparison). */
export function cleanCableParams(input: unknown): CableParams {
  const out: CableParams = {};
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;
  for (const f of CABLE_PARAM_FIELDS) {
    const v = src[f.key];
    if (v === null || v === undefined || v === '') continue;
    if (f.kind === 'number') {
      const n = positive(v);
      if (n !== undefined) (out as Record<string, unknown>)[f.key] = n;
    } else {
      const text = String(v).trim().slice(0, 60);
      if (!text) continue;
      // Older saved parameters may hold a volt rating ("300/500"): keep every voltage in kV.
      if (f.key === 'voltage') (out as Record<string, unknown>)[f.key] = cableVoltageKv(text) ?? text;
      else (out as Record<string, unknown>)[f.key] = f.key === 'conductor' ? text.toUpperCase() : text;
    }
  }
  return out;
}

/**
 * Parameters from an attribute bag of any source (a VIP request's configurator selections, a Cable Master row,
 * a C2 attribute set). Keys are matched by name; the free-text description fills what the bag leaves out.
 */
export function cableParamsFromAttributes(bag: Record<string, unknown> | null | undefined, description?: string | null): CableParams {
  const fromText = readCableParameters(description || '');
  const out: CableParams = { ...fromText };
  if (!bag) return out;
  const aliases: Array<[CableParamKey, string[]]> = [
    ['conductor', ['conductor', 'conductorMaterial', 'conductor_material']],
    ['cores', ['cores', 'coreCount', 'numberOfCores']],
    ['sizeMm2', ['conductorSize', 'size', 'sizeMm2', 'crossSection', 'coresXSize']],
    ['voltage', ['voltage', 'ratedVoltage', 'voltageRating']],
    ['insulation', ['insulation', 'insulationMaterial']],
    ['armour', ['armour', 'armor', 'armourType']],
    ['sheath', ['sheath', 'sheathing', 'outerSheath', 'sheathMaterial']],
    ['screen', ['screen', 'screenType']],
    ['standard', ['standard']],
    ['colour', ['sheathColour', 'colour', 'color']],
    ['outerDiameterMm', ['outerDiameterMm', 'diameterMm', 'diameter', 'overallDiameter']],
    ['approxWeightKgKm', ['approxWeightKgKm', 'weightKgKm', 'weight']],
  ];
  for (const [key, names] of aliases) {
    for (const name of names) {
      if (bag[name] !== undefined && bag[name] !== null && bag[name] !== '' && typeof bag[name] !== 'object') {
        if (applyCableField(out, key, bag[name])) break;
      }
    }
  }
  return out;
}

/** True when nothing is known about the cable. */
export function isEmptyCableParams(p: CableParams): boolean {
  return Object.keys(cleanCableParams(p)).length === 0;
}
