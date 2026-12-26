/**
 * Task 05A — V2 Cable Configuration production readiness helpers.
 * Single authority path: PG Cable Master + cableAuthority evaluate; no V1 imports.
 */
import { EXPECTED_OFFICIAL_CONFLICT_COUNT } from '../../../../server/bomConflictGovernanceService';
import { sotStatusForEntity } from '../../../../platform/masterDataSoT';
import type {
  CableRecordV2,
  SelectionStateV2,
  TechnicalValidationResultV2,
  ValidationOutcomeStatus,
} from '../types';
import { selectionsToConfig, type CableMasterSnapshotV2 } from '../../../../api/cableAuthorityMapping';

/** Governed configuration flow states (Task 05A §4). */
export type V2CableConfigurationFlowState =
  | 'VALID'
  | 'INVALID'
  | 'INCOMPLETE_ENGINEERING_DATA'
  | 'BLOCKED_ENGINEERING_APPROVAL'
  | 'CONFIGURATION_REQUIRED'
  | 'ENGINEERING_DATA_BLOCKED';

export type V2DownstreamStage =
  | 'cuttingLength'
  | 'drumSelection'
  | 'drumPlanSnapshot'
  | 'costing'
  | 'commercialPricing'
  | 'quotation';

export interface V2ActorContext {
  userId?: string | null;
  email?: string | null;
  role?: string | null;
  customerCode?: string | null;
}

export interface V2CableConfigurationSnapshot {
  snapshotId: string;
  capturedAt: string;
  cableMaterialNumber: string | null;
  itemCode: string | null;
  customerCode: string | null;
  selections: SelectionStateV2;
  configInput: ReturnType<typeof selectionsToConfig>;
  validationStatus: ValidationOutcomeStatus;
  flowState: V2CableConfigurationFlowState;
  engineeringStatus: string;
  summaryDescription: string;
  estimatedDiameterMm: number | null;
  estimatedWeightKgKm: number | null;
  catalogSource: 'POSTGRESQL' | 'LOCALSTORAGE_FALLBACK';
  catalogAuthoritative: boolean;
  actorContext?: V2ActorContext;
  bomGovernanceBlocked: boolean;
  unresolvedBomConflictCount: number;
  downstreamGates: Record<V2DownstreamStage, boolean>;
}

export function deriveFlowState(
  validation: Pick<TechnicalValidationResultV2, 'status' | 'isValid'>,
  catalogAuthoritative: boolean,
  bomGovernanceBlocked: boolean
): V2CableConfigurationFlowState {
  if (bomGovernanceBlocked && validation.status === 'EXISTING_APPROVED') {
    return 'ENGINEERING_DATA_BLOCKED';
  }
  switch (validation.status) {
    case 'EXISTING_APPROVED':
    case 'EXISTING_CABLE':
      return catalogAuthoritative ? 'VALID' : 'INCOMPLETE_ENGINEERING_DATA';
    case 'VALID_NEW_CABLE':
    case 'TECHNICALLY_VALID_NOT_MASTER':
      return 'BLOCKED_ENGINEERING_APPROVAL';
    case 'CONFIGURATION_REQUIRED':
      return 'INCOMPLETE_ENGINEERING_DATA';
    case 'INVALID_CONFIGURATION':
    default:
      return 'INVALID';
  }
}

/** Platform BOM governance boundary — no silent LS BOM fallback (Task 05A §5). */
export function assessBomGovernanceBoundary(
  unresolvedConflictCount: number = EXPECTED_OFFICIAL_CONFLICT_COUNT
): {
  blocked: boolean;
  reason: string;
  cableBomAuthority: string;
} {
  const bom = sotStatusForEntity('CableBomLine');
  const authority = bom?.status ?? 'POSTGRESQL_PRIMARY';
  const blocked = authority !== 'POSTGRESQL_SOT' && unresolvedConflictCount > 0;
  return {
    blocked,
    reason: blocked
      ? `ENGINEERING DATA BLOCKED — ${unresolvedConflictCount} unresolved Cable BOM governance conflicts; CableBomLine remains ${authority}.`
      : 'BOM governance clear for downstream costing.',
    cableBomAuthority: authority,
  };
}

export function evaluateDownstreamGates(input: {
  flowState: V2CableConfigurationFlowState;
  validationStatus: ValidationOutcomeStatus;
  catalogAuthoritative: boolean;
  bomGovernanceBlocked: boolean;
  matchingCable: CableRecordV2 | null;
}): Record<V2DownstreamStage, boolean> {
  const { catalogAuthoritative, bomGovernanceBlocked, matchingCable, validationStatus } = input;
  const hasResolvedCable = Boolean(matchingCable?.materialNumber);
  const cableResolved =
    (validationStatus === 'EXISTING_APPROVED' || validationStatus === 'EXISTING_CABLE') &&
    catalogAuthoritative &&
    hasResolvedCable;

  return {
    cuttingLength: cableResolved,
    drumSelection: cableResolved,
    drumPlanSnapshot: cableResolved,
    costing: cableResolved && !bomGovernanceBlocked,
    commercialPricing: cableResolved && !bomGovernanceBlocked,
    quotation: cableResolved && !bomGovernanceBlocked,
  };
}

export function buildConfigurationSnapshot(input: {
  selections: SelectionStateV2;
  validation: TechnicalValidationResultV2;
  catalogSource: 'POSTGRESQL' | 'LOCALSTORAGE_FALLBACK';
  catalogAuthoritative: boolean;
  actorContext?: V2ActorContext;
  unresolvedBomConflictCount?: number;
  capturedAt?: string;
  snapshotId?: string;
}): V2CableConfigurationSnapshot {
  const bom = assessBomGovernanceBoundary(input.unresolvedBomConflictCount);
  const flowState = deriveFlowState(input.validation, input.catalogAuthoritative, bom.blocked);
  const matching = input.validation.matchingCable;

  return {
    snapshotId: input.snapshotId ?? `v2cfg-${Date.now()}`,
    capturedAt: input.capturedAt ?? new Date().toISOString(),
    cableMaterialNumber: matching?.materialNumber ?? null,
    itemCode: matching?.itemCode ?? null,
    customerCode: matching?.customerCode ?? input.selections.customerCode ?? null,
    selections: input.selections,
    configInput: selectionsToConfig(input.selections),
    validationStatus: input.validation.status,
    flowState,
    engineeringStatus:
      flowState === 'VALID'
        ? matching?.approvedStatus ?? 'Released'
        : flowState === 'ENGINEERING_DATA_BLOCKED'
          ? 'ENGINEERING_DATA_BLOCKED'
          : input.validation.status,
    summaryDescription: input.validation.summaryDescription,
    estimatedDiameterMm: input.validation.estimatedDiameterMm,
    estimatedWeightKgKm: input.validation.estimatedWeightKgKm,
    catalogSource: input.catalogSource,
    catalogAuthoritative: input.catalogAuthoritative,
    actorContext: input.actorContext,
    bomGovernanceBlocked: bom.blocked,
    unresolvedBomConflictCount: input.unresolvedBomConflictCount ?? EXPECTED_OFFICIAL_CONFLICT_COUNT,
    downstreamGates: evaluateDownstreamGates({
      flowState,
      validationStatus: input.validation.status,
      catalogAuthoritative: input.catalogAuthoritative,
      bomGovernanceBlocked: bom.blocked,
      matchingCable: matching,
    }),
  };
}

export function canProceedToDownstream(
  snapshot: V2CableConfigurationSnapshot,
  stage: V2DownstreamStage
): boolean {
  return snapshot.downstreamGates[stage] === true;
}

/** Map server cableAuthority snapshots for evaluate API merge. */
export function mergeServerCableMatches(
  decisionMatches: CableMasterSnapshotV2[] | undefined,
  decisionCable: CableMasterSnapshotV2 | undefined
): CableMasterSnapshotV2[] {
  if (decisionMatches?.length) return decisionMatches;
  if (decisionCable) return [decisionCable];
  return [];
}
