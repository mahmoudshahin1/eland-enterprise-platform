/**
 * Nearest released cable to a new design (pure). Used by Technical Office "Approval & release" to show
 * the approver what differs from the closest cable already in the Cable Master.
 */

export const COMPARED_ATTRIBUTES = [
  ['voltage', 'Voltage'],
  ['standard', 'Standard'],
  ['cores', 'Cores'],
  ['conductor', 'Conductor'],
  ['conductorSize', 'Conductor size'],
  ['insulation', 'Insulation'],
  ['screen', 'Screen'],
  ['armour', 'Armour'],
  ['sheath', 'Outer sheath'],
  ['sheathColour', 'Sheath colour'],
] as const;

export type ComparedAttribute = (typeof COMPARED_ATTRIBUTES)[number][0];

export interface CableSpec {
  materialNumber: string;
  description: string;
  attributes: Partial<Record<ComparedAttribute, string | null>>;
  diameterMm: number | null;
  weightKgKm: number | null;
  /** Raw material codes of the BOM (any stage). */
  bomCodes: readonly string[];
}

export interface CompareRow {
  label: string;
  design: string;
  nearest: string;
  same: boolean;
}

/**
 * Construction words read from a Cable Master description such as
 * "Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 RMC IEC 60502-1". Imported master rows often leave the
 * attribute columns empty; the description is then the only source.
 */
export function attributesFromDescription(description: string): Partial<Record<ComparedAttribute, string>> {
  const d = description.toUpperCase();
  const out: Partial<Record<ComparedAttribute, string>> = {};
  const size = d.match(/(\d+)\s*[X×]\s*(\d+(?:[.,]\d+)?)(?:\s*\+\s*\d+(?:[.,]\d+)?)?/);
  if (size) {
    out.cores = size[1];
    out.conductorSize = size[0].replace(/\s+/g, '').replace('×', 'X').replace(/^\d+X/, '');
  }
  const volt = d.match(/\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?\s*KV/);
  if (volt) out.voltage = volt[0].replace(/\s+/g, '').replace('KV', ' kV');
  const std = d.match(/\b(IEC|BS|EN|VDE|SASO|ES)\s*[\d-]+(?:[-–]\d+)?/);
  if (std) out.standard = std[0];
  const head = d.split(/\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?\s*KV/)[0];
  const parts = head.split('/').map((x) => x.trim()).filter(Boolean);
  if (parts.length) {
    if (/^(CU|AL|COPPER|ALUMINIUM)/.test(parts[0])) out.conductor = parts[0].startsWith('A') ? 'Al' : 'Cu';
    const ins = parts.find((x) => /^(XLPE|PVC|EPR|HEPR|LSHF)$/.test(x));
    if (ins) out.insulation = ins;
    const arm = parts.find((x) => /^(SWA|STA|AWA|DSTA|SWB|ATA)$/.test(x));
    out.armour = arm || 'None';
    const scr = parts.find((x) => /^(CTS|CWS|CUS|CU TAPE|CU WIRE)/.test(x));
    if (scr) out.screen = scr;
    if (parts.length > 2) out.sheath = parts[parts.length - 1];
  }
  return out;
}

/** Column values first; empty columns are filled from the description. */
export function mergedAttributes(columns: Partial<Record<ComparedAttribute, string | null>>, description: string): Partial<Record<ComparedAttribute, string | null>> {
  const parsed = attributesFromDescription(description);
  const out: Partial<Record<ComparedAttribute, string | null>> = { ...parsed };
  for (const [k, v] of Object.entries(columns)) if (v && String(v).trim()) out[k as ComparedAttribute] = v;
  return out;
}

const norm = (v: string | null | undefined) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

/** Weighted similarity 0..1: attributes count 70 %, shared BOM raw materials 30 %. */
export function similarity(design: CableSpec, candidate: CableSpec): number {
  let present = 0;
  let equal = 0;
  for (const [key] of COMPARED_ATTRIBUTES) {
    const a = norm(design.attributes[key]);
    const b = norm(candidate.attributes[key]);
    if (!a && !b) continue;
    present += 1;
    if (a === b) equal += 1;
  }
  const attrScore = present ? equal / present : 0;
  const da = new Set(design.bomCodes.map(norm));
  const db = new Set(candidate.bomCodes.map(norm));
  const union = new Set([...da, ...db]);
  let shared = 0;
  da.forEach((c) => db.has(c) && (shared += 1));
  const bomScore = union.size ? shared / union.size : 0;
  return Math.round((attrScore * 0.7 + bomScore * 0.3) * 1000) / 1000;
}

/** Best candidate (highest similarity; ties by material number), or null when there is none. */
export function pickNearest(design: CableSpec, candidates: readonly CableSpec[]): { cable: CableSpec; score: number } | null {
  let best: { cable: CableSpec; score: number } | null = null;
  for (const c of candidates) {
    if (c.materialNumber === design.materialNumber) continue;
    const score = similarity(design, c);
    if (!best || score > best.score || (score === best.score && c.materialNumber < best.cable.materialNumber)) best = { cable: c, score };
  }
  return best;
}

const fmt = (n: number | null, unit: string) => (n == null || !Number.isFinite(n) ? '—' : `${Math.round(n * 100) / 100} ${unit}`);
const within = (a: number | null, b: number | null, tol: number) => a != null && b != null && Math.abs(a - b) <= Math.max(Math.abs(b) * tol, 0.01);

/** Row-by-row comparison shown to the approver. Diameter and weight count as the same within 2 %. */
export function compareRows(design: CableSpec, nearest: CableSpec): CompareRow[] {
  const rows: CompareRow[] = COMPARED_ATTRIBUTES.filter(([key]) => norm(design.attributes[key]) || norm(nearest.attributes[key])).map(([key, label]) => ({
    label,
    design: design.attributes[key] || '—',
    nearest: nearest.attributes[key] || '—',
    same: norm(design.attributes[key]) === norm(nearest.attributes[key]),
  }));
  rows.push({ label: 'Overall diameter', design: fmt(design.diameterMm, 'mm'), nearest: fmt(nearest.diameterMm, 'mm'), same: within(design.diameterMm, nearest.diameterMm, 0.02) });
  rows.push({ label: 'Weight', design: fmt(design.weightKgKm, 'kg/km'), nearest: fmt(nearest.weightKgKm, 'kg/km'), same: within(design.weightKgKm, nearest.weightKgKm, 0.02) });
  const onlyDesign = design.bomCodes.filter((c) => !nearest.bomCodes.map(norm).includes(norm(c)));
  const onlyNearest = nearest.bomCodes.filter((c) => !design.bomCodes.map(norm).includes(norm(c)));
  rows.push({
    label: 'BOM materials',
    design: onlyDesign.length ? `${design.bomCodes.length} (new: ${onlyDesign.join(', ')})` : String(design.bomCodes.length),
    nearest: onlyNearest.length ? `${nearest.bomCodes.length} (not used: ${onlyNearest.join(', ')})` : String(nearest.bomCodes.length),
    same: onlyDesign.length === 0 && onlyNearest.length === 0,
  });
  return rows;
}
