import type { CertifiedContainerResult, CertifiedContainerTypeCode, PlacedDrumPosition } from '../energyaCertifiedContainerStudyEngine';
import type { ContainerTypeCode } from '../stackingSafety/safetyTypes';
import { footprintOf, GEOMETRY_TOLERANCE_MM, hasPosition, type FloorBox } from './arrangementGeometry';
import type { Arrangement, LoadUnit } from './containerStudyTypes';

/**
 * R13-8B: what the 3D scene draws for one container of an arrangement being edited by hand, and how a pointer on the floor becomes a
 * position (pure). The scene is the certified engine's own (the Eland scene); this only builds its input from the arrangement: drums
 * as the engine's placed drums (a drum on layer 2 stands over the one under it), pallets as boxes (the scene draws drums; the pallets
 * are the extra the Technical Office adds).
 */

const TYPE_LABEL: Record<ContainerTypeCode, CertifiedContainerTypeCode> = { '20STD': '20 STD', '40STD': '40 STD', '40HQ': '40 HQ', '40OT': '40 Open Top' };

export interface PalletBox {
  unitId: string;
  label: string;
  /** Centre along the container and across it (mm), and the floor size after turning. */
  xMm: number;
  yMm: number;
  alongMm: number;
  acrossMm: number;
  heightMm: number;
  grossWeightKg: number | null;
}

export interface SceneContainer {
  container: CertifiedContainerResult;
  pallets: PalletBox[];
  /** Units whose size or position is missing and which the scene therefore does not draw (listed on the screen instead). */
  notDrawn: string[];
}

export function buildSceneContainer(
  arr: Arrangement,
  containerIndex: number,
  units: readonly LoadUnit[],
  floor: FloorBox & { payloadKg?: number | null }
): SceneContainer | null {
  const c = arr.containers[containerIndex];
  if (!c) return null;
  const byId = new Map(units.map((u) => [u.id, u]));
  const placed: PlacedDrumPosition[] = [];
  const pallets: PalletBox[] = [];
  const notDrawn: string[] = [];
  const lowerAt = new Map<string, { xMm: number; yMm: number }>();
  let rowIdx = 0;
  for (const au of c.units.filter((u) => u.layer === 1)) {
    const unit = byId.get(au.unitId);
    if (!unit) continue;
    const fp = footprintOf(unit, au.rotated === true);
    if (!fp || !hasPosition(au)) {
      notDrawn.push(unit.label);
      continue;
    }
    lowerAt.set(unit.id, { xMm: au.xMm as number, yMm: au.yMm as number });
    if (unit.kind === 'PALLET') {
      pallets.push({ unitId: unit.id, label: unit.label, xMm: au.xMm as number, yMm: au.yMm as number, alongMm: fp.alongMm, acrossMm: fp.acrossMm, heightMm: unit.heightMm ?? unit.fallback?.heightMm ?? 300, grossWeightKg: unit.grossWeightKg });
      continue;
    }
    rowIdx += 1;
    placed.push(drumOf(unit, au.xMm as number, au.yMm as number, rowIdx, false));
  }
  for (const au of c.units.filter((u) => u.layer === 2)) {
    const unit = byId.get(au.unitId);
    const under = au.onUnitId ? lowerAt.get(au.onUnitId) : undefined;
    if (!unit || !under) continue;
    placed.push(drumOf(unit, under.xMm, under.yMm, 1, true));
  }
  const first = placed.filter((d) => !d.isSecondLayer);
  const usedLengthMm = Math.max(0, ...first.map((d) => d.xMm + d.flangeMm / 2), ...pallets.map((p) => p.xMm + p.alongMm / 2));
  const total = [...placed.map((d) => d.grossWeightKg), ...pallets.map((p) => p.grossWeightKg ?? 0)].reduce((s, n) => s + n, 0);
  const payload = floor.payloadKg ?? 0;
  const container: CertifiedContainerResult = {
    containerIndex: containerIndex + 1,
    containerType: TYPE_LABEL[c.typeCode],
    typeCodeKey: c.typeCode,
    usableLengthMm: floor.length,
    internalWidthMm: floor.width,
    maxPayloadKg: payload,
    usedLengthMm: Math.round(usedLengthMm),
    remainingLengthMm: Math.max(0, Math.round(floor.length - usedLengthMm)),
    totalGrossWeightKg: Math.round(total),
    remainingWeightKg: Math.max(0, Math.round(payload - total)),
    cwlePercent: payload > 0 ? Math.round((total / payload) * 100) : 0,
    cllePercent: floor.length > 0 ? Math.round((usedLengthMm / floor.length) * 100) : 0,
    drumCount: placed.length,
    placedDrums: placed,
    rows: [],
    secondLayerDrums: placed.filter((d) => d.isSecondLayer),
  };
  return { container, pallets, notDrawn };
}

function drumOf(unit: LoadUnit, xMm: number, yMm: number, rowIdx: number, second: boolean): PlacedDrumPosition {
  const fp = footprintOf(unit, false) as { alongMm: number; acrossMm: number };
  return {
    drumId: unit.id,
    drumCode: unit.code,
    flangeMm: fp.alongMm,
    widthMm: fp.acrossMm,
    grossWeightKg: unit.grossWeightKg ?? unit.fallback?.grossWeightKg ?? 0,
    cuttingLengthM: unit.display?.cuttingLengthM,
    cableDesc: unit.display?.cableDesc,
    cableCode: unit.display?.cableCode,
    rowIdx,
    lineIdx: 1,
    xMm,
    yMm,
    diameterMm: fp.alongMm,
    widthAcrossMm: fp.acrossMm,
    isSecondLayer: second,
  };
}

/** The step (mm) a dragged unit snaps to, and the larger one with Shift on the keyboard. */
export const POSITION_STEP_MM = 10;
export const NUDGE_MM = 50;
export const NUDGE_LARGE_MM = 200;

/**
 * Where a dragged unit's centre goes: the pointer's place on the floor (container millimetres) less where the unit was grabbed from
 * its centre, snapped to the step. It is not pushed back inside the walls: a drop through a wall is refused and the unit snaps back.
 */
export function dragCentre(pointer: { xMm: number; yMm: number }, grabbedFromCentre: { xMm: number; yMm: number }, step = POSITION_STEP_MM): { xMm: number; yMm: number } {
  const snap = (n: number) => Math.round(n / step) * step;
  return { xMm: snap(pointer.xMm - grabbedFromCentre.xMm), yMm: snap(pointer.yMm - grabbedFromCentre.yMm) };
}

/** True when a drop at (xMm, yMm) leaves the unit's footprint fully inside the floor (used to colour the ghost while dragging). */
export function insideFloor(box: FloorBox, centre: { xMm: number; yMm: number }, fp: { alongMm: number; acrossMm: number }): boolean {
  const t = GEOMETRY_TOLERANCE_MM;
  return centre.xMm - fp.alongMm / 2 >= -t && centre.xMm + fp.alongMm / 2 <= box.length + t && centre.yMm - fp.acrossMm / 2 >= -t && centre.yMm + fp.acrossMm / 2 <= box.width + t;
}
