import { drumStackingEligibility } from '../stackingSafety/drumStacking';
import { activeSafetyVersion } from '../stackingSafety/safetyTypes';
import { allContainerDims } from './containerDims';
import type { Arrangement, ContainerSpecs, LoadUnit, StackVerdict } from './containerStudyTypes';
import { calculatedStack, withManufacturerRating } from './stackingCalculation';

/**
 * R13-8A: the stacking answer for each DRUM of a plan, the one the screen shows beside the drum (pure).
 *
 * A drum that stands on another in the plan shows its pair's answer. Any other drum shows the best answer it would get standing on
 * one of the drums that carry nothing in its own container: CAN STACK when one is possible by calculation, NOT CHECKED when only a
 * value that is missing stands in the way, CANNOT STACK (with why) when none is. Calculated from size and weight; the
 * manufacturer's rating, when entered, can only make an answer stricter.
 */

export interface DrumStackingOutlook {
  unitId: string;
  role: 'UPPER' | 'LOWER' | 'ALONE';
  result: StackVerdict;
  /** The drum it stands on, carries, or would stand on in the best case. */
  withUnitId: string | null;
  reasons: string[];
  missing: string[];
}

const RANK: Record<StackVerdict, number> = { CAN_STACK: 0, NOT_CHECKED: 1, CANNOT_STACK: 2 };

export function stackingOutlook(arr: Arrangement, units: readonly LoadUnit[], specs: ContainerSpecs, at: Date = new Date()): DrumStackingOutlook[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const dimsByType = allContainerDims(specs.versions, at);
  const out: DrumStackingOutlook[] = [];
  for (const c of arr.containers) {
    const dims = dimsByType[c.typeCode];
    const placed = c.units.map((au) => ({ au, unit: byId.get(au.unitId) })).filter((x): x is { au: (typeof c.units)[number]; unit: LoadUnit } => Boolean(x.unit));
    const known = placed.every((x) => typeof x.unit.grossWeightKg === 'number');
    const load = known ? placed.reduce((s, x) => s + (x.unit.grossWeightKg as number), 0) : null;
    const carried = new Map(placed.filter((x) => x.au.layer === 2 && x.au.onUnitId).map((x) => [x.au.onUnitId as string, x.unit]));
    const standing = new Map(placed.filter((x) => x.au.layer === 2 && x.au.onUnitId).map((x) => [x.unit.id, x.au.onUnitId as string]));
    const verdict = (lower: LoadUnit, upper: LoadUnit) => {
      const maker = [lower, upper].some((u) => activeSafetyVersion(u.safetyVersions, at))
        ? drumStackingEligibility(
            { drumCode: lower.code, flangeMm: lower.lengthMm, outerWidthMm: lower.widthMm, loadedWeightKg: lower.grossWeightKg, versions: lower.safetyVersions ?? [] },
            { drumCode: upper.code, flangeMm: upper.lengthMm, outerWidthMm: upper.widthMm, loadedWeightKg: upper.grossWeightKg, versions: upper.safetyVersions ?? [] },
            { typeCode: c.typeCode, versions: specs.versions[c.typeCode] ?? [] },
            { orientation: 'UPRIGHT', tiers: 2, at }
          )
        : null;
      return withManufacturerRating(calculatedStack(lower, upper, dims ?? null, load), maker);
    };
    const freeLowers = placed.filter((x) => x.au.layer === 1 && x.unit.kind === 'DRUM' && !carried.has(x.unit.id)).map((x) => x.unit);
    for (const x of placed) {
      if (x.unit.kind !== 'DRUM') continue;
      const lowerId = standing.get(x.unit.id);
      if (lowerId) {
        const r = verdict(byId.get(lowerId)!, x.unit);
        out.push({ unitId: x.unit.id, role: 'UPPER', result: r.result, withUnitId: lowerId, reasons: r.reasons, missing: r.missing });
        continue;
      }
      const upper = carried.get(x.unit.id);
      if (upper) {
        const r = verdict(x.unit, upper);
        out.push({ unitId: x.unit.id, role: 'LOWER', result: r.result, withUnitId: upper.id, reasons: r.reasons, missing: r.missing });
        continue;
      }
      // Alone: the best it would get on a drum that carries nothing.
      const options = freeLowers.filter((l) => l.id !== x.unit.id).map((l) => ({ l, r: verdict(l, x.unit) }));
      if (options.length === 0) {
        out.push({ unitId: x.unit.id, role: 'ALONE', result: 'CANNOT_STACK', withUnitId: null, reasons: ['No other drum in this container to stand on.'], missing: [] });
        continue;
      }
      const best = options.sort((a, b) => RANK[a.r.result] - RANK[b.r.result])[0];
      out.push({ unitId: x.unit.id, role: 'ALONE', result: best.r.result, withUnitId: best.l.id, reasons: best.r.reasons, missing: best.r.missing });
    }
  }
  return out;
}
