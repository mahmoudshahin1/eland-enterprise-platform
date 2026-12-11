export type DrumCompatibilityRule = {
  cableFamily: string | null;
  voltage: string | null;
  minDiameter: number | null;
  maxDiameter: number | null;
  maxLength: number | null;
  maxWeight: number | null;
  customerCode: string | null;
  drumCode: string | null;
};

export type DrumCompatibilityInput = {
  cableFamily?: string | null;
  voltage?: string | null;
  diameterMm?: number | null;
  cuttingLengthM?: number | null;
  cableWeightKgKm?: number | null;
  customerCode?: string | null;
};

export type CompatibleDrum = { drumCode: string };

function normalized(value: string | null | undefined) {
  return String(value || '').trim().toUpperCase();
}

function equalsOrWildcard(ruleValue: string | null, inputValue: string | null | undefined) {
  return !ruleValue || normalized(ruleValue) === normalized(inputValue);
}

function withinMin(value: number | null | undefined, min: number | null) {
  return min == null || (value != null && Number.isFinite(value) && value >= min);
}

function withinMax(value: number | null | undefined, max: number | null) {
  return max == null || (value != null && Number.isFinite(value) && value <= max);
}

function ruleMatchesContext(rule: DrumCompatibilityRule, input: DrumCompatibilityInput) {
  return (
    equalsOrWildcard(rule.cableFamily, input.cableFamily) &&
    equalsOrWildcard(rule.voltage, input.voltage) &&
    equalsOrWildcard(rule.customerCode, input.customerCode)
  );
}

function ruleAllowsDrum(rule: DrumCompatibilityRule, drumCode: string, input: DrumCompatibilityInput) {
  return (
    (!rule.drumCode || normalized(rule.drumCode) === normalized(drumCode)) &&
    withinMin(input.diameterMm, rule.minDiameter) &&
    withinMax(input.diameterMm, rule.maxDiameter) &&
    withinMax(input.cuttingLengthM, rule.maxLength) &&
    withinMax(input.cableWeightKgKm, rule.maxWeight)
  );
}

/**
 * Apply the governed drum compatibility table without changing legacy behavior
 * when no rule is applicable to the current cable/customer context.
 */
export function filterDrumsByCompatibility<T extends CompatibleDrum>(
  drums: T[],
  rules: DrumCompatibilityRule[],
  input: DrumCompatibilityInput
) {
  const applicableRules = rules.filter((rule) => ruleMatchesContext(rule, input));
  if (applicableRules.length === 0) {
    return { drums, applied: false, excludedDrumCodes: [] as string[] };
  }

  const allowedCodes = new Set(
    drums
      .filter((drum) => applicableRules.some((rule) => ruleAllowsDrum(rule, drum.drumCode, input)))
      .map((drum) => normalized(drum.drumCode))
  );
  return {
    drums: drums.filter((drum) => allowedCodes.has(normalized(drum.drumCode))),
    applied: true,
    excludedDrumCodes: drums.filter((drum) => !allowedCodes.has(normalized(drum.drumCode))).map((drum) => drum.drumCode),
  };
}
