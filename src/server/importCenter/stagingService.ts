// Import Center (generic import framework): the staging job.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 6.
//
// Streams one sheet's rows into ImportSourceRow + ValidationIssue, chunk by chunk, so a
// 400,000-row sheet costs the same memory as a 2,000-row one. Every column's value -- mapped or
// not -- is kept in rawJson; only the confirmed-mapped columns are normalized into normalizedJson.
// Re-running this on the same sheet first clears its previously staged rows, so staging is always
// idempotent for a given mapping.

import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { isCancelRequested, updateJobProgress } from '../jobs/jobQueue';
import { safeStoragePath } from './fileIntake';
import { readRows, type WorkbookFile } from './workbookReader';
import { normalizeBoolean, normalizeCode, normalizeDate, normalizeDecimal, type CellValue } from './normalize';
import type { ColumnProfile } from './discovery';
import { FIELD_CATALOG, type ImportDataType } from './fieldCatalog';
import { validateRow, type IssueSeverity } from './validation';

export interface SheetCounts {
  source: number;
  valid: number;
  warning: number;
  error: number;
  duplicate: number;
  skipped: number;
}

function cellToString(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function normalizeForField(valueType: string, raw: CellValue): unknown {
  switch (valueType) {
    case 'code':
      return normalizeCode(raw);
    case 'decimal':
    case 'integer':
      return normalizeDecimal(raw);
    case 'date':
      return normalizeDate(raw).value;
    case 'boolean':
      return normalizeBoolean(raw);
    default:
      return cellToString(raw);
  }
}

async function resolveSheetFile(sheetId: string): Promise<{
  file: WorkbookFile;
  sheetIndex: number;
  headerRowNumber: number;
  dataType: ImportDataType;
  columns: ColumnProfile[];
  mapping: Map<string, string>;
}> {
  const prisma = getPrisma()!;
  const sheet = await prisma.importSourceSheet.findUnique({
    where: { id: sheetId },
    include: { file: { include: { storedFile: true } } },
  });
  if (!sheet) throw issue('NOT_FOUND', 'Import Center sheet not found.');

  const dataType = (sheet.selectedDataType || sheet.detectedDataType) as ImportDataType | null;
  if (!dataType || !FIELD_CATALOG[dataType]) {
    throw issue('VALIDATION_FAILED', `Sheet "${sheet.sheetName}" has no valid data type selected.`);
  }

  const confirmed = await prisma.sourceColumnMapping.findMany({
    where: { sheetId, status: 'CONFIRMED', targetField: { not: null } },
  });
  const mapping = new Map<string, string>();
  for (const m of confirmed) if (m.targetField) mapping.set(m.sourceColumnKey, m.targetField);

  const isCsv = sheet.file.storedFile.fileName.toLowerCase().endsWith('.csv');
  return {
    file: { path: safeStoragePath(sheet.file.storedFile.storageKey), kind: isCsv ? 'csv' : 'xlsx' },
    sheetIndex: sheet.sheetIndex,
    headerRowNumber: sheet.headerRowNumber ?? 1,
    dataType,
    columns: ((sheet.columnsJson as unknown as ColumnProfile[] | null) ?? []),
    mapping,
  };
}

function buildPrimaryKey(dataType: ImportDataType, normalized: Record<string, unknown>): string | null {
  const parts = FIELD_CATALOG[dataType].primaryKey.map((key) => normalized[key]);
  if (parts.some((p) => p === null || p === undefined || p === '')) return null;
  return parts.map((p) => String(p)).join('|');
}

function rowStatusFromIssues(issues: { severity: IssueSeverity }[]): 'VALID' | 'WARNING' | 'ERROR' {
  if (issues.some((i) => i.severity === 'ERROR')) return 'ERROR';
  if (issues.some((i) => i.severity === 'WARNING')) return 'WARNING';
  return 'VALID';
}

export interface StageSheetContext {
  jobId?: string;
  workerId?: string;
  chunkSize?: number;
}

export async function stageSheet(batchId: string, sheetId: string, ctx: StageSheetContext = {}): Promise<SheetCounts> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const chunkSize = ctx.chunkSize ?? 2000;

  const { file, sheetIndex, headerRowNumber, dataType, columns, mapping } = await resolveSheetFile(sheetId);

  // Idempotent restage: clear this sheet's previously staged rows (ValidationIssue cascades).
  await prisma.importSourceRow.deleteMany({ where: { sheetId } });

  const counts: SheetCounts = { source: 0, valid: 0, warning: 0, error: 0, duplicate: 0, skipped: 0 };

  type PendingRow = {
    rowNumber: number;
    rawJson: Record<string, unknown>;
    normalizedJson: Record<string, unknown>;
    primaryKey: string | null;
    status: 'VALID' | 'WARNING' | 'ERROR';
    issues: { severity: IssueSeverity; code: string; field?: string; message: string; value?: string }[];
  };
  let buffer: PendingRow[] = [];

  async function flush() {
    if (buffer.length === 0) return;
    await prisma.importSourceRow.createMany({
      data: buffer.map((r) => ({
        batchId,
        sheetId,
        rowNumber: r.rowNumber,
        rawJson: r.rawJson as unknown as Prisma.InputJsonValue,
        normalizedJson: r.normalizedJson as unknown as Prisma.InputJsonValue,
        primaryKey: r.primaryKey,
        status: r.status,
        issueCount: r.issues.length,
      })),
    });
    const withIssues = buffer.filter((r) => r.issues.length > 0);
    if (withIssues.length > 0) {
      const rowNumbers = withIssues.map((r) => r.rowNumber);
      const inserted = await prisma.importSourceRow.findMany({
        where: { sheetId, rowNumber: { in: rowNumbers } },
        select: { id: true, rowNumber: true },
      });
      const idByRowNumber = new Map(inserted.map((r) => [r.rowNumber, r.id]));
      const issueRows = withIssues.flatMap((r) =>
        r.issues.map((i) => ({
          batchId,
          sheetId,
          rowId: idByRowNumber.get(r.rowNumber) ?? null,
          rowNumber: r.rowNumber,
          severity: i.severity,
          code: i.code,
          field: i.field ?? null,
          sourceColumn: null,
          value: i.value ?? null,
          message: i.message,
        }))
      );
      if (issueRows.length > 0) await prisma.validationIssue.createMany({ data: issueRows });
    }
    buffer = [];
  }

  let processed = 0;
  for await (const row of readRows(file, sheetIndex, { fromRow: headerRowNumber + 1 })) {
    if (ctx.jobId && ctx.workerId && processed % chunkSize === 0) {
      if (await isCancelRequested(ctx.jobId)) {
        await flush();
        return counts;
      }
    }

    const rawJson: Record<string, unknown> = {};
    const normalizedJson: Record<string, unknown> = {};
    columns.forEach((column, index) => {
      rawJson[column.key] = cellToString(row.cells[index] ?? null);
      const targetField = mapping.get(column.key);
      if (targetField) {
        const field = FIELD_CATALOG[dataType].fields.find((f) => f.key === targetField);
        if (field) normalizedJson[targetField] = normalizeForField(field.valueType, row.cells[index] ?? null);
      }
    });

    const rowIssues = validateRow(dataType, normalizedJson, { mode: 'stage' });
    const status = rowStatusFromIssues(rowIssues);
    counts.source += 1;
    counts[status === 'VALID' ? 'valid' : status === 'WARNING' ? 'warning' : 'error'] += 1;

    buffer.push({
      rowNumber: row.rowNumber,
      rawJson,
      normalizedJson,
      primaryKey: buildPrimaryKey(dataType, normalizedJson),
      status,
      issues: rowIssues,
    });

    processed += 1;
    if (buffer.length >= chunkSize) {
      await flush();
      if (ctx.jobId && ctx.workerId) {
        await updateJobProgress(ctx.jobId, ctx.workerId, { stage: 'READING', percent: 0, processed, total: processed });
      }
    }
  }
  await flush();

  await prisma.importSourceSheet.update({
    where: { id: sheetId },
    data: { stagedAt: new Date(), countsJson: counts as unknown as object },
  });

  return counts;
}

/**
 * Marks every staged row of this sheet after the first occurrence of a given primary key as
 * DUPLICATE (and records an ERROR ValidationIssue for it), leaving the first occurrence alone.
 * A sheet with no primary key defined for its data type (none currently has an empty one) would
 * mark nothing. Returns the number of rows marked.
 */
export async function markDuplicates(batchId: string, sheetId: string): Promise<number> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  // ROW_NUMBER() instead of `id NOT IN (SELECT MIN(id) ... GROUP BY)`: the NOT IN form falls back to a
  // nested-loop subplan once the group list outgrows work_mem (3+ minutes for the 425k-row MBOM).
  // Same rows: every row that is not the lowest id of its primaryKey within the sheet.
  const duplicateRows = await prisma.$queryRaw<{ id: bigint; rowNumber: number; primaryKey: string }[]>`
    SELECT t.id, t."rowNumber", t."primaryKey" FROM (
      SELECT id, "rowNumber", "primaryKey", status,
             ROW_NUMBER() OVER (PARTITION BY "primaryKey" ORDER BY id) AS rn
      FROM "ImportSourceRow"
      WHERE "sheetId" = ${sheetId} AND "primaryKey" IS NOT NULL
    ) t
    WHERE t.rn > 1 AND t.status != 'DUPLICATE'
  `;
  if (duplicateRows.length === 0) return 0;

  const ids = duplicateRows.map((r) => r.id);
  await prisma.importSourceRow.updateMany({ where: { id: { in: ids } }, data: { status: 'DUPLICATE' } });
  await prisma.validationIssue.createMany({
    data: duplicateRows.map((r) => ({
      batchId,
      sheetId,
      rowId: r.id,
      rowNumber: r.rowNumber,
      severity: 'ERROR' as const,
      code: 'DUPLICATE_KEY',
      field: null,
      sourceColumn: null,
      value: r.primaryKey,
      message: `Primary key "${r.primaryKey}" already appeared earlier in this sheet.`,
    })),
  });
  return duplicateRows.length;
}
