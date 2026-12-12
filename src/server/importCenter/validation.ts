// Import Center (generic import framework): per-row validation.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 6.

import { FIELD_CATALOG, type ImportDataType } from './fieldCatalog';
import { normalizeBoolean, normalizeDate, normalizeDecimal } from './normalize';

export type IssueSeverity = 'ERROR' | 'WARNING' | 'INFO';

export interface RowIssue {
  severity: IssueSeverity;
  code: string;
  field?: string;
  message: string;
  value?: string;
}

const MAX_TEXT_LENGTH = 500;

export interface RecordStatusResult {
  status: 'ACTIVE' | 'INACTIVE' | 'REVIEW';
  issue?: RowIssue;
}

/**
 * D5 (locked business decision): 'Valid' + not Blocked -> ACTIVE. Blocked (regardless of the
 * status text) -> INACTIVE. Anything else ('Defined', blank, an unrecognized value) -> REVIEW,
 * with a WARNING so the row is reviewable, never a silent ACTIVE. This is the only place a row's
 * RecordStatus is decided; nothing downstream in the pipeline writes 'ACTIVE' by default.
 */
export function mapRecordStatus(sourceStatus: unknown, blocked: unknown): RecordStatusResult {
  const isBlocked = normalizeBoolean(blocked as never);
  if (isBlocked) return { status: 'INACTIVE' };

  const statusText = sourceStatus === null || sourceStatus === undefined ? '' : String(sourceStatus).trim().toLowerCase();
  if (statusText === 'valid') return { status: 'ACTIVE' };

  return {
    status: 'REVIEW',
    issue: {
      severity: 'WARNING',
      code: 'STATUS_REQUIRES_REVIEW',
      field: 'status',
      message: `Source status "${sourceStatus ?? ''}" is neither 'Valid' (and not Blocked) nor explicitly Blocked; this row needs review, not a silent ACTIVE.`,
      value: sourceStatus === null || sourceStatus === undefined ? '' : String(sourceStatus),
    },
  };
}

/**
 * Validates one already-normalized row against its data type's field catalog. `mode: 'stage'`
 * checks only what is needed to accept the row into staging (requiredFor includes 'stage'); the
 * stricter create/update requirements (D1/D2's itemCode, customerCode, drum dimensions, ...) are
 * enforced later, at promotion time (Task 9), where a missing field means the row is skipped with
 * CREATE_REQUIRES_FIELD rather than rejected from staging entirely -- staging should keep every
 * row the source file had, confirmed-mapped or not, for audit and later remapping.
 */
export function validateRow(
  dataType: ImportDataType,
  normalized: Record<string, unknown>,
  ctx: { mode: 'stage' }
): RowIssue[] {
  const catalog = FIELD_CATALOG[dataType];
  const issues: RowIssue[] = [];

  for (const field of catalog.fields) {
    const value = normalized[field.key];
    const isBlank = value === null || value === undefined || value === '';
    const stageRequired = field.requiredFor.includes('stage') || field.primaryKeyPart;

    if (stageRequired && isBlank) {
      issues.push({
        severity: 'ERROR',
        code: 'MISSING_REQUIRED',
        field: field.key,
        message: `${field.label} is required and was not found or confirmed in this row.`,
      });
      continue;
    }
    if (isBlank) continue;

    if (field.valueType === 'decimal' || field.valueType === 'integer') {
      const decimal = normalizeDecimal(value as never);
      if (decimal === null) {
        issues.push({
          severity: 'ERROR',
          code: 'INVALID_NUMBER',
          field: field.key,
          message: `${field.label} ("${value}") is not a valid number.`,
          value: String(value),
        });
      } else if (Number(decimal) < 0) {
        issues.push({
          severity: 'WARNING',
          code: 'NEGATIVE_VALUE',
          field: field.key,
          message: `${field.label} is negative (${decimal}); confirm this is expected.`,
          value: decimal,
        });
      }
    }

    if (field.valueType === 'date') {
      const date = normalizeDate(value as never);
      if (date.issue === 'INVALID_DATE') {
        issues.push({
          severity: 'ERROR',
          code: 'INVALID_DATE',
          field: field.key,
          message: `${field.label} ("${value}") is not a valid date.`,
          value: String(value),
        });
      }
    }

    if (field.valueType === 'text' && typeof value === 'string' && value.length > MAX_TEXT_LENGTH) {
      issues.push({
        severity: 'WARNING',
        code: 'VALUE_TOO_LONG',
        field: field.key,
        message: `${field.label} is ${value.length} characters, over the ${MAX_TEXT_LENGTH}-character guideline.`,
      });
    }

    if (field.key === 'blocked' && normalizeBoolean(value as never)) {
      issues.push({
        severity: 'WARNING',
        code: 'BLOCKED_IN_SOURCE',
        field: field.key,
        message: 'This record is marked Blocked in the source file.',
      });
    }
  }

  if ('status' in normalized || 'blocked' in normalized) {
    const statusResult = mapRecordStatus(normalized.status, normalized.blocked);
    if (statusResult.issue) issues.push(statusResult.issue);
  }

  return issues;
}
