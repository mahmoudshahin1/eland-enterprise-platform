/**
 * R13-7A and Costing: which drums Costing prices when a line's Packing is on (pure).
 *
 * A line packed in spools or coils (any COIL row of the resolved plan) is priced for its DRUM rows only: the drums the plan itself
 * names. A plan of coils only has no drum cost at all (and the alarm "the chosen packing has no price"). A line whose plan has no
 * coil row, and a line with Packing off, is priced on its drum schedule exactly as before.
 */

export interface PlanDrumRow {
  drumCode: string;
  pieces: number | null;
  pieceLengthM: number | null;
}

export interface ScheduleDrumRow {
  drumCode: string;
  numberOfDrums: number;
  cuttingLengthM: number;
  standardProductionLengthM?: number | null;
}

/**
 * The rows Costing prices for the drums of a packed line. A drum row of the plan says its count and length when the engineer typed
 * them; otherwise the drum schedule's row of the same drum code supplies them. A plan drum row with neither is left out (there is
 * nothing to price, nothing is guessed).
 */
export function packingDrumPricingRows(planDrums: readonly PlanDrumRow[], schedule: readonly ScheduleDrumRow[]): ScheduleDrumRow[] {
  const out: ScheduleDrumRow[] = [];
  for (const d of planDrums) {
    const match = schedule.find((s) => s.drumCode === d.drumCode);
    const numberOfDrums = d.pieces ?? match?.numberOfDrums ?? null;
    const cuttingLengthM = d.pieceLengthM ?? match?.cuttingLengthM ?? null;
    if (numberOfDrums === null || cuttingLengthM === null || !(numberOfDrums > 0) || !(cuttingLengthM > 0)) continue;
    out.push({ drumCode: d.drumCode, numberOfDrums, cuttingLengthM, standardProductionLengthM: match?.standardProductionLengthM ?? null });
  }
  return out;
}
