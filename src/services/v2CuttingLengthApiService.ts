import { httpClient } from '../api/httpClient';
import type { DrumSelectionHandoffDto } from '../domain/v2CuttingLengthService';
import type { V2InquiryDto, V2InquiryLineDto } from './v2InquiryConfigurationApiService';

export interface V2CuttingLengthPlanDto {
  id: string;
  planId: string;
  versionNo: number;
  inquiryLineId: string;
  cuttingLengthRequirementId: string | null;
  configurationSnapshotId: string;
  configurationSnapshotVersionNo: number;
  configurationSnapshotIdString: string;
  nominalLengthM: number;
  tolerancePercent: number;
  toleranceMode: string;
  positiveTolerancePercent: number;
  negativeTolerancePercent: number;
  requestedDrumCount: number;
  minLengthM: number;
  maxLengthM: number;
  validationStatus: string;
  validationMessages: unknown;
  notes: string | null;
  actorContext: {
    userId: string | null;
    email: string | null;
    role: string | null;
  };
  capturedAt: string;
}

function cuttingPath(inquiryId: string, lineId: string, suffix = '') {
  return `/api/v2/inquiries/${encodeURIComponent(inquiryId)}/lines/${encodeURIComponent(lineId)}/cutting-plans${suffix}`;
}

export type CuttingPlanInput = {
  configurationSnapshotId?: string;
  nominalLengthM: number;
  tolerancePercent?: number;
  toleranceMode?: 'NONE' | 'POSITIVE' | 'NEGATIVE' | 'SYMMETRIC';
  positiveTolerancePercent?: number;
  negativeTolerancePercent?: number;
  requestedDrumCount?: number;
  addRequirement?: boolean;
  cuttingLengthRequirementId?: string;
  notes?: string;
};

export async function persistV2CuttingLengthPlan(
  token: string,
  inquiryId: string,
  lineId: string,
  input: CuttingPlanInput
): Promise<{
  inquiry: V2InquiryDto;
  line: V2InquiryLineDto;
  plan: V2CuttingLengthPlanDto;
  handoff: DrumSelectionHandoffDto;
}> {
  return httpClient.post(cuttingPath(inquiryId, lineId), input, { token });
}

export async function previewV2CuttingLengthPlan(
  token: string,
  inquiryId: string,
  lineId: string,
  input: CuttingPlanInput
): Promise<{ preview: true; persisted: false; validation: { validationStatus: string; validationMessages: unknown[] } }> {
  return httpClient.post(cuttingPath(inquiryId, lineId, '/preview'), input, { token });
}

export type { DrumSelectionHandoffDto };
