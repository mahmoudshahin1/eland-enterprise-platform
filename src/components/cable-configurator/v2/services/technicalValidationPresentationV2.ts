import type { CableAuthorityDecisionDto } from '../../../../api/cableAuthorityApi';
import { describeCableConstruction } from '../../../../domain/cableParameterRules';
import { CableRecordV2, SelectionStateV2, TechnicalValidationResultV2, ValidationErrorV2 } from '../types';
import { validateCableConfigurationV2 } from './iecPrototypeValidationV2';

function prototypeWarnings(selections: SelectionStateV2): ValidationErrorV2[] {
  const { isValid, errors, warnings } = validateCableConfigurationV2(selections);
  return [
    ...warnings,
    ...(!isValid
      ? errors.map((e) => ({ ...e, severity: 'warning' as const, message: `[Prototype IEC note] ${e.message}` }))
      : []),
  ];
}

/**
 * Maps a backend Cable Authority decision onto the V2 result model.
 * Does not execute Cable Authority. Diameter and weight are only ever a real Cable Master value; a configuration
 * without a catalog cable has none (no estimate is invented).
 */
export function presentCableAuthorityDecision(
  selections: SelectionStateV2,
  decision: CableAuthorityDecisionDto,
  allMasterRecords: CableRecordV2[] = []
): TechnicalValidationResultV2 {
  const summaryDesc = describeCableConstruction(selections);
  const warnings = prototypeWarnings(selections);
  const noCable = { matchingCable: null, similarCables: [], estimatedDiameterMm: null, estimatedWeightKgKm: null };
  const failed = () => decision.failedRules.map((r) => ({ field: r.field, message: r.message, severity: 'error' as const }));

  if (decision.code === 'CONFIGURATION_REQUIRED' || decision.code === 'INVALID_CONFIGURATION') {
    return { status: decision.code, isValid: false, errors: failed(), warnings, summaryDescription: summaryDesc, ...noCable };
  }

  if (decision.code === 'EXISTING_CABLE') {
    const matching = decision.cable ? allMasterRecords.find((r) => r.materialNumber === decision.cable?.materialNumber) || null : null;
    return {
      status: 'EXISTING_APPROVED',
      isValid: true,
      errors: [],
      warnings,
      matchingCable: matching,
      similarCables: [],
      summaryDescription: matching?.description || summaryDesc,
      estimatedDiameterMm: matching?.outerDiameterMm ?? null,
      estimatedWeightKgKm: matching?.approxWeightKgKm ?? null,
    };
  }

  return { status: 'VALID_NEW_CABLE', isValid: true, errors: [], warnings, summaryDescription: summaryDesc, ...noCable };
}

/** IEC notes only — used before the first evaluate API response. Not an authority result. */
export function presentPendingCableValidation(selections: SelectionStateV2): TechnicalValidationResultV2 {
  return {
    status: 'CONFIGURATION_REQUIRED',
    isValid: false,
    errors: [],
    warnings: prototypeWarnings(selections),
    matchingCable: null,
    similarCables: [],
    summaryDescription: describeCableConstruction(selections),
    estimatedDiameterMm: null,
    estimatedWeightKgKm: null,
  };
}
