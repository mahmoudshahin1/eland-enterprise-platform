import { drumStackingEligibility, type DrumStackingResult } from '../stackingSafety/drumStacking';
import { activeSafetyVersion, type ContainerSafetyVersionView, type ContainerTypeCode } from '../stackingSafety/safetyTypes';
import type { ContainerDims, LoadUnit, StackVerdict } from './containerStudyTypes';

/**
 * R13-8A: may one drum stand on another, CALCULATED from size and weight (the owner's rules S1 and S2).
 *
 * Per pair and container, from known data:
 *   - both drums fit the container's width and length;
 *   - the upper drum's flange is not larger than the lower's;
 *   - the upper gross weight (cable + empty drum + lagging where on) is not more than the lower's;
 *   - the container's payload is not exceeded;
 *   - the two layers together (flange + flange) are not higher than the container's inside height.
 * Two layers at most. CAN STACK needs every value known and every rule met. A rule that is broken is CANNOT STACK, whatever else
 * is missing, and nobody can override it. A value nobody entered is NOT CHECKED (naming it): never a guess.
 * The screens say plainly: "Calculated from size and weight; no manufacturer load rating."
 * A manufacturer's rating entered later in the drum safety data can only make the answer stricter (withManufacturerRating).
 * Pallets are never stacked on each other or on drums (no verified data for it).
 */

export interface StackPairCalculation {
  result: StackVerdict;
  reasons: string[];
  missing: string[];
}

const known = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const word = (u: LoadUnit) => `drum ${u.code}`;

/** The container-independent part of the pair rule, used to propose pairs before the containers exist. */
export function pairRuleViolations(lower: LoadUnit, upper: LoadUnit): string[] {
  const out: string[] = [];
  if (known(lower.lengthMm) && known(upper.lengthMm) && upper.lengthMm > lower.lengthMm) {
    out.push(`The flange of ${word(upper)} (${Math.round(upper.lengthMm)} mm) is larger than the flange of ${word(lower)} (${Math.round(lower.lengthMm)} mm).`);
  }
  if (known(lower.grossWeightKg) && known(upper.grossWeightKg) && upper.grossWeightKg > lower.grossWeightKg) {
    out.push(`${word(upper)} (${Math.round(upper.grossWeightKg)} kg) is heavier than ${word(lower)} (${Math.round(lower.grossWeightKg)} kg).`);
  }
  return out;
}

export function calculatedStack(lower: LoadUnit, upper: LoadUnit, container: ContainerDims | null, containerLoadKg: number | null): StackPairCalculation {
  const reasons: string[] = [];
  const missing: string[] = [];
  if (lower.kind !== 'DRUM' || upper.kind !== 'DRUM') {
    return { result: 'CANNOT_STACK', reasons: ['Pallets are not stacked on each other or on drums: there is no verified data for it.'], missing };
  }
  reasons.push(...pairRuleViolations(lower, upper));
  for (const u of [lower, upper]) {
    if (!known(u.lengthMm)) missing.push(`Flange of ${word(u)}`);
    if (!known(u.widthMm)) missing.push(`Outer width of ${word(u)}`);
    if (!known(u.grossWeightKg)) missing.push(`Gross weight of ${word(u)}`);
    for (const m of u.missing) missing.push(m);
  }

  if (!container) {
    missing.push('The container type');
  } else {
    const type = container.typeCode;
    for (const u of [lower, upper]) {
      if (known(u.widthMm)) {
        if (!known(container.widthMm)) missing.push(`Internal width (container ${type})`);
        else if (u.widthMm > container.widthMm) reasons.push(`${word(u)} is wider than the container (${Math.round(u.widthMm)} mm over ${container.widthMm} mm).`);
      }
      if (known(u.lengthMm)) {
        if (!known(container.lengthMm)) missing.push(`Internal length (container ${type})`);
        else if (u.lengthMm > container.lengthMm) reasons.push(`${word(u)} is longer than the container (${Math.round(u.lengthMm)} mm over ${container.lengthMm} mm).`);
      }
    }
    if (known(lower.heightMm) && known(upper.heightMm)) {
      if (!known(container.heightMm)) missing.push(`Internal height (container ${type})`);
      else if (lower.heightMm + upper.heightMm > container.heightMm) {
        reasons.push(`Two layers would be ${Math.round(lower.heightMm + upper.heightMm)} mm high; the container ${type} is ${container.heightMm} mm high inside.`);
      }
    } else {
      missing.push(`Height of the two layers (${word(lower)} and ${word(upper)})`);
    }
    if (containerLoadKg !== null) {
      if (!known(container.payloadKg)) missing.push(`Payload (container ${type})`);
      else if (containerLoadKg > container.payloadKg) reasons.push(`The container would carry ${Math.round(containerLoadKg)} kg, over the payload of ${container.payloadKg} kg.`);
    } else {
      missing.push('The gross weight of everything in the container');
    }
  }

  const unique = (a: string[]) => [...new Set(a)];
  if (reasons.length) return { result: 'CANNOT_STACK', reasons: unique(reasons), missing: unique(missing) };
  if (missing.length) return { result: 'NOT_CHECKED', reasons: [], missing: unique(missing) };
  return { result: 'CAN_STACK', reasons: [], missing: [] };
}

/**
 * The manufacturer's verified data (when someone entered it) only ever makes the answer stricter: a limit it states and the
 * pair exceeds turns the answer into CANNOT STACK. Its silence (no data, or a value not entered) changes nothing here.
 */
export function withManufacturerRating(calc: StackPairCalculation, manufacturer: DrumStackingResult | null): StackPairCalculation {
  if (!manufacturer || manufacturer.violations.length === 0) return calc;
  return { result: 'CANNOT_STACK', reasons: [...new Set([...calc.reasons, ...manufacturer.violations])], missing: calc.missing };
}

/**
 * The one answer for one pair of drums in one container: calculated from size and weight, then the manufacturer's data when someone
 * entered it (stricter only). The plan evaluation, the stacking outlook of each drum and every screen read this, so they cannot differ.
 */
export function pairVerdict(
  lower: LoadUnit,
  upper: LoadUnit,
  dims: ContainerDims | null,
  loadKg: number | null,
  container: { typeCode: ContainerTypeCode; versions: readonly ContainerSafetyVersionView[] },
  at: Date
): StackPairCalculation {
  const maker = [lower, upper].some((u) => activeSafetyVersion(u.safetyVersions, at))
    ? drumStackingEligibility(
        { drumCode: lower.code, flangeMm: lower.lengthMm, outerWidthMm: lower.widthMm, loadedWeightKg: lower.grossWeightKg, versions: lower.safetyVersions ?? [] },
        { drumCode: upper.code, flangeMm: upper.lengthMm, outerWidthMm: upper.widthMm, loadedWeightKg: upper.grossWeightKg, versions: upper.safetyVersions ?? [] },
        { typeCode: container.typeCode, versions: container.versions },
        { orientation: 'UPRIGHT', tiers: 2, at }
      )
    : null;
  return withManufacturerRating(calculatedStack(lower, upper, dims, loadKg), maker);
}

export const STACKING_BASIS_NOTE = 'Calculated from size and weight; no manufacturer load rating.';
