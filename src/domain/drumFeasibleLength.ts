import { calculateDrumCapacity } from './drumCapacityCalculator';

/** The drum master fields the capacity calculation reads. */
export interface FeasibleLengthDrum {
  drumCode: string;
  isActive?: boolean;
  flange: number;
  barrel: number;
  innerWidth: number;
  clearanceMm?: number | null;
  maxWeight?: number | null;
  emptyDrumNetWeightKg?: number | null;
}

export interface FeasibleLengthCable {
  cableDiameterMm: number;
  approxWeightKgKm: number;
}

/** Longest cut one drum can carry for this cable, or null when the capacity cannot be computed. */
export function drumMaxUsableLengthM(drum: FeasibleLengthDrum, cable: FeasibleLengthCable): number | null {
  if (!(cable.cableDiameterMm > 0) || !(cable.approxWeightKgKm > 0)) return null;
  const cap = calculateDrumCapacity(
    {
      drumCode: drum.drumCode,
      flange: drum.flange,
      barrel: drum.barrel,
      innerWidth: drum.innerWidth,
      clearanceMm: drum.clearanceMm ?? null,
      maxLoadKg: drum.maxWeight ?? null,
      emptyDrumNetWeightKg: drum.emptyDrumNetWeightKg ?? null,
    },
    cable
  );
  return cap.status === 'OK' && cap.maximumUsableLengthMeters && cap.maximumUsableLengthMeters > 0
    ? cap.maximumUsableLengthMeters
    : null;
}

/** The "Cable Engineering Limit": the longest single-drum cut over all active drums. */
export function maxFeasibleSingleDrumLength(
  drums: FeasibleLengthDrum[] | null | undefined,
  cable: FeasibleLengthCable
): { maxLen: number; bestDrumCode: string } | null {
  if (!drums || drums.length === 0) return null;
  let maxLen = 0;
  let bestDrumCode = '';
  for (const drum of drums) {
    if (drum.isActive === false) continue;
    const len = drumMaxUsableLengthM(drum, cable);
    if (len != null && len > maxLen) {
      maxLen = len;
      bestDrumCode = drum.drumCode;
    }
  }
  return maxLen > 0 ? { maxLen, bestDrumCode } : null;
}
