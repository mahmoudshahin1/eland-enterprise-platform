/**
 * Evidence for comparing a new design with a released cable (pure). Used by Technical Office "Approval & release" and by the DesignBom
 * suggestions to show what differs, row by row. R13-9: the SCORE is not worked out here any more; it is the cable library's parameter
 * score (`compareCableParams`), the same number Rematch and the intake give for the same pair.
 */
import { cableVoltageLabel, type CableParams } from './cableLibrary/cableParameters';
import { compareCableParams } from './cableLibrary/cableRematch';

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
  /** What the evidence rows show. Built from `params` (one parser), never read from the description a second time. */
  attributes: Partial<Record<ComparedAttribute, string | null>>;
  /** The cable's parameters as the cable library compares them: the score is worked out from these. */
  params: CableParams;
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

/** The evidence rows' words for a cable's parameters (the parameters come from the library's one parser and the cable's own columns). */
export function attributesOfParams(p: CableParams): Partial<Record<ComparedAttribute, string>> {
  const out: Partial<Record<ComparedAttribute, string>> = {};
  if (p.conductor) out.conductor = p.conductor === 'CU' ? 'Cu' : 'Al';
  if (p.cores) out.cores = String(p.cores);
  if (p.sizeMm2) out.conductorSize = String(p.sizeMm2);
  if (p.voltage) out.voltage = cableVoltageLabel(p.voltage);
  if (p.standard) out.standard = p.standard;
  if (p.insulation) out.insulation = p.insulation;
  if (p.screen) out.screen = p.screen;
  if (p.armour) out.armour = p.armour === 'NONE' ? 'None' : p.armour;
  if (p.sheath) out.sheath = p.sheath;
  if (p.colour) out.sheathColour = p.colour;
  return out;
}

const positive = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** A cable spec from its parameters: the diameter and weight count in the score (library weights) and show in the evidence rows. */
export function cableSpecOf(input: { materialNumber: string; description: string; params: CableParams; diameterMm?: number | null; weightKgKm?: number | null; bomCodes?: readonly string[] }): CableSpec {
  const diameterMm = positive(input.diameterMm) ?? positive(input.params.outerDiameterMm);
  const weightKgKm = positive(input.weightKgKm) ?? positive(input.params.approxWeightKgKm);
  const params: CableParams = { ...input.params, ...(diameterMm ? { outerDiameterMm: diameterMm } : {}), ...(weightKgKm ? { approxWeightKgKm: weightKgKm } : {}) };
  return {
    materialNumber: input.materialNumber,
    description: input.description,
    attributes: attributesOfParams(params),
    params,
    diameterMm,
    weightKgKm,
    bomCodes: [...new Set((input.bomCodes ?? []).map((c) => String(c).trim()).filter(Boolean))],
  };
}

const norm = (v: string | null | undefined) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

/**
 * How many of the BOM's raw materials the two cables share, 0 to 100, or null when either BOM is unknown. R13-9: an extra signal that is
 * shown apart from the match score (the score is the cable library's parameter score) and is never blended into it.
 */
export function bomOverlapPercent(design: CableSpec, candidate: CableSpec): number | null {
  const da = new Set(design.bomCodes.map(norm));
  const db = new Set(candidate.bomCodes.map(norm));
  if (da.size === 0 || db.size === 0) return null;
  const union = new Set([...da, ...db]);
  let shared = 0;
  da.forEach((c) => db.has(c) && (shared += 1));
  return Math.round((100 * shared) / union.size);
}

/**
 * The closest of the candidates to a design, by the cable library's parameter score (the same number Rematch gives): a matching core first,
 * then the higher score; equal scores go to the one sharing more BOM materials, then to the lower material number. The design itself is
 * never its own nearest. Null when there is no other cable.
 */
export function closestCable(design: CableSpec, candidates: readonly CableSpec[]): { cable: CableSpec; score: number; coreMatch: boolean; bomOverlapPercent: number | null } | null {
  const scored = candidates
    .filter((c) => c.materialNumber !== design.materialNumber)
    .map((cable) => {
      const cmp = compareCableParams(design.params, cable.params);
      return { cable, score: cmp.matchPercent / 100, coreMatch: cmp.coreMatch, bomOverlapPercent: bomOverlapPercent(design, cable) };
    })
    .sort((x, y) => Number(y.coreMatch) - Number(x.coreMatch) || y.score - x.score || (y.bomOverlapPercent ?? -1) - (x.bomOverlapPercent ?? -1) || x.cable.materialNumber.localeCompare(y.cable.materialNumber));
  return scored[0] ?? null;
}

const fmt = (n: number | null, unit: string) => (n == null || !Number.isFinite(n) ? '—' : `${Math.round(n * 100) / 100} ${unit}`);
const within = (a: number | null, b: number | null, tol: number) => a != null && b != null && Math.abs(a - b) <= Math.max(Math.abs(b) * tol, 0.01);

/** The one row of the comparison that names raw materials (left out for a reader without the BOM: bomAccess.ts). */
export const BOM_ROW_LABEL = 'BOM materials';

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
    label: BOM_ROW_LABEL,
    design: onlyDesign.length ? `${design.bomCodes.length} (new: ${onlyDesign.join(', ')})` : String(design.bomCodes.length),
    nearest: onlyNearest.length ? `${nearest.bomCodes.length} (not used: ${onlyNearest.join(', ')})` : String(nearest.bomCodes.length),
    same: onlyDesign.length === 0 && onlyNearest.length === 0,
  });
  return rows;
}
