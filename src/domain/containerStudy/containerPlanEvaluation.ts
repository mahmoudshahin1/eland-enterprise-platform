import { containerLoadCheck, type LoadPlacement } from '../stackingSafety/containerLoadCheck';
import { drumStackingEligibility } from '../stackingSafety/drumStacking';
import { activeSafetyVersion, CONTAINER_TYPE_CODES, type ContainerTypeCode } from '../stackingSafety/safetyTypes';
import { allContainerDims } from './containerDims';
import type {
  ArrangedContainer,
  Arrangement,
  ContainerDims,
  ContainerEvaluation,
  ContainerSpecs,
  LoadUnit,
  PairEvaluation,
  PlanEvaluation,
} from './containerStudyTypes';
import { geometryViolations, layoutState, rectOf } from './arrangementGeometry';
import { engineItemOf, fitsOneContainer } from './engineAdapter';
import { calculatedStack, withManufacturerRating } from './stackingCalculation';

/**
 * R13-8A: is this arrangement allowed, and how final is it? (pure; the server runs it on every save, the screen shows its answer)
 *
 * INVALID: a hard limit is broken (payload, the container's inside size, a drum that does not fit, a stacking that CANNOT STACK,
 * a container type with no usable specification, or an arrangement that is not a real one). It cannot be saved and nobody can
 * override it.
 * PRELIMINARY: nothing is broken but something is not known (a door size, a floor rating, a lagged value, a pallet footprint
 * still waiting for approval, a stacking check that could not be made). Its missing data is listed.
 * FINAL: every check passed and no value is missing.
 * A stacked arrangement counts only after the engineer confirmed the stacking (by name; saved with the plan).
 */

const round = (n: number) => Math.round(n);
const unitWord = (u: LoadUnit) => (u.kind === 'DRUM' ? `drum ${u.code}` : `pallet ${u.code}`);

export interface EvaluateOptions {
  at?: Date;
  /** The engineer confirmed the stacking of this arrangement. Without it a stacked arrangement is refused. */
  stackingConfirmed?: boolean;
}

function structureViolations(arr: Arrangement, byId: Map<string, LoadUnit>): string[] {
  const out: string[] = [];
  const seen = new Map<string, number>();
  for (const c of arr.containers) {
    if (!CONTAINER_TYPE_CODES.includes(c.typeCode)) out.push(`${String(c.typeCode)} is not a container type.`);
    const layer1 = new Set(c.units.filter((u) => u.layer === 1).map((u) => u.unitId));
    const carried = new Set<string>();
    for (const au of c.units) {
      seen.set(au.unitId, (seen.get(au.unitId) ?? 0) + 1);
      const unit = byId.get(au.unitId);
      if (!unit) {
        out.push(`${au.unitId} is not a drum or pallet of this quotation.`);
        continue;
      }
      if (au.layer === 2) {
        if (unit.kind !== 'DRUM') out.push(`${unitWord(unit)} cannot be on a second layer: pallets are not stacked.`);
        const lower = au.onUnitId ? byId.get(au.onUnitId) : undefined;
        if (!au.onUnitId || !lower) out.push(`${unitWord(unit)} is on a second layer without a drum under it.`);
        else if (lower.kind !== 'DRUM') out.push(`${unitWord(unit)} cannot stand on a pallet.`);
        else if (!layer1.has(au.onUnitId)) out.push(`${unitWord(unit)} stands on ${unitWord(lower)}, which is not on the first layer of the same container.`);
        else if (carried.has(au.onUnitId)) out.push(`${unitWord(lower)} carries more than one drum: two layers at most.`);
        if (au.onUnitId) carried.add(au.onUnitId);
      } else if (au.layer !== 1) {
        out.push(`${unitWord(unit)} is on layer ${String(au.layer)}: only layers 1 and 2 exist.`);
      }
    }
  }
  for (const id of byId.keys()) {
    const n = seen.get(id) ?? 0;
    if (n === 0) out.push(`${unitWord(byId.get(id)!)} (line ${byId.get(id)!.lineNumber}) is in no container.`);
    else if (n > 1) out.push(`${unitWord(byId.get(id)!)} (line ${byId.get(id)!.lineNumber}) is in more than one place.`);
  }
  return out;
}

const known = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

export function evaluateArrangement(arr: Arrangement, units: readonly LoadUnit[], specs: ContainerSpecs, options: EvaluateOptions = {}): PlanEvaluation {
  const at = options.at ?? new Date();
  const byId = new Map(units.map((u) => [u.id, u]));
  const violations: string[] = structureViolations(arr, byId);
  const missingData: string[] = [];
  const dimsByType = allContainerDims(specs.versions, at);
  const containers: ContainerEvaluation[] = [];
  const pairs: PairEvaluation[] = [];
  const structurallySound = violations.length === 0;

  arr.containers.forEach((c: ArrangedContainer, index) => {
    const dims: ContainerDims | undefined = dimsByType[c.typeCode];
    const placed = c.units.map((au) => ({ au, unit: byId.get(au.unitId) })).filter((x): x is { au: (typeof c.units)[number]; unit: LoadUnit } => Boolean(x.unit));
    const layer1 = placed.filter((x) => x.au.layer === 1);
    const upperOf = new Map(placed.filter((x) => x.au.layer === 2 && x.au.onUnitId).map((x) => [x.au.onUnitId as string, x.unit]));
    const label = `Container ${index + 1} (${c.typeCode})`;

    if (!dims || dims.unplannable.length) {
      violations.push(`${label} cannot be used: ${(dims?.unplannable ?? [`${c.typeCode} is not a container type`]).join('; ')}.`);
      containers.push({ index: index + 1, typeCode: c.typeCode, unitCount: placed.length, weightKg: null, payloadKg: null, weightLoadPct: null, lengthLoadPct: null, fits: false, load: { result: 'UNKNOWN', violations: [], missing: [] } });
      return;
    }

    // What the container carries (real values only; a missing weight is listed, not guessed).
    const grossOf = (u: LoadUnit) => u.grossWeightKg;
    const weightKnown = placed.every((x) => known(grossOf(x.unit)));
    const weightKg = weightKnown ? placed.reduce((s, x) => s + (grossOf(x.unit) as number), 0) : null;
    const estimatedWeight = placed.reduce((s, x) => s + (grossOf(x.unit) ?? x.unit.fallback?.grossWeightKg ?? 0), 0);

    if (placed.length === 0) violations.push(`${label} is empty: remove it.`);

    // Where the units stand. A layout placed by hand (a position for every unit on the floor) is checked by geometry: no wall crossed,
    // no floor space shared. Without positions the stacks go into one container of this type by the packing rule that made the plan.
    const layout = layoutState(c);
    let fit: { fits: boolean; usedLengthMm: number; usableLengthMm: number };
    if (layout === 'PARTIAL') {
      violations.push(`${label}: give every drum and pallet on the floor a position, or none (the packing rule then places them).`);
      fit = { fits: true, usedLengthMm: 0, usableLengthMm: dims.lengthMm ?? 0 };
    } else if (layout === 'FULL' && structurallySound) {
      const geometry = geometryViolations(label, { length: dims.lengthMm as number, width: dims.widthMm as number }, layer1);
      violations.push(...geometry);
      const used = Math.max(0, ...layer1.map((x) => rectOf(x.au, x.unit)?.x1 ?? 0));
      fit = { fits: geometry.length === 0, usedLengthMm: Math.round(used), usableLengthMm: dims.lengthMm ?? 0 };
    } else {
      const items = layer1.map((x) => engineItemOf(x.unit, upperOf.get(x.unit.id)?.grossWeightKg ?? upperOf.get(x.unit.id)?.fallback?.grossWeightKg ?? 0));
      fit = structurallySound ? fitsOneContainer(items, arr.stuffing, c.typeCode, dims) : { fits: true, usedLengthMm: 0, usableLengthMm: dims.lengthMm ?? 0 };
      if (!fit.fits) violations.push(`${label}: the drums and pallets do not fit inside it by the packing rule.`);
    }

    // Stacking, pair by pair: calculated from size and weight, then the manufacturer's data (stricter only).
    for (const x of layer1) {
      const upper = upperOf.get(x.unit.id);
      if (!upper) continue;
      const calc = calculatedStack(x.unit, upper, dims, weightKg);
      const maker = [x.unit, upper].some((u) => activeSafetyVersion(u.safetyVersions, at))
        ? drumStackingEligibility(
            { drumCode: x.unit.code, flangeMm: x.unit.lengthMm, outerWidthMm: x.unit.widthMm, loadedWeightKg: x.unit.grossWeightKg, versions: x.unit.safetyVersions ?? [] },
            { drumCode: upper.code, flangeMm: upper.lengthMm, outerWidthMm: upper.widthMm, loadedWeightKg: upper.grossWeightKg, versions: upper.safetyVersions ?? [] },
            { typeCode: c.typeCode, versions: specs.versions[c.typeCode] ?? [] },
            { orientation: 'UPRIGHT', tiers: 2, at }
          )
        : null;
      const result = withManufacturerRating(calc, maker);
      pairs.push({ lowerId: x.unit.id, upperId: upper.id, result: result.result, reasons: result.reasons, missing: result.missing });
      if (result.result === 'CANNOT_STACK') violations.push(`${label}: ${unitWord(upper)} cannot stand on ${unitWord(x.unit)}. ${result.reasons.join(' ')}`);
      else if (result.result === 'NOT_CHECKED') missingData.push(`Stacking of ${unitWord(upper)} on ${unitWord(x.unit)} was not checked: ${result.missing.join('; ')}.`);
    }
    if (upperOf.size > 0 && !options.stackingConfirmed) violations.push(`${label}: the stacking has not been confirmed by the engineer.`);

    // Payload, inside size, door and floor, by the container's verified specification (one placement per stack on the floor).
    const placements: LoadPlacement[] = layer1.map((x) => {
      const upper = upperOf.get(x.unit.id);
      const stackKg = known(x.unit.grossWeightKg) && (!upper || known(upper.grossWeightKg)) ? x.unit.grossWeightKg + (upper?.grossWeightKg ?? 0) : null;
      const heightKnown = known(x.unit.heightMm) && (!upper || known(upper.heightMm));
      const stackHeight = heightKnown ? (x.unit.heightMm as number) + (upper?.heightMm ?? 0) : null;
      return {
        drumCode: x.unit.code,
        count: 1,
        grossWeightKg: stackKg,
        lengthMm: x.unit.lengthMm,
        widthMm: x.unit.widthMm,
        heightMm: stackHeight,
        tiers: upper ? 2 : 1,
        unitHeightMm: heightKnown ? Math.max(x.unit.heightMm as number, upper?.heightMm ?? 0) : null,
        // The method for a point or line load comes with the container's source document. Until it is entered, the safe reading is
        // that the whole stack bears on one contact patch, and on a line as wide as the unit.
        perContactLoadKg: stackKg,
        linearLoadKgPerM: stackKg !== null && known(x.unit.widthMm) && x.unit.widthMm > 0 ? stackKg / (x.unit.widthMm / 1000) : null,
      };
    });
    const load = containerLoadCheck({ typeCode: c.typeCode, versions: specs.versions[c.typeCode] ?? [] }, placements, at);
    violations.push(...load.violations.map((v) => `${label}: ${v}`));
    missingData.push(...load.missing.map((m) => `${label}: ${m}`));

    containers.push({
      index: index + 1,
      typeCode: c.typeCode,
      unitCount: placed.length,
      weightKg: weightKg ?? (estimatedWeight > 0 ? round(estimatedWeight) : null),
      payloadKg: dims.payloadKg,
      weightLoadPct: dims.payloadKg ? round(((weightKg ?? estimatedWeight) / dims.payloadKg) * 100) : null,
      lengthLoadPct: fit.usableLengthMm ? round((fit.usedLengthMm / fit.usableLengthMm) * 100) : null,
      fits: fit.fits,
      load: { result: load.result, violations: load.violations, missing: load.missing },
    });
  });

  // What is not known about the units themselves (a size or weight not in the Drum Master, a lagged value, a pallet footprint).
  for (const u of units) for (const m of u.missing) missingData.push(`${unitWord(u)} (line ${u.lineNumber}): ${m}`);

  const uniq = (a: string[]) => [...new Set(a)];
  const v = uniq(violations);
  const m = uniq(missingData);
  return { state: v.length ? 'INVALID' : m.length ? 'PRELIMINARY' : 'FINAL', violations: v, missingData: m, containers, pairs };
}

export type { ContainerTypeCode };
