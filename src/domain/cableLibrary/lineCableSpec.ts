/**
 * The specs of a cable that is not in the Cable Master, kept on its quotation line (pure).
 *
 * They live in the line's `configurationPayload` JSON. Diameter and weight sit at the top level under the
 * VIP keys `outerDiameterMm` and `approxWeightKgKm`, where the drum suggestion and the container study read
 * them; the other parameters sit under `cableSpec`.
 */
import { cleanCableParams, type CableParams } from './cableParameters';

export const LINE_SPEC_KEY = 'cableSpec';

export type LineSpecOrigin = 'DESIGN_FILE' | 'MANUAL' | 'MATCH' | 'PARAMETERS';

export interface LineCableSpec {
  params: CableParams;
  origin: LineSpecOrigin;
  /** The file the specs were read from. */
  fileName?: string | null;
  /** The library cable the engineer started from ("Use this" on a cable that is not a Cable Master cable). */
  matchedFrom?: { source: string; id: string; reference?: string | null; matchPercent?: number | null } | null;
  updatedAt?: string;
  updatedBy?: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function readLineCableSpec(configurationPayload: unknown): LineCableSpec | null {
  const payload = asRecord(configurationPayload);
  if (!payload) return null;
  const spec = asRecord(payload[LINE_SPEC_KEY]);
  const params = cleanCableParams({
    ...(spec?.params && typeof spec.params === 'object' ? (spec.params as object) : {}),
    outerDiameterMm: payload.outerDiameterMm,
    approxWeightKgKm: payload.approxWeightKgKm,
  });
  if (!spec && Object.keys(params).length === 0) return null;
  const origin = String(spec?.origin || 'MANUAL') as LineSpecOrigin;
  return {
    params,
    origin,
    fileName: typeof spec?.fileName === 'string' ? spec.fileName : null,
    matchedFrom: (asRecord(spec?.matchedFrom) as LineCableSpec['matchedFrom']) ?? null,
    updatedAt: typeof spec?.updatedAt === 'string' ? spec.updatedAt : undefined,
    updatedBy: typeof spec?.updatedBy === 'string' ? spec.updatedBy : null,
  };
}

/** The payload with the spec written in; every other key of the payload is kept. */
export function writeLineCableSpec(configurationPayload: unknown, spec: LineCableSpec): Record<string, unknown> {
  const payload = { ...(asRecord(configurationPayload) ?? {}) };
  const params = cleanCableParams(spec.params);
  const { outerDiameterMm, approxWeightKgKm, ...rest } = params;
  if (outerDiameterMm) payload.outerDiameterMm = outerDiameterMm;
  else delete payload.outerDiameterMm;
  if (approxWeightKgKm) payload.approxWeightKgKm = approxWeightKgKm;
  else delete payload.approxWeightKgKm;
  payload[LINE_SPEC_KEY] = {
    params: rest,
    origin: spec.origin,
    fileName: spec.fileName ?? null,
    matchedFrom: spec.matchedFrom ?? null,
    updatedAt: spec.updatedAt ?? new Date().toISOString(),
    updatedBy: spec.updatedBy ?? null,
  };
  return payload;
}
