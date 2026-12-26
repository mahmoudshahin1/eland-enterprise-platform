import type { Response } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { ImportFileSecurityError } from '../services/importFileSecurity';

export interface MappedHttpError {
  status: number;
  body: {
    error: string;
    code: string;
    details?: Record<string, unknown>;
  };
}

const VALIDATION_422_CODES = new Set([
  'VALIDATION_FAILED',
  'REASON_REQUIRED',
  'ASSIGNEE_REQUIRED',
  'DATA_REQUIRED',
  'BUSINESS_RULE_REQUIRED',
  'CONFIGURATION_REQUIRED',
  'INVALID_CONFIGURATION',
  'PRICE_NOT_CONFIGURED',
  'TECHNICALLY_VALID_NOT_MASTER',
  'EXISTING_CABLE',
  'INVALID_PARAMETERS',
  'APPROVAL_BLOCKED_INVALID_COMPATIBILITY',
  'INVALID_WORKFLOW_TRANSITION',
  'EMPTY_SELECTION',
  'IMPORT_VALIDATION_FAILED',
  'INVALID_DECISION_EVIDENCE',
  'APPROVAL_BLOCKED_NO_GOVERNED_WEIGHT',
  'INVALID_PROCESS_STAGE',
]);

function extractDetails(err: unknown): Record<string, unknown> | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as Record<string, unknown>;
  const base =
    record.details && typeof record.details === 'object' && !Array.isArray(record.details)
      ? { ...(record.details as Record<string, unknown>) }
      : {};
  if ('errors' in record && record.errors !== undefined) base.errors = record.errors;
  if ('preview' in record && record.preview !== undefined) base.preview = record.preview;
  return Object.keys(base).length > 0 ? base : undefined;
}

/**
 * Normalizes DomainError and coded repository/service errors to canonical REST
 * HTTP status codes and JSON `code` fields per PLAN.md Section 6A.
 */
export function mapErrorToHttp(
  err: unknown,
  options?: { fallbackMessage?: string; authenticated?: boolean }
): MappedHttpError {
  const fallbackMessage = options?.fallbackMessage || 'Request failed.';
  const e = (err && typeof err === 'object' ? err : {}) as {
    code?: unknown;
    message?: unknown;
  };
  const rawCode = typeof e.code === 'string' ? e.code.trim() : '';
  const message =
    typeof e.message === 'string' && e.message.trim()
      ? e.message
      : fallbackMessage;
  const details = extractDetails(err);

  // A file that is refused before it is opened: its own words say what to do with it.
  if (err instanceof ImportFileSecurityError) return { status: 422, body: { error: message, code: rawCode } };

  // If the actor is already authenticated, UNAUTHORIZED from legacy helpers means missing permission (403 FORBIDDEN).
  const effectiveCode =
    rawCode === 'UNAUTHORIZED' && options?.authenticated ? 'FORBIDDEN' : rawCode;

  if (effectiveCode === 'UNAUTHORIZED') {
    return {
      status: 401,
      body: { error: message, code: 'UNAUTHORIZED', ...(details ? { details } : {}) },
    };
  }

  if (effectiveCode === 'FORBIDDEN' || effectiveCode === 'NOT_HOLDER' || effectiveCode === 'NOT_IN_TEAM') {
    const mergedDetails =
      effectiveCode === 'FORBIDDEN' ? details : { ...(details || {}), code: effectiveCode };
    return {
      status: 403,
      body: {
        error: message,
        code: 'FORBIDDEN',
        ...(mergedDetails ? { details: mergedDetails } : {}),
      },
    };
  }

  if (effectiveCode === 'NOT_FOUND') {
    return {
      status: 404,
      body: { error: message, code: 'NOT_FOUND', ...(details ? { details } : {}) },
    };
  }

  if (effectiveCode === 'CONFLICT' || effectiveCode === 'INVALID_STATE') {
    const mergedDetails =
      effectiveCode === 'CONFLICT' ? details : { ...(details || {}), code: effectiveCode };
    return {
      status: 409,
      body: {
        error: message,
        code: 'CONFLICT',
        ...(mergedDetails ? { details: mergedDetails } : {}),
      },
    };
  }

  if (VALIDATION_422_CODES.has(effectiveCode)) {
    const mergedDetails = { ...(details || {}), code: effectiveCode };
    return {
      status: 422,
      body: {
        error: message,
        code: 'UNPROCESSABLE_ENTITY',
        details: mergedDetails,
      },
    };
  }

  if (effectiveCode === 'DB_UNAVAILABLE') {
    return {
      status: 503,
      body: { error: message, code: 'DB_UNAVAILABLE', ...(details ? { details } : {}) },
    };
  }

  if (err instanceof DomainError) {
    return {
      status: 422,
      body: {
        error: message,
        code: 'UNPROCESSABLE_ENTITY',
        details: { ...(details || {}), code: err.code },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: message,
      code: rawCode || 'INTERNAL',
      ...(details ? { details } : {}),
    },
  };
}

export function sendHttpError(
  res: Pick<Response, 'status'>,
  err: unknown,
  options?: { fallbackMessage?: string; authenticated?: boolean }
): Response {
  const mapped = mapErrorToHttp(err, options);
  return res.status(mapped.status).json(mapped.body);
}
