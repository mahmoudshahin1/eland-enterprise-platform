import { PACKING_ALARM, type PackingAlarm, packingAlarm } from './packingAlarms';
import type { PackingCable, PackingRule } from './packingTypes';

/**
 * R13-7A: which packing rules fit a cable.
 *
 * The building wire sheet has three tables. For a cable of the sheet's constructions (CU/PVC/PVC or CU/XLPE/PVC,
 * no screen, no armour):
 *   - single core  -> table 3,
 *   - 2 to 4 cores -> table 2.
 * Any other single-core BUILDING WIRE (not screened, not armoured) uses table 1. A screened or armoured single core, and any other
 * multi-core cable, has no sheet rule (the sheet does not name them): the alarm "No packing rule for this cable size", the engineer chooses.
 * A cable whose conductor or insulation is not known gets no sheet rule and an alarm; the engineer chooses by hand.
 * Rules an authorised user added (no source table) match by size label, or by conductor-size and diameter range.
 */

export type ConstructionClass = 'SHEET_COMMON' | 'OTHER' | 'UNKNOWN';

/** The two constructions the sheet's tables 2 and 3 are written for. */
const SHEET_COMMON_CONSTRUCTIONS: ReadonlySet<string> = new Set(['CU/PVC/PVC', 'CU/XLPE/PVC']);

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isBlankOrNone(value: unknown): boolean {
  const v = clean(value).toLowerCase();
  return v === '' || v === 'none' || v === 'unscreened' || v === 'unarmoured' || v === 'unarmored' || v === 'no screen' || v === 'no armour';
}

function canonicalConductor(value: unknown): string | null {
  const v = clean(value).toLowerCase();
  if (!v) return null;
  if (v === 'cu' || v === 'copper') return 'CU';
  if (v === 'al' || v.startsWith('alumin')) return 'AL';
  return v.toUpperCase();
}

/** The number in a cores or size cell ("1", "2.5", "4C", "2.5 mm2"), as text without a trailing zero; null when none. */
function leadingNumber(value: unknown): string | null {
  const m = clean(value).match(/^(\d+(?:\.\d+)?)/);
  return m ? String(Number(m[1])) : null;
}

export function coresOf(cable: PackingCable): number | null {
  const n = leadingNumber(cable.cores);
  return n === null ? null : Number(n);
}

/** "1x2.5": cores x conductor size, the way the sheet writes a size. Null when either is not known. */
export function cableSizeLabel(cable: PackingCable): string | null {
  const cores = leadingNumber(cable.cores);
  const size = leadingNumber(cable.conductorSize);
  return cores !== null && size !== null ? `${cores}x${size}` : null;
}

/**
 * "CU/PVC/PVC": conductor / insulation / sheath. A blank sheath means the description states none (an unsheathed
 * single core: "CU/PVC"); null when the conductor or the insulation is not known.
 */
export function cableConstructionLabel(cable: PackingCable): string | null {
  const conductor = canonicalConductor(cable.conductor);
  const insulation = clean(cable.insulation).toUpperCase();
  const sheath = clean(cable.sheath).toUpperCase();
  if (!conductor || !insulation) return null;
  return sheath && !isBlankOrNone(sheath) ? `${conductor}/${insulation}/${sheath}` : `${conductor}/${insulation}`;
}

export function constructionClass(cable: PackingCable): ConstructionClass {
  const label = cableConstructionLabel(cable);
  if (!label || coresOf(cable) === null) return 'UNKNOWN';
  const bare = isBlankOrNone(cable.screen) && isBlankOrNone(cable.armour);
  return bare && SHEET_COMMON_CONSTRUCTIONS.has(label) ? 'SHEET_COMMON' : 'OTHER';
}

export function ruleIsValidAt(rule: Pick<PackingRule, 'validFrom' | 'validTo'>, at: Date): boolean {
  const from = Date.parse(rule.validFrom);
  if (Number.isFinite(from) && from > at.getTime()) return false;
  if (rule.validTo) {
    const to = Date.parse(rule.validTo);
    if (Number.isFinite(to) && to <= at.getTime()) return false;
  }
  return true;
}

function inRange(value: number | null | undefined, min: number | null, max: number | null): boolean {
  if (min === null && max === null) return true;
  if (value === null || value === undefined || !Number.isFinite(value)) return false;
  return (min === null || value >= min) && (max === null || value <= max);
}

function userRuleFits(rule: PackingRule, cable: PackingCable, sizeLabel: string | null, construction: string | null): boolean {
  if (rule.family && clean(rule.family).toLowerCase() !== clean(cable.family).toLowerCase()) return false;
  if (rule.construction && clean(rule.construction).toUpperCase() !== (construction ?? '')) return false;
  if (rule.sizeLabel && rule.sizeLabel !== sizeLabel) return false;
  const size = Number(leadingNumber(cable.conductorSize));
  if (!inRange(Number.isFinite(size) ? size : null, rule.minConductorSizeMm2, rule.maxConductorSizeMm2)) return false;
  if (!inRange(cable.diameterMm ?? null, rule.minDiameterMm, rule.maxDiameterMm)) return false;
  return Boolean(rule.sizeLabel || rule.family || rule.construction || rule.minConductorSizeMm2 !== null || rule.maxConductorSizeMm2 !== null || rule.minDiameterMm !== null || rule.maxDiameterMm !== null);
}

export interface PackingRuleMatch {
  /** The rules that fit, in sheet order (the first of equal piece lengths wins in the distribution). */
  rules: PackingRule[];
  alarms: PackingAlarm[];
}

export function matchPackingRules(rules: readonly PackingRule[], cable: PackingCable, at: Date = new Date()): PackingRuleMatch {
  const alarms: PackingAlarm[] = [];
  const valid = rules.filter((r) => ruleIsValidAt(r, at)).sort((a, b) => a.sequence - b.sequence);
  const sizeLabel = cableSizeLabel(cable);
  const construction = cableConstructionLabel(cable);
  const klass = constructionClass(cable);
  const cores = coresOf(cable);
  const matched: PackingRule[] = [];

  // Rules an authorised user added: by size label or by range.
  for (const rule of valid.filter((r) => r.sourceTable === null)) {
    if (userRuleFits(rule, cable, sizeLabel, construction)) matched.push(rule);
  }

  // The building wire sheet: the table follows the construction.
  const sheetRules = valid.filter((r) => r.sourceTable !== null);
  if (sheetRules.length) {
    if (klass === 'UNKNOWN') {
      // A size the sheet does not list has no rule whatever the construction; only a listed size needs the construction.
      const sizeOnSheet = sizeLabel !== null && sheetRules.some((r) => r.sizeLabel === sizeLabel);
      if (matched.length === 0 && sizeOnSheet) alarms.push(packingAlarm(PACKING_ALARM.CONSTRUCTION_UNKNOWN));
    } else if (sizeLabel !== null && cores !== null) {
      // Table 3: a single core of CU/PVC/PVC or CU/XLPE/PVC. Table 1: any other single-core BUILDING WIRE. A screened or armoured single
      // core is not building wire: the sheet does not name it, so it gets no sheet rule and the alarm, and the engineer chooses by hand.
      const screenedOrArmoured = !isBlankOrNone(cable.screen) || !isBlankOrNone(cable.armour);
      const table = cores === 1 ? (klass === 'SHEET_COMMON' ? 3 : screenedOrArmoured ? null : 1) : klass === 'SHEET_COMMON' ? 2 : null;
      if (table !== null) matched.push(...sheetRules.filter((r) => r.sourceTable === table && r.sizeLabel === sizeLabel));
    }
  }

  matched.sort((a, b) => a.sequence - b.sequence);
  if (matched.length === 0 && !alarms.some((a) => a.code === PACKING_ALARM.CONSTRUCTION_UNKNOWN)) alarms.push(packingAlarm(PACKING_ALARM.NO_RULE));
  return { rules: matched, alarms };
}
