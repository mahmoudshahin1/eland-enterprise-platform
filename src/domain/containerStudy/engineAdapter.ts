import {
  calculateCertifiedContainerStudy,
  type CertifiedContainerDims,
  type CertifiedDrumInput,
  type CertifiedStudySummary,
  type CertifiedTypeKey,
} from '../energyaCertifiedContainerStudyEngine';
import type { ContainerDims, LoadUnit, StuffingMode } from './containerStudyTypes';

/**
 * R13-8A: the one place the container study talks to the certified packing engine. Every load unit becomes one engine item with
 * its own id, so the plan can say which unit sits where. The engine packs by flange (along the container), outer width (across)
 * and gross weight; a value nobody entered is replaced by the unit's fallback size, only to place it. The fallback is never
 * used for a check (the checks read the unit's real values and list what is missing).
 */

export function engineItemOf(unit: LoadUnit, extraWeightKg = 0): CertifiedDrumInput {
  const f = unit.fallback;
  return {
    unitId: unit.id,
    drumCode: unit.code,
    flangeMm: unit.lengthMm ?? f?.lengthMm ?? 1000,
    widthMm: unit.widthMm ?? f?.widthMm ?? 800,
    grossWeightKg: (unit.grossWeightKg ?? f?.grossWeightKg ?? 10) + extraWeightKg,
    quantity: 1,
    cuttingLengthM: unit.display?.cuttingLengthM,
    cableDesc: unit.display?.cableDesc,
    cableCode: unit.display?.cableCode,
  };
}

export function engineDimsOf(dims: Partial<Record<CertifiedTypeKey, ContainerDims>>): Partial<Record<CertifiedTypeKey, CertifiedContainerDims>> {
  const out: Partial<Record<CertifiedTypeKey, CertifiedContainerDims>> = {};
  for (const [type, d] of Object.entries(dims) as Array<[CertifiedTypeKey, ContainerDims | undefined]>) {
    if (d && d.unplannable.length === 0 && d.lengthMm !== null && d.widthMm !== null && d.payloadKg !== null) {
      out[type] = { usableLengthMm: d.lengthMm, internalWidthMm: d.widthMm, maxPayloadKg: d.payloadKg };
    }
  }
  return out;
}

/** Packs the items; one layer only (stacking is decided by calculation and the engineer's confirmation, not by the engine). */
export function packItems(
  items: CertifiedDrumInput[],
  stuffing: StuffingMode,
  dims: Partial<Record<CertifiedTypeKey, ContainerDims>>,
  forcedType?: CertifiedTypeKey
): CertifiedStudySummary {
  return calculateCertifiedContainerStudy(items, stuffing, 26000, forcedType, { dimsByType: engineDimsOf(dims), secondLayer: 'NONE' });
}

/** Whether these items (the layer-1 stacks of one container) go into one container of this type. */
export function fitsOneContainer(
  items: CertifiedDrumInput[],
  stuffing: StuffingMode,
  typeCode: CertifiedTypeKey,
  dims: ContainerDims
): { fits: boolean; usedLengthMm: number; usableLengthMm: number } {
  if (items.length === 0) return { fits: true, usedLengthMm: 0, usableLengthMm: dims.lengthMm ?? 0 };
  const summary = packItems(items, stuffing, { [typeCode]: dims }, typeCode);
  const first = summary.containers[0];
  return { fits: summary.totalContainers === 1 && first.placedDrums.length === items.length, usedLengthMm: first?.usedLengthMm ?? 0, usableLengthMm: first?.usableLengthMm ?? dims.lengthMm ?? 0 };
}
