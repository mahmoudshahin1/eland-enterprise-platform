// Import Center (generic import framework): CSV reports.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 7.
//
// Streamed with a DB cursor in pages, never loaded whole into memory -- a batch's validation
// report can cover hundreds of thousands of rows.

import type { Response } from 'express';
import { csvSafeText } from '../../domain/csvCell';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';

const PAGE_SIZE = 5000;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : csvSafeText(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(cells: unknown[]): string {
  return cells.map(csvCell).join(',') + '\n';
}

export async function streamValidationReport(batchId: string, res: Response): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="import-${batchId}-validation.csv"`);
  res.write(csvRow(['sheet', 'rowNumber', 'severity', 'code', 'field', 'sourceColumn', 'value', 'message']));

  const sheetNames = new Map(
    (await prisma.importSourceSheet.findMany({ where: { batchId }, select: { id: true, sheetName: true } })).map((s) => [s.id, s.sheetName])
  );
  let cursor: bigint | undefined;
  for (;;) {
    const issues = await prisma.validationIssue.findMany({
      where: { batchId, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
    });
    if (issues.length === 0) break;
    for (const i of issues) {
      res.write(csvRow([sheetNames.get(i.sheetId), i.rowNumber, i.severity, i.code, i.field, i.sourceColumn, i.value, i.message]));
    }
    cursor = issues[issues.length - 1].id;
    if (issues.length < PAGE_SIZE) break;
  }
  res.end();
}

/** The rejected-rows report: every ERROR or DUPLICATE row, with all of its raw source columns
 * plus a summary of its issues -- what an admin fixes and re-uploads. */
export async function streamRejectedRowsReport(batchId: string, res: Response): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="import-${batchId}-rejected.csv"`);

  let headerWritten = false;
  let columnOrder: string[] = [];
  let cursor: bigint | undefined;

  for (;;) {
    const rows = await prisma.importSourceRow.findMany({
      where: { batchId, status: { in: ['ERROR', 'DUPLICATE'] }, ...(cursor ? { id: { gt: cursor } } : {}) },
      include: { sheet: { select: { sheetName: true } } },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
    });
    if (rows.length === 0) break;

    // One batched lookup per page instead of one query per rejected row.
    const pageIssues = await prisma.validationIssue.findMany({
      where: { batchId, rowId: { in: rows.map((r) => r.id) } },
      select: { rowId: true, code: true, message: true },
      orderBy: { id: 'asc' },
    });
    const issuesByRow = new Map<string, string[]>();
    for (const i of pageIssues) {
      const k = String(i.rowId);
      (issuesByRow.get(k) ?? issuesByRow.set(k, []).get(k)!).push(`${i.code}: ${i.message}`);
    }

    for (const row of rows) {
      const raw = (row.rawJson as Record<string, unknown>) ?? {};
      if (!headerWritten) {
        columnOrder = Object.keys(raw);
        res.write(csvRow(['sheet', 'rowNumber', ...columnOrder, 'issues']));
        headerWritten = true;
      }
      const issueSummary = (issuesByRow.get(String(row.id)) ?? []).join(' | ');
      res.write(csvRow([row.sheet.sheetName, row.rowNumber, ...columnOrder.map((c) => raw[c]), issueSummary]));
    }
    cursor = rows[rows.length - 1].id;
    if (rows.length < PAGE_SIZE) break;
  }
  if (!headerWritten) res.write(csvRow(['sheet', 'rowNumber', 'issues']));
  res.end();
}

/** Row-level dry-run / promotion report: where every staged row went (or would go) and why. */
export async function streamDryRunReport(batchId: string, res: Response): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  const sheets = await prisma.importSourceSheet.findMany({
    where: { batchId },
    select: { id: true, sheetName: true, selectedDataType: true, file: { select: { fileName: true } } },
  });
  const sheetById = new Map(sheets.map((s) => [s.id, s]));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="import-${batchId}-dry-run.csv"`);
  res.write(csvRow(['file', 'sheet', 'dataType', 'rowNumber', 'primaryKey', 'status', 'outcome', 'reason']));

  let cursor: bigint | undefined;
  for (;;) {
    const rows = await prisma.importSourceRow.findMany({
      where: { batchId, promotionOutcome: { not: null }, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, sheetId: true, rowNumber: true, primaryKey: true, status: true, promotionOutcome: true, promotionReason: true },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
    });
    if (rows.length === 0) break;
    for (const r of rows) {
      const sheet = sheetById.get(r.sheetId);
      res.write(csvRow([sheet?.file.fileName, sheet?.sheetName, sheet?.selectedDataType, r.rowNumber, r.primaryKey, r.status, r.promotionOutcome, r.promotionReason]));
    }
    cursor = rows[rows.length - 1].id;
    if (rows.length < PAGE_SIZE) break;
  }
  res.end();
}
