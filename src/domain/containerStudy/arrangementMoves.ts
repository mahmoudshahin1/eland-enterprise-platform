import { firstFreeSpot, footprintOf, geometryViolations, hasPosition, rectOf, type FloorBox, type Rect } from './arrangementGeometry';
import { evaluateArrangement } from './containerPlanEvaluation';
import type { ArrangedContainer, ArrangedUnit, Arrangement, ContainerSpecs, LoadUnit } from './containerStudyTypes';
import type { ContainerTypeCode } from '../stackingSafety/safetyTypes';

/**
 * R13-8B: the moves an engineer can make on an arrangement, one function each (pure). A move either gives the new arrangement or
 * refuses with the reason in words; nothing is changed in place. The same functions are used by the screen (to snap a refused move
 * back) and are the rules the server checks again on save: walls and floor space here, and payload, stacking and size by
 * `checkArrangementMove` (which runs the one plan evaluation).
 *
 * A move never invents a value: it uses the sizes and weights the units carry. A drum stands on its flange edge with its axis across
 * the container and is not turned; a pallet can be turned 90 degrees. Two layers at most; only a drum goes on a drum.
 */

export type MoveResult = { ok: true; arrangement: Arrangement; reason?: undefined } | { ok: false; reason: string; arrangement?: undefined };

const word = (u: LoadUnit) => (u.kind === 'DRUM' ? `drum ${u.code}` : `pallet ${u.code}`);
const refuse = (reason: string): MoveResult => ({ ok: false, reason });
const round = (n: number) => Math.round(n);

/** The floor box of each container of the arrangement (null when the type has no usable specification). */
export type FloorBoxes = ReadonlyArray<FloorBox | null>;

/** The inside length and width of each container type (what the screen is sent; null = the type has no usable specification). */
export type ContainerFloorByType = Partial<Record<ContainerTypeCode, { lengthMm: number | null; widthMm: number | null } | null>>;

export function floorBoxesFor(arr: Arrangement, floors: ContainerFloorByType): FloorBoxes {
  return arr.containers.map((c) => {
    const f = floors[c.typeCode];
    return f && typeof f.lengthMm === 'number' && typeof f.widthMm === 'number' && f.lengthMm > 0 && f.widthMm > 0 ? { length: f.lengthMm, width: f.widthMm } : null;
  });
}

interface Located {
  containerIndex: number;
  au: ArrangedUnit;
}

function locate(arr: Arrangement, unitId: string): Located | null {
  for (let i = 0; i < arr.containers.length; i++) {
    const au = arr.containers[i].units.find((u) => u.unitId === unitId);
    if (au) return { containerIndex: i, au };
  }
  return null;
}

const clone = (arr: Arrangement): Arrangement => ({ stuffing: arr.stuffing, containers: arr.containers.map((c) => ({ typeCode: c.typeCode, units: c.units.map((u) => ({ ...u })) })) });

/** The unit taken out of the arrangement together with the drum that rides on it: the unit, and the rider or null. */
function lift(arr: Arrangement, unitId: string): { next: Arrangement; unit: ArrangedUnit; rider: ArrangedUnit | null } | null {
  const at = locate(arr, unitId);
  if (!at) return null;
  const next = clone(arr);
  const c = next.containers[at.containerIndex];
  const unit = c.units.find((u) => u.unitId === unitId) as ArrangedUnit;
  const rider = c.units.find((u) => u.layer === 2 && u.onUnitId === unitId) ?? null;
  c.units = c.units.filter((u) => u !== unit && u !== rider);
  return { next, unit, rider };
}

function floorOf(c: ArrangedContainer, byId: Map<string, LoadUnit>, except?: string): Array<{ au: ArrangedUnit; unit: LoadUnit }> {
  return c.units
    .filter((u) => u.layer === 1 && u.unitId !== except)
    .map((au) => ({ au, unit: byId.get(au.unitId) as LoadUnit }))
    .filter((x) => x.unit);
}

/** Gives every unit on a floor the position the certified engine put it at (the start of editing a calculated plan by hand). */
export function withLayout(arr: Arrangement, layout: ReadonlyMap<string, { containerIndex: number; xMm: number; yMm: number }>): Arrangement {
  const next = clone(arr);
  next.containers.forEach((c, i) => {
    for (const u of c.units) {
      if (u.layer !== 1) continue;
      const p = layout.get(u.unitId);
      if (p && p.containerIndex === i) {
        u.xMm = round(p.xMm);
        u.yMm = round(p.yMm);
      }
    }
  });
  return next;
}

/** True when every container with units on its floor has a position for each of them (a plan that is arranged by hand). */
export function isManualLayout(arr: Arrangement): boolean {
  return arr.containers.some((c) => c.units.some((u) => u.layer === 1 && hasPosition(u)));
}

/** Moves a unit (and the drum that rides on it) to a spot on a container's floor. A unit on layer 2 is lifted off its drum onto the floor. */
export function moveOnFloor(
  arr: Arrangement,
  units: readonly LoadUnit[],
  boxes: FloorBoxes,
  unitId: string,
  to: { containerIndex: number; xMm: number; yMm: number }
): MoveResult {
  const byId = new Map(units.map((u) => [u.id, u]));
  const unit = byId.get(unitId);
  if (!unit) return refuse('That is not a drum or pallet of this quotation.');
  const target = arr.containers[to.containerIndex];
  const box = boxes[to.containerIndex];
  if (!target || !box) return refuse('That container has no usable specification: nothing can be placed in it.');
  const lifted = lift(arr, unitId);
  if (!lifted) return refuse(`${word(unit)} is not in any container.`);
  const { next, unit: moving, rider } = lifted;
  const dest = next.containers[to.containerIndex];
  dest.units.push({ unitId, layer: 1, xMm: round(to.xMm), yMm: round(to.yMm), ...(moving.rotated ? { rotated: true } : {}) });
  // The drum that was riding on it moves along, still on top of it.
  if (rider) dest.units.push({ unitId: rider.unitId, layer: 2, onUnitId: unitId });
  const label = `Container ${to.containerIndex + 1} (${dest.typeCode})`;
  const floor = floorOf(dest, byId);
  if (floor.some((f) => !hasPosition(f.au))) return refuse(`${label}: its other drums and pallets have no position yet; start from a plan with positions.`);
  const problems = geometryViolations(label, box, floor).filter((v) => v.includes(word(unit)));
  if (problems.length) return refuse(problems[0].replace(`${label}: `, ''));
  return { ok: true, arrangement: next };
}

/** Moves a unit to another container, onto the first free spot of its floor. */
export function moveToContainer(arr: Arrangement, units: readonly LoadUnit[], boxes: FloorBoxes, unitId: string, containerIndex: number): MoveResult {
  const byId = new Map(units.map((u) => [u.id, u]));
  const unit = byId.get(unitId);
  if (!unit) return refuse('That is not a drum or pallet of this quotation.');
  const dest = arr.containers[containerIndex];
  const box = boxes[containerIndex];
  if (!dest || !box) return refuse('That container has no usable specification: nothing can be placed in it.');
  const lifted = lift(arr, unitId);
  if (!lifted) return refuse(`${word(unit)} is not in any container.`);
  const fp = footprintOf(unit, lifted.unit.rotated === true);
  if (!fp) return refuse(`${word(unit)} has no size, so it cannot be placed.`);
  const taken: Rect[] = floorOf(lifted.next.containers[containerIndex], byId)
    .map((f) => rectOf(f.au, f.unit))
    .filter((r): r is Rect => r !== null);
  const spot = firstFreeSpot(box, taken, fp);
  if (!spot) return refuse(`Container ${containerIndex + 1} (${dest.typeCode}) has no free floor space left for ${word(unit)}.`);
  return moveOnFloor(arr, units, boxes, unitId, { containerIndex, ...spot });
}

/** Stands a drum on another drum (its second layer). Pallets are never stacked; a drum carries one drum at most. */
export function stackOnto(arr: Arrangement, units: readonly LoadUnit[], upperId: string, lowerId: string): MoveResult {
  const byId = new Map(units.map((u) => [u.id, u]));
  const upper = byId.get(upperId);
  const lower = byId.get(lowerId);
  if (!upper || !lower) return refuse('That is not a drum or pallet of this quotation.');
  if (upperId === lowerId) return refuse(`${word(upper)} cannot stand on itself.`);
  if (upper.kind !== 'DRUM') return refuse(`${word(upper)} cannot go on a second layer: pallets are not stacked.`);
  if (lower.kind !== 'DRUM') return refuse(`${word(upper)} cannot stand on ${word(lower)}: only a drum goes on a drum.`);
  const lowerAt = locate(arr, lowerId);
  if (!lowerAt) return refuse(`${word(lower)} is not in any container.`);
  if (lowerAt.au.layer !== 1) return refuse(`${word(lower)} is already on a second layer: two layers at most.`);
  if (arr.containers[lowerAt.containerIndex].units.some((u) => u.layer === 2 && u.onUnitId === lowerId && u.unitId !== upperId)) return refuse(`${word(lower)} already carries a drum: two layers at most.`);
  const upperAt = locate(arr, upperId);
  if (!upperAt) return refuse(`${word(upper)} is not in any container.`);
  if (arr.containers[upperAt.containerIndex].units.some((u) => u.layer === 2 && u.onUnitId === upperId)) return refuse(`${word(upper)} carries a drum: two layers at most.`);
  const lifted = lift(arr, upperId);
  if (!lifted) return refuse(`${word(upper)} is not in any container.`);
  const lowerIndex = locate(lifted.next, lowerId)?.containerIndex ?? lowerAt.containerIndex;
  lifted.next.containers[lowerIndex].units.push({ unitId: upperId, layer: 2, onUnitId: lowerId });
  return { ok: true, arrangement: lifted.next };
}

/** Turns a pallet 90 degrees on the floor. A drum is not turned. */
export function rotateUnit(arr: Arrangement, units: readonly LoadUnit[], boxes: FloorBoxes, unitId: string): MoveResult {
  const byId = new Map(units.map((u) => [u.id, u]));
  const unit = byId.get(unitId);
  if (!unit) return refuse('That is not a drum or pallet of this quotation.');
  if (unit.kind !== 'PALLET') return refuse(`${word(unit)} cannot be turned: a drum stands on its flange edge with its axis across the container.`);
  const at = locate(arr, unitId);
  if (!at) return refuse(`${word(unit)} is not in any container.`);
  if (at.au.layer !== 1 || !hasPosition(at.au)) return refuse(`${word(unit)} needs a position on the floor before it can be turned.`);
  const next = clone(arr);
  const au = next.containers[at.containerIndex].units.find((u) => u.unitId === unitId) as ArrangedUnit;
  au.rotated = au.rotated === true ? undefined : true;
  if (au.rotated === undefined) delete au.rotated;
  const box = boxes[at.containerIndex];
  if (!box) return refuse('That container has no usable specification.');
  const label = `Container ${at.containerIndex + 1} (${next.containers[at.containerIndex].typeCode})`;
  const problems = geometryViolations(label, box, floorOf(next.containers[at.containerIndex], byId)).filter((v) => v.includes(word(unit)));
  if (problems.length) return refuse(`It cannot be turned there: ${problems[0].replace(`${label}: `, '').replace(/\.$/, '')}.`);
  return { ok: true, arrangement: next };
}

/** A new empty container of a type (so a unit can be moved to it). */
export function addContainer(arr: Arrangement, typeCode: ContainerTypeCode): Arrangement {
  const next = clone(arr);
  next.containers.push({ typeCode, units: [] });
  return next;
}

/** Drops containers nothing stands in (before saving). */
export function withoutEmptyContainers(arr: Arrangement): Arrangement {
  const next = clone(arr);
  next.containers = next.containers.filter((c) => c.units.length > 0);
  return next;
}

/** A drum that can stand on another is only decided by the plan evaluation; this lists where a drum could go, for the screen's hints. */
export function stackTargetsOf(arr: Arrangement, units: readonly LoadUnit[], upperId: string): string[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const upper = byId.get(upperId);
  if (!upper || upper.kind !== 'DRUM') return [];
  const out: string[] = [];
  for (const c of arr.containers) {
    for (const au of c.units) {
      if (au.layer !== 1 || au.unitId === upperId) continue;
      if (byId.get(au.unitId)?.kind !== 'DRUM') continue;
      if (c.units.some((u) => u.layer === 2 && u.onUnitId === au.unitId && u.unitId !== upperId)) continue;
      out.push(au.unitId);
    }
  }
  return out;
}

export interface MoveCheck {
  ok: boolean;
  /** The rules the move would break that the arrangement did not break before it. */
  reasons: string[];
  state: ReturnType<typeof evaluateArrangement>['state'];
  evaluation: ReturnType<typeof evaluateArrangement>;
}

/**
 * Runs the one plan evaluation on the arrangement after a move and keeps what is new against the one before (payload, stacking, the
 * container's inside size, a unit with no room): the reasons a move is refused. The stacking confirmation is not part of a move
 * (it is given when the plan is saved), so it is taken as given here.
 */
export function checkArrangementMove(before: Arrangement, after: Arrangement, units: readonly LoadUnit[], specs: ContainerSpecs, at: Date = new Date()): MoveCheck {
  const was = evaluateArrangement(before, units, specs, { at, stackingConfirmed: true });
  const now = evaluateArrangement(after, units, specs, { at, stackingConfirmed: true });
  const old = new Set(was.violations);
  const reasons = now.violations.filter((v) => !old.has(v));
  return { ok: reasons.length === 0, reasons, state: now.state, evaluation: now };
}

