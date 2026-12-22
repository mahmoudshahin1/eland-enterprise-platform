import type { CertifiedStudySummary } from '../energyaCertifiedContainerStudyEngine';
import type { ArrangedContainer, ArrangedUnit, LoadUnit } from './containerStudyTypes';

/**
 * R13-8B: where units stand on a container floor, and whether a layout is allowed (pure).
 *
 * Positions are the unit's CENTRE in mm, as the certified engine gives them: xMm along the container from the front bulkhead,
 * yMm across it from the port side. A drum stands on its flange edge with its axis across the container, so along the container it
 * takes its flange diameter and across it its outer width; a pallet takes its footprint (length along, width across), turned 90
 * degrees when it is rotated. A unit with no size in the Drum Master or pallet setting takes the size the packing engine uses to
 * place it (its fallback); the missing size is listed by the plan evaluation either way.
 */

/** Touching walls or neighbours is allowed; this much (mm) is the rounding slack of whole-millimetre positions. */
export const GEOMETRY_TOLERANCE_MM = 1;

export interface Footprint {
  /** Along the container. */
  alongMm: number;
  /** Across the container. */
  acrossMm: number;
}

export interface FloorBox {
  length: number;
  width: number;
}

const known = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** The floor footprint of a unit, or null when not even a placing size exists. */
export function footprintOf(unit: LoadUnit, rotated = false): Footprint | null {
  const along = known(unit.lengthMm) ? unit.lengthMm : unit.fallback?.lengthMm;
  const across = known(unit.widthMm) ? unit.widthMm : unit.fallback?.widthMm;
  if (!known(along) || !known(across)) return null;
  return rotated && unit.kind === 'PALLET' ? { alongMm: across, acrossMm: along } : { alongMm: along, acrossMm: across };
}

export const hasPosition = (au: ArrangedUnit): boolean => typeof au.xMm === 'number' && Number.isFinite(au.xMm) && typeof au.yMm === 'number' && Number.isFinite(au.yMm);

export type LayoutState = 'NONE' | 'FULL' | 'PARTIAL';

/** Whether every unit on the floor of this container has a position, none has, or only some (not allowed). */
export function layoutState(c: ArrangedContainer): LayoutState {
  const floor = c.units.filter((u) => u.layer === 1);
  if (floor.length === 0) return 'NONE';
  const placed = floor.filter(hasPosition).length;
  return placed === 0 ? 'NONE' : placed === floor.length ? 'FULL' : 'PARTIAL';
}

export interface Rect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export function rectOf(au: ArrangedUnit, unit: LoadUnit): Rect | null {
  const fp = footprintOf(unit, au.rotated === true);
  if (!fp || !hasPosition(au)) return null;
  const x = au.xMm as number;
  const y = au.yMm as number;
  return { x0: x - fp.alongMm / 2, x1: x + fp.alongMm / 2, y0: y - fp.acrossMm / 2, y1: y + fp.acrossMm / 2 };
}

export function rectsOverlap(a: Rect, b: Rect, tolerance = GEOMETRY_TOLERANCE_MM): boolean {
  return a.x0 < b.x1 - tolerance && b.x0 < a.x1 - tolerance && a.y0 < b.y1 - tolerance && b.y0 < a.y1 - tolerance;
}

const word = (u: LoadUnit) => (u.kind === 'DRUM' ? `drum ${u.code}` : `pallet ${u.code}`);

export type WallSide = 'front' | 'door end' | 'port side' | 'starboard side';

/** The walls a rectangle goes through, in words. */
export function wallsHit(r: Rect, box: FloorBox, tolerance = GEOMETRY_TOLERANCE_MM): WallSide[] {
  const out: WallSide[] = [];
  if (r.x0 < -tolerance) out.push('front');
  if (r.x1 > box.length + tolerance) out.push('door end');
  if (r.y0 < -tolerance) out.push('port side');
  if (r.y1 > box.width + tolerance) out.push('starboard side');
  return out;
}

/**
 * Why this layout is not allowed: a unit through a wall, two units on the same floor space. Only units on layer 1 take floor space;
 * a unit on layer 2 stands over the drum under it. `label` names the container ("Container 2 (40HQ)").
 */
export function geometryViolations(label: string, box: FloorBox, floor: ReadonlyArray<{ au: ArrangedUnit; unit: LoadUnit }>): string[] {
  const out: string[] = [];
  const rects = floor.map((f) => ({ f, rect: rectOf(f.au, f.unit) }));
  for (const { f, rect } of rects) {
    if (!rect) {
      out.push(`${label}: ${word(f.unit)} has no size, so it cannot be placed.`);
      continue;
    }
    const walls = wallsHit(rect, box);
    if (walls.length) out.push(`${label}: ${word(f.unit)} goes through the ${walls.join(' and ')} wall.`);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      if (a.rect && b.rect && rectsOverlap(a.rect, b.rect)) out.push(`${label}: ${word(a.f.unit)} and ${word(b.f.unit)} are on the same floor space.`);
    }
  }
  return out;
}

/**
 * The first free spot for a footprint: from the front bulkhead along the container, then across, in steps (mm). Null when the
 * floor has no room left for it.
 */
export function firstFreeSpot(box: FloorBox, taken: readonly Rect[], fp: Footprint, step = 50): { xMm: number; yMm: number } | null {
  if (fp.alongMm > box.length + GEOMETRY_TOLERANCE_MM || fp.acrossMm > box.width + GEOMETRY_TOLERANCE_MM) return null;
  for (let x = fp.alongMm / 2; x <= box.length - fp.alongMm / 2 + GEOMETRY_TOLERANCE_MM; x += step) {
    for (let y = fp.acrossMm / 2; y <= box.width - fp.acrossMm / 2 + GEOMETRY_TOLERANCE_MM; y += step) {
      const r: Rect = { x0: x - fp.alongMm / 2, x1: x + fp.alongMm / 2, y0: y - fp.acrossMm / 2, y1: y + fp.acrossMm / 2 };
      if (!taken.some((t) => rectsOverlap(r, t))) return { xMm: Math.round(x), yMm: Math.round(y) };
    }
  }
  return null;
}

/**
 * Where the certified engine put each unit of its result (layer 1 only; a unit on layer 2 stands over its drum). Container index is
 * 0-based. The engine fixes each row's place along the container (xMm, the centre of the row) and which units share the row, and
 * lists them across the width in lane order; its own across-the-width centres are lane marks that can overlap a neighbour by a few
 * centimetres, so the across positions are worked out again here: the row's units side by side, in lane order, with the leftover
 * width shared equally between them and the walls. Nothing is added or removed: the same units, the same rows.
 */
export function layoutFromSummary(summary: CertifiedStudySummary): Map<string, { containerIndex: number; xMm: number; yMm: number }> {
  const out = new Map<string, { containerIndex: number; xMm: number; yMm: number }>();
  summary.containers.forEach((c, containerIndex) => {
    const rows = new Map<number, typeof c.placedDrums>();
    for (const d of c.placedDrums) {
      if (d.isSecondLayer) continue;
      rows.set(d.rowIdx, [...(rows.get(d.rowIdx) ?? []), d]);
    }
    for (const members of rows.values()) {
      const ordered = [...members].sort((a, b) => a.lineIdx - b.lineIdx);
      const total = ordered.reduce((sum, d) => sum + d.widthMm, 0);
      const gap = Math.max(0, (c.internalWidthMm - total) / (ordered.length + 1));
      let cursor = gap;
      for (const d of ordered) {
        out.set(d.drumId, { containerIndex, xMm: d.xMm, yMm: cursor + d.widthMm / 2 });
        cursor += d.widthMm + gap;
      }
    }
  });
  return out;
}
