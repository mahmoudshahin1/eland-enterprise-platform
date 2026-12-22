/**
 * R13-7A and Costing: which drums Costing prices when a line's Packing is on (pure).
 *
 * A line whose Packing is on and whose resolved plan has rows is priced for the DRUM rows of that plan only: the drums the plan
 * itself names (a hand choice of drum X is priced as drum X, whatever the drum schedule says). A plan of coils only has no drum cost
 * at all (and the alarm "the chosen packing has no price"). A line with Packing off, or with Packing on and no plan (no rule fits
 * and nothing was chosen: the cable stays on its drums), is priced on its drum schedule exactly as before.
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
 * them; otherwise the drum schedule's row of the same drum code supplies them. A plan drum row with neither cannot be priced: it
 * is left out of the rows and named in `skipped`, so Costing records an alarm for it (nothing is guessed, nothing is dropped silently).
 */
export function packingDrumPricing(planDrums: readonly PlanDrumRow[], schedule: readonly ScheduleDrumRow[]): { rows: ScheduleDrumRow[]; skipped: string[] } {
  const rows: ScheduleDrumRow[] = [];
  const skipped: string[] = [];
  for (const d of planDrums) {
    const match = schedule.find((s) => s.drumCode === d.drumCode);
    const numberOfDrums = d.pieces ?? match?.numberOfDrums ?? null;
    const cuttingLengthM = d.pieceLengthM ?? match?.cuttingLengthM ?? null;
    if (numberOfDrums === null || cuttingLengthM === null || !(numberOfDrums > 0) || !(cuttingLengthM > 0)) {
      skipped.push(d.drumCode);
      continue;
    }
    rows.push({ drumCode: d.drumCode, numberOfDrums, cuttingLengthM, standardProductionLengthM: match?.standardProductionLengthM ?? null });
  }
  return { rows, skipped };
}

export function packingDrumPricingRows(planDrums: readonly PlanDrumRow[], schedule: readonly ScheduleDrumRow[]): ScheduleDrumRow[] {
  return packingDrumPricing(planDrums, schedule).rows;
}
