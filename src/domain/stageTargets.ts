export type SlaStageKey = 'TECHNICAL_OFFICE' | 'COSTING' | 'PRE_QUOTATION_PLANNING_RESERVED';

export interface StageTargetDefinition {
  key: SlaStageKey;
  label: string;
  targetHours: number;
  activeInPreQuotationWorkflow: boolean;
}

export const STAGE_TARGETS: Record<SlaStageKey, StageTargetDefinition> = {
  TECHNICAL_OFFICE: {
    key: 'TECHNICAL_OFFICE',
    label: 'Technical Office',
    targetHours: 24,
    activeInPreQuotationWorkflow: true,
  },
  COSTING: {
    key: 'COSTING',
    label: 'Costing',
    targetHours: 48,
    activeInPreQuotationWorkflow: true,
  },
  PRE_QUOTATION_PLANNING_RESERVED: {
    key: 'PRE_QUOTATION_PLANNING_RESERVED',
    label: 'Planning (Reserved)',
    targetHours: 48,
    activeInPreQuotationWorkflow: false,
  },
};

export function stageTargetForCustomCableState(customCableState: string | null | undefined): StageTargetDefinition | null {
  switch (customCableState) {
    case 'SUBMITTED_TO_TO':
    case 'TO_IN_REVIEW':
    case 'CABLE_CREATED':
    case 'RETURNED_TO_TO':
      return STAGE_TARGETS.TECHNICAL_OFFICE;
    case 'COSTING_IN_PROGRESS':
    case 'COSTING_APPROVAL':
      return STAGE_TARGETS.COSTING;
    default:
      return null;
  }
}

export interface StageSlaEvaluation {
  stageKey: SlaStageKey | null;
  targetHours: number | null;
  elapsedHours: number;
  remainingHours: number | null;
  status: 'ON_TRACK' | 'AT_RISK' | 'BREACHED' | 'INACTIVE';
}

export function computeStageSla(
  stageEnteredAt: Date | string | null | undefined,
  customCableState: string | null | undefined,
  now = new Date()
): StageSlaEvaluation {
  const target = stageTargetForCustomCableState(customCableState);
  if (!target || !target.activeInPreQuotationWorkflow || !stageEnteredAt) {
    return {
      stageKey: target?.key ?? null,
      targetHours: target?.targetHours ?? null,
      elapsedHours: 0,
      remainingHours: null,
      status: 'INACTIVE',
    };
  }
  const entered = stageEnteredAt instanceof Date ? stageEnteredAt : new Date(stageEnteredAt);
  const elapsedMs = Math.max(0, now.getTime() - entered.getTime());
  const elapsedHours = Math.round((elapsedMs / 3_600_000) * 10) / 10;
  const remainingHours = Math.round((target.targetHours - elapsedHours) * 10) / 10;
  const status =
    elapsedHours >= target.targetHours
      ? 'BREACHED'
      : elapsedHours >= target.targetHours * 0.75
        ? 'AT_RISK'
        : 'ON_TRACK';
  return {
    stageKey: target.key,
    targetHours: target.targetHours,
    elapsedHours,
    remainingHours,
    status,
  };
}
