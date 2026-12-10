/** Client view of the CostSheet part of a costing result (calculate-cost response, stored snapshot or Validation preview). */
import type { CostSheetGateResult } from '../../../domain/costing/costSheetGates';
import type { CostSheetEstimateInput, CostSheetEstimateResult } from '../../../domain/costing/costSheetTypes';

export interface CostSheetBreakdownDto {
  input: CostSheetEstimateInput | null;
  result: CostSheetEstimateResult | null;
  errors: Array<{ code: string; message: string }>;
  assumedDrumPlan: boolean;
  freightIncluded: boolean;
  incoterm: string | null;
  warnings: string[];
}

/** Subset of a costing result the breakdown and gate views read. */
export interface CostSheetPreviewDto {
  status?: string;
  currency?: string;
  blockingReasons?: string[];
  gates?: CostSheetGateResult[];
  costSheet?: CostSheetBreakdownDto;
  assumedDrumPlan?: boolean;
  freightIncluded?: boolean;
  calculationWarnings?: string[];
}

/** Narrows an unknown API payload to the preview view without trusting its shape beyond the fields read. */
export function asCostSheetPreview(value: unknown): CostSheetPreviewDto | null {
  return value && typeof value === 'object' ? (value as CostSheetPreviewDto) : null;
}
