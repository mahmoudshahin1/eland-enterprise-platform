import {
  activeSafetyVersion,
  blank,
  type CheckVerdict,
  type ContainerSafetyVersionView,
  type DrumOrientation,
  type DrumSafetyVersionView,
  STACK_ON_ANY_DRUM,
} from './safetyTypes';

/**
 * R13-7A: may one drum be stacked on another, in a given container?
 *
 * The answer comes only from VERIFIED safety data the manufacturer's document backs. A drum's size alone (a small
 * flange, say) never makes it eligible. A missing value is UNKNOWN and names the field; a stated limit that is exceeded
 * is NOT_ELIGIBLE, whatever else is missing. ELIGIBLE needs every value present and every limit respected.
 * (Step 8A shows the calculated stacking result CAN STACK / CANNOT STACK / NOT CHECKED to the user; this function is the
 * safety input to it.)
 */

export interface DrumStackingDrum {
  drumCode: string;
  flangeMm: number | null;
  outerWidthMm: number | null;
  /** The drum with its cable on it, in kg; null = not known. */
  loadedWeightKg: number | null;
  versions: readonly DrumSafetyVersionView[];
}

export interface ContainerStackingInput {
  typeCode: string;
  versions: readonly ContainerSafetyVersionView[];
}

export interface DrumStackingOptions {
  orientation?: DrumOrientation;
  /** Tiers in the stack, the two drums included (default 2). */
  tiers?: number;
  /** Weight of further tiers above the upper drum, in kg. */
  extraLoadAboveKg?: number;
  at?: Date;
}

export interface DrumStackingResult {
  result: CheckVerdict;
  /** Limits that are exceeded or not permitted (NOT_ELIGIBLE). */
  violations: string[];
  /** The values nobody entered (UNKNOWN), each naming the field and the record. */
  missing: string[];
}

function tierHeightMm(drum: DrumStackingDrum, orientation: DrumOrientation): number | null {
  const v = orientation === 'UPRIGHT' ? drum.flangeMm : drum.outerWidthMm;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

export function drumStackingEligibility(
  lower: DrumStackingDrum,
  upper: DrumStackingDrum,
  container: ContainerStackingInput | null,
  options: DrumStackingOptions = {}
): DrumStackingResult {
  const at = options.at ?? new Date();
  const orientation = options.orientation ?? 'ON_SIDE';
  const tiers = options.tiers ?? 2;
  const violations: string[] = [];
  const missing: string[] = [];

  const lowerV = activeSafetyVersion(lower.versions, at);
  const upperV = activeSafetyVersion(upper.versions, at);
  if (!lowerV) missing.push(`Verified safety data for drum ${lower.drumCode}`);
  if (!upperV) missing.push(`Verified safety data for drum ${upper.drumCode}`);

  if (lowerV) {
    const who = `drum ${lower.drumCode}`;
    if (lowerV.stackingPermitted === null) missing.push(`Stacking permitted (${who})`);
    else if (lowerV.stackingPermitted === false) violations.push(`The manufacturer does not permit stacking on ${who}.`);
    if (blank(lowerV.stackingInstructionRef)) missing.push(`Stacking instruction reference (${who})`);
    if (blank(lowerV.supportArrangement)) missing.push(`Support arrangement (${who})`);
    if (blank(lowerV.approvedSecuringMethod)) missing.push(`Approved securing method (${who})`);
    if (lowerV.maxVerticalLoadKg === null) missing.push(`Maximum vertical load (${who})`);
    else if (upper.loadedWeightKg !== null) {
      const load = upper.loadedWeightKg + (options.extraLoadAboveKg ?? 0);
      if (load > lowerV.maxVerticalLoadKg) violations.push(`The load on ${who} is ${load} kg, over its maximum vertical load of ${lowerV.maxVerticalLoadKg} kg.`);
    }
    if (lowerV.maxTiers === null) missing.push(`Maximum tiers (${who})`);
    else if (tiers > lowerV.maxTiers) violations.push(`${tiers} tiers is more than the ${lowerV.maxTiers} the manufacturer allows for ${who}.`);
    if (!lowerV.permittedOrientations || lowerV.permittedOrientations.length === 0) missing.push(`Permitted orientation (${who})`);
    else if (!lowerV.permittedOrientations.includes(orientation)) violations.push(`${who} may not be stacked ${orientation === 'ON_SIDE' ? 'lying on its side' : 'upright'}.`);
  }
  if (upper.loadedWeightKg === null) missing.push(`Loaded weight of drum ${upper.drumCode}`);

  if (upperV) {
    const who = `drum ${upper.drumCode}`;
    if (upperV.stackingPermitted === null) missing.push(`Stacking permitted (${who})`);
    else if (upperV.stackingPermitted === false) violations.push(`The manufacturer does not permit stacking ${who}.`);
    if (upperV.canBeStackedOn === null) missing.push(`Can be stacked on (${who})`);
    else if (!upperV.canBeStackedOn.includes(STACK_ON_ANY_DRUM) && !upperV.canBeStackedOn.includes(lower.drumCode)) {
      violations.push(`${who} is not approved to be stacked on drum ${lower.drumCode}.`);
    }
    if (upperV.maxTiers === null) missing.push(`Maximum tiers (${who})`);
    else if (tiers > upperV.maxTiers) violations.push(`${tiers} tiers is more than the ${upperV.maxTiers} the manufacturer allows for ${who}.`);
    if (!upperV.permittedOrientations || upperV.permittedOrientations.length === 0) missing.push(`Permitted orientation (${who})`);
    else if (!upperV.permittedOrientations.includes(orientation)) violations.push(`${who} may not be stacked ${orientation === 'ON_SIDE' ? 'lying on its side' : 'upright'}.`);
  }

  // The container: the stack must stand inside it and pass the door.
  const spec = container ? activeSafetyVersion(container.versions, at) : null;
  if (!spec) {
    missing.push(`Verified safety data for container type ${container?.typeCode ?? '(none chosen)'}`);
  } else {
    const lowerH = tierHeightMm(lower, orientation);
    const upperH = tierHeightMm(upper, orientation);
    if (lowerH === null) missing.push(`${orientation === 'UPRIGHT' ? 'Flange' : 'Outer width'} of drum ${lower.drumCode}`);
    if (upperH === null) missing.push(`${orientation === 'UPRIGHT' ? 'Flange' : 'Outer width'} of drum ${upper.drumCode}`);
    if (lowerH !== null && upperH !== null) {
      const stack = lowerH + (tiers - 1) * upperH;
      if (spec.internalHeightMm === null) missing.push(`Internal height (container ${container?.typeCode})`);
      else if (stack > spec.internalHeightMm) violations.push(`The stack is ${stack} mm high, over the internal height of ${spec.internalHeightMm} mm.`);
      if (spec.doorHeightMm === null) missing.push(`Door height (container ${container?.typeCode})`);
      else if (spec.loadingClearanceMm === null) missing.push(`Loading clearance (container ${container?.typeCode})`);
      else if (stack > spec.doorHeightMm - spec.loadingClearanceMm) {
        violations.push(`The stack is ${stack} mm high, over the door height of ${spec.doorHeightMm} mm less the ${spec.loadingClearanceMm} mm loading clearance.`);
      }
    }
  }

  const result: CheckVerdict = violations.length ? 'NOT_ELIGIBLE' : missing.length ? 'UNKNOWN' : 'ELIGIBLE';
  return { result, violations, missing };
}
