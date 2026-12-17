/**
 * Rematch and cable history (pure).
 *
 * Rematch compares one cable's parameters with every cable of the library (the Cable Master, the C2 design
 * BOM library, cables of earlier quotations and earlier VIP requests) and gives each a match % and the list
 * of parameters that differ. The % is the weighted share of the parameters the request states that the
 * candidate meets; the core construction (conductor, cores, size, voltage) weighs most. A parameter the
 * candidate does not state earns nothing and is listed as unknown, never as a difference.
 *
 * History lists the earlier requests for the same cable family (same material number, or the same conductor,
 * cores and voltage, any size), whether each was identical and which parameters differed each time.
 */
import { CABLE_PARAM_FIELDS, CORE_PARAM_KEYS, cableVoltageKv, cableVoltageLabel, type CableParamKey, type CableParams } from './cableParameters';

/** Where a library cable comes from. A future live C2 feed adds rows of kind C2_LIBRARY. */
export type CableLibrarySourceKind = 'CABLE_MASTER' | 'C2_LIBRARY' | 'QUOTATION' | 'VIP_REQUEST';

export const CABLE_SOURCE_LABEL: Record<CableLibrarySourceKind, string> = {
  CABLE_MASTER: 'Cable Master',
  C2_LIBRARY: 'C2 library',
  QUOTATION: 'Earlier quotation',
  VIP_REQUEST: 'Earlier VIP request',
};

export interface LibraryCable {
  source: CableLibrarySourceKind;
  /** Unique within its source: material number, design BOM id, quotation line id or request id. */
  id: string;
  materialNumber: string | null;
  description: string;
  params: CableParams;
  customerName?: string | null;
  /** Quotation number, request number or C2 batch, shown to the engineer. */
  reference?: string | null;
  /** Quotation id or request id, to open it. */
  referenceId?: string | null;
  at?: string | null;
  status?: string | null;
}

export interface ParamDifference {
  key: CableParamKey;
  label: string;
  requested: string;
  candidate: string;
}

export interface RematchCandidate extends LibraryCable {
  matchPercent: number;
  /** Every stated parameter met, the core included. */
  exact: boolean;
  coreMatch: boolean;
  matched: string[];
  differences: ParamDifference[];
  unknown: string[];
}

const NUMERIC_TOLERANCE: Partial<Record<CableParamKey, number>> = { outerDiameterMm: 0.05, approxWeightKgKm: 0.05 };

export function formatParamValue(key: CableParamKey, value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  const field = CABLE_PARAM_FIELDS.find((f) => f.key === key);
  if (key === 'conductor') return value === 'CU' ? 'Copper' : value === 'AL' ? 'Aluminium' : String(value);
  if (key === 'armour' && value === 'NONE') return 'Unarmoured';
  if (key === 'voltage') return cableVoltageLabel(value);
  return field?.unit ? `${value} ${field.unit}` : String(value);
}

function sameValue(key: CableParamKey, a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    const tol = NUMERIC_TOLERANCE[key];
    if (tol) return Math.abs(a - b) <= Math.max(a, b) * tol;
    return Math.abs(a - b) < 1e-6;
  }
  if (key === 'voltage') {
    // Both sides in kV, so "300/500 V", "450/750" and "0.3/0.5 kV" compare by value.
    const kv = (v: unknown) => cableVoltageKv(v) ?? String(v).replace(/\s+/g, '').toUpperCase().replace(/K?V$/, '');
    return kv(a) === kv(b);
  }
  const norm = (v: unknown) => String(v).replace(/\s+/g, '').toUpperCase().replace(/KV$/, '');
  return norm(a) === norm(b);
}

/** One request against one candidate. */
export function compareCableParams(requested: CableParams, candidate: CableParams) {
  let stated = 0;
  let earned = 0;
  let coreMatch = true;
  const matched: string[] = [];
  const differences: ParamDifference[] = [];
  const unknown: string[] = [];
  for (const field of CABLE_PARAM_FIELDS) {
    const r = requested[field.key];
    if (r === undefined || r === null || r === '') continue;
    stated += field.weight;
    const c = candidate[field.key];
    const core = CORE_PARAM_KEYS.includes(field.key);
    if (c === undefined || c === null || c === '') {
      unknown.push(field.label);
      if (core) coreMatch = false;
      continue;
    }
    if (sameValue(field.key, r, c)) {
      earned += field.weight;
      matched.push(field.label);
    } else {
      differences.push({ key: field.key, label: field.label, requested: formatParamValue(field.key, r), candidate: formatParamValue(field.key, c) });
      if (core) coreMatch = false;
    }
  }
  // Without the core stated there is nothing to rely on: it cannot be exact.
  const coreStated = CORE_PARAM_KEYS.filter((k) => requested[k] !== undefined).length;
  if (coreStated < 3) coreMatch = false;
  const matchPercent = stated === 0 ? 0 : Math.round((100 * earned) / stated);
  return { matchPercent, coreMatch, exact: coreMatch && differences.length === 0 && unknown.length === 0, matched, differences, unknown };
}

/** Ranks the library for one request: exact first, then core matches, then by match %. */
export function rankCableCandidates(
  requested: CableParams,
  library: readonly LibraryCable[],
  opts: { limit?: number; minPercent?: number } = {}
): RematchCandidate[] {
  const limit = opts.limit ?? 8;
  const minPercent = opts.minPercent ?? 1;
  const seen = new Set<string>();
  return library
    .map((cable) => ({ ...cable, ...compareCableParams(requested, cable.params) }))
    .filter((c) => c.matchPercent >= minPercent)
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        Number(b.coreMatch) - Number(a.coreMatch) ||
        b.matchPercent - a.matchPercent ||
        a.differences.length - b.differences.length ||
        SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source]
    )
    .filter((c) => {
      // One row per cable and source (the same released cable may be quoted many times).
      const key = `${c.source}|${c.materialNumber ?? c.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

const SOURCE_ORDER: Record<CableLibrarySourceKind, number> = { CABLE_MASTER: 0, C2_LIBRARY: 1, QUOTATION: 2, VIP_REQUEST: 3 };

/* ------------------------------ history ------------------------------ */

export interface CableHistoryItem extends LibraryCable {
  identical: boolean;
  differences: ParamDifference[];
}

export interface CableHistory {
  /** How many earlier quotations and VIP requests asked for this cable. */
  timesSeen: number;
  identicalCount: number;
  differentCount: number;
  quotationCount: number;
  vipRequestCount: number;
  customers: Array<{ name: string; count: number }>;
  items: CableHistoryItem[];
}

/**
 * Same cable family: the same material number, or the same conductor, cores and voltage (when both state
 * them) with any size. Parameters are compared even when the two cables carry different material numbers, so
 * a 16 mm² request lists the earlier 25 mm² one and a PVC Cable Master line lists its LSHF sibling; whether
 * it was identical or which parameters changed is in the history item.
 */
export function isSameCable(target: { materialNumber?: string | null; params: CableParams }, other: { materialNumber?: string | null; params: CableParams }): boolean {
  if (target.materialNumber && other.materialNumber && target.materialNumber === other.materialNumber) return true;
  const a = target.params;
  const b = other.params;
  // A cable is only known well enough to compare when both state their cores and size.
  if (!a.cores || !a.sizeMm2 || !b.cores || !b.sizeMm2) return false;
  if (a.cores !== b.cores) return false;
  if (a.conductor && b.conductor && a.conductor !== b.conductor) return false;
  if (a.voltage && b.voltage && !sameValue('voltage', a.voltage, b.voltage)) return false;
  return true;
}

/** Differences between two requests, on the parameters both state. */
export function differencesBetween(a: CableParams, b: CableParams): ParamDifference[] {
  const out: ParamDifference[] = [];
  for (const field of CABLE_PARAM_FIELDS) {
    const x = a[field.key];
    const y = b[field.key];
    if (x === undefined || y === undefined || x === null || y === null) continue;
    if (!sameValue(field.key, x, y)) out.push({ key: field.key, label: field.label, requested: formatParamValue(field.key, x), candidate: formatParamValue(field.key, y) });
  }
  return out;
}

export function buildCableHistory(
  target: { materialNumber?: string | null; params: CableParams },
  occurrences: readonly LibraryCable[],
  opts: { limit?: number } = {}
): CableHistory {
  const items: CableHistoryItem[] = occurrences
    .filter((o) => (o.source === 'QUOTATION' || o.source === 'VIP_REQUEST') && isSameCable(target, o))
    .map((o) => {
      const differences = differencesBetween(target.params, o.params);
      // Two different material numbers are two different cables, even when the parameters read the same.
      const otherMaterial = Boolean(target.materialNumber && o.materialNumber && target.materialNumber !== o.materialNumber);
      return { ...o, identical: differences.length === 0 && !otherMaterial, differences };
    })
    // Identical first, then the closest siblings, newest first within each.
    .sort((a, b) => Number(b.identical) - Number(a.identical) || a.differences.length - b.differences.length || String(b.at ?? '').localeCompare(String(a.at ?? '')));
  const byCustomer = new Map<string, number>();
  for (const item of items) {
    const name = (item.customerName || 'Unknown customer').trim();
    byCustomer.set(name, (byCustomer.get(name) ?? 0) + 1);
  }
  return {
    timesSeen: items.length,
    identicalCount: items.filter((i) => i.identical).length,
    differentCount: items.filter((i) => !i.identical).length,
    quotationCount: items.filter((i) => i.source === 'QUOTATION').length,
    vipRequestCount: items.filter((i) => i.source === 'VIP_REQUEST').length,
    customers: [...byCustomer.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    items: items.slice(0, opts.limit ?? 25),
  };
}
