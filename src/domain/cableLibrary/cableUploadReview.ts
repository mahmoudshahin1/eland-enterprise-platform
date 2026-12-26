/**
 * The cables read from C2 files on a quotation, as the engineer reviews them (pure): what differs from the Cable Master and from the line that
 * has the cable already, and which item of the attached list each is for. Nothing here is a choice: the engineer sees it and confirms.
 */
import { readCableParameters, type CableParams } from './cableParameters';
import { sameBomQuantity } from './cableImport';

export interface BomLineLike {
  code: string;
  quantity: number;
  uom: string;
}

export interface BomDifference {
  added: BomLineLike[];
  removed: BomLineLike[];
  changed: Array<{ code: string; uom: string; from: number; to: number }>;
}

/** The lines of one BOM by material and unit; a material in several stages counts once, with its total. */
function totals(lines: readonly BomLineLike[]): Map<string, BomLineLike> {
  const out = new Map<string, BomLineLike>();
  for (const l of lines) {
    const uom = String(l.uom).trim().toLowerCase();
    const key = `${l.code.trim().toUpperCase()}|${uom}`;
    out.set(key, { code: out.get(key)?.code ?? l.code.trim(), uom, quantity: Number(((out.get(key)?.quantity ?? 0) + Number(l.quantity)).toFixed(6)) });
  }
  return out;
}

export function bomDifference(master: readonly BomLineLike[], file: readonly BomLineLike[]): BomDifference {
  const before = totals(master);
  const after = totals(file);
  return {
    added: [...after].filter(([k]) => !before.has(k)).map(([, l]) => l),
    removed: [...before].filter(([k]) => !after.has(k)).map(([, l]) => l),
    changed: [...after].flatMap(([k, l]) => {
      const was = before.get(k);
      return was && !sameBomQuantity(was.quantity, was.uom, l.quantity, l.uom) ? [{ code: l.code, uom: l.uom, from: was.quantity, to: l.quantity }] : [];
    }),
  };
}

export const isSameBom = (d: BomDifference): boolean => d.added.length + d.removed.length + d.changed.length === 0;

/** A cable's BOM and figures. An empty BOM or a missing figure states nothing, so it differs from nothing. */
export interface CableDesign {
  bom: readonly BomLineLike[];
  weightKgKm: number | null;
  diameterMm: number | null;
}

export interface DesignDifference extends BomDifference {
  weight: { from: number; to: number } | null;
  diameter: { from: number; to: number } | null;
}

const figure = (from: number | null, to: number | null) => (to && from && from > 0 && Math.abs(from - to) > 1e-6 ? { from, to } : null);

/** What the second design says differently from the first; null when nothing. */
export function designDifference(from: CableDesign, to: CableDesign): DesignDifference | null {
  const bom = to.bom.length ? bomDifference(from.bom, to.bom) : { added: [], removed: [], changed: [] };
  const weight = figure(from.weightKgKm, to.weightKgKm);
  const diameter = figure(from.diameterMm, to.diameterMm);
  return isSameBom(bom) && !weight && !diameter ? null : { ...bom, weight, diameter };
}

/** The line a cable that is on the quotation already updates unless the engineer chooses otherwise: the only one with its number. */
export const lineToUpdate = <T extends { lineId: string }>(lines: readonly T[]): T | null => (lines.length === 1 ? lines[0] : null);

/** Said when a cable is sent without a choice although it is on the quotation: it is never doubled in silence. */
export const alreadyOnLineMessage = (materialNumber: string, lineNumbers: readonly number[]): string =>
  `Cable ${materialNumber} is already on line ${lineNumbers.join(' and line ')}. Choose the line to update, or add it as a new line.`;

export interface SalesItem {
  id: string;
  text: string;
  materialNumber: string | null;
  params: CableParams;
}

const COMPARED = ['conductor', 'voltage', 'insulation', 'armour'] as const;
const said = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');

/** Same cores and size, and nothing else stated differently on both sides. */
function fits(cable: CableParams, item: CableParams): boolean {
  if (!cable.cores || !cable.sizeMm2 || cable.cores !== item.cores || cable.sizeMm2 !== item.sizeMm2) return false;
  return COMPARED.every((k) => !said(cable[k]) || !said(item[k]) || said(cable[k]) === said(item[k]));
}

/**
 * The item of the Sales list each cable is for, by material number: the item that names the number, else the only item left that fits the
 * description (and that fits no other cable). A doubt gives none, and the engineer chooses. Each item is suggested once.
 */
export function suggestSalesItems(cables: ReadonlyArray<{ materialNumber: string; description: string | null }>, items: readonly SalesItem[]): Map<string, string> {
  const out = new Map<string, string>();
  const free = new Map(items.map((i) => [i.id, i]));
  for (const c of cables) {
    const naming = [...free.values()].filter((i) => i.materialNumber?.trim() === c.materialNumber || i.text.includes(c.materialNumber));
    if (naming.length !== 1) continue;
    out.set(c.materialNumber, naming[0].id);
    free.delete(naming[0].id);
  }
  const rest = cables.filter((c) => !out.has(c.materialNumber) && c.description).map((c) => ({ no: c.materialNumber, params: readCableParameters(c.description!) as CableParams }));
  for (const c of rest) {
    const fitting = [...free.values()].filter((i) => fits(c.params, i.params));
    if (fitting.length !== 1 || rest.filter((o) => fits(o.params, fitting[0].params)).length !== 1) continue;
    out.set(c.no, fitting[0].id);
  }
  return out;
}
