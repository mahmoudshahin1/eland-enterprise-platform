import { readAccessToken } from '../auth/tokenStorage';
import type { ConfiguratorSelections } from '../domain/cableConfigurator/cableConfiguratorFields';
import type { ConfiguratorVerdict, SectionStatus } from '../domain/cableConfigurator/cableConfiguratorEngine';

/** Client for the configurator endpoints. Errors keep the server's field errors so the form can show them per field. */

export interface ConfiguratorCatalogMatchDto {
  materialNumber: string;
  description: string;
  weightKgKm: number | null;
  outerDiameterMm: number | null;
}

export interface ConfiguratorEvaluationDto {
  validation: { ok: boolean; errors: Record<string, string>; warnings: Record<string, string> };
  verdict: ConfiguratorVerdict;
  construction: string;
  sections: SectionStatus[];
  matches: ConfiguratorCatalogMatchDto[];
  matchTotal: number;
  catalogTotal: number;
  /** Present when evaluated with `withFacets`: option value -> released cables that still match. */
  facets?: Partial<Record<string, Record<string, number>>>;
  partialMatchTotal?: number;
}

export interface SendToTechnicalOfficePayload {
  selections: ConfiguratorSelections;
  requesterName: string;
  requesterEmail: string;
  company: string;
  notes?: string;
  quantity?: number;
  /** rc8: total metres of this line; drums + cutting only when the customer planned them. */
  totalLengthMeters?: number;
  drums?: number;
  cuttingLengthMeters?: number;
  requestAnyway?: boolean;
}

export interface TechnicalOfficeRequestDto {
  requestNumber: string;
  status: 'Submitted';
  construction: string;
  inquiryId: string;
  lineId: string;
  lineNumber: number;
}

export class ConfiguratorApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined,
    readonly fieldErrors: Record<string, string>
  ) {
    super(message);
    this.name = 'ConfiguratorApiError';
  }
}

async function postJson<T>(url: string, body: unknown, token: string | null | undefined, signal?: AbortSignal): Promise<T> {
  const bearer = token || readAccessToken();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const details = (payload.details ?? {}) as { fieldErrors?: Record<string, string> };
    throw new ConfiguratorApiError(
      typeof payload.error === 'string' ? payload.error : `Request failed (${res.status}).`,
      res.status,
      typeof payload.code === 'string' ? payload.code : undefined,
      details.fieldErrors ?? {}
    );
  }
  return payload as T;
}

export function evaluateConfiguration(
  selections: ConfiguratorSelections,
  token: string | null | undefined,
  signal?: AbortSignal,
  opts?: { withFacets?: boolean }
): Promise<ConfiguratorEvaluationDto> {
  return postJson<ConfiguratorEvaluationDto>('/api/cables/evaluate', { selections, withFacets: Boolean(opts?.withFacets) }, token, signal);
}

export async function sendToTechnicalOffice(
  inquiryId: string,
  payload: SendToTechnicalOfficePayload,
  token: string | null | undefined
): Promise<TechnicalOfficeRequestDto> {
  const result = await postJson<{ request: TechnicalOfficeRequestDto }>(
    `/api/inquiries/${encodeURIComponent(inquiryId)}/technical-office-requests`,
    payload,
    token
  );
  return result.request;
}
