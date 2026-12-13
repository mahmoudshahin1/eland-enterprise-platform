// Import Center (generic import framework): batch, sheet and mapping operations.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 7.

import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import type { RequestActor } from '../auth';
import { enqueueJob } from '../jobs/jobQueue';
import { assertTransition } from './lifecycle';
import { inspectUpload, persistSourceFile, receiveUpload, safeStoragePath } from './fileIntake';
import { discoverWorkbook, profileColumnsAtHeaderRow, type SheetDiscovery, type ColumnProfile } from './discovery';
import type { WorkbookRow } from './workbookReader';
import { proposeMapping, type ProposedColumn } from './columnMatcher';
import { detectSheetType } from './sheetTypeDetector';
import { FIELD_CATALOG, IMPORT_DATA_TYPES, isRawSourceType, type ImportDataType } from './fieldCatalog';
import { getProfile } from './profileRepository';
import { appendServerAuditTx } from '../serverAudit';
import { assertMastersMatchDryRun } from './promotion';
import type { Readable } from 'node:stream';

function isImportDataType(v: unknown): v is ImportDataType {
  return typeof v === 'string' && (IMPORT_DATA_TYPES as string[]).includes(v);
}

export async function createBatch(actor: RequestActor, name?: string): Promise<{ id: string; batchNumber: string }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batchNumber = `IC-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
  const batch = await prisma.importBatch.create({
    data: {
      batchNumber,
      sourceFile: name || '(no file uploaded yet)',
      importedBy: actor.id || actor.email || 'unknown',
      dataType: 'staged_workbook',
      rowCount: 0,
      successCount: 0,
      errorCount: 0,
      warningCount: 0,
      status: 'PREVIEWED',
      errorsJson: {},
      warningsJson: {},
      lifecycleStatus: 'DRAFT',
    },
  });
  return { id: batch.id, batchNumber: batch.batchNumber };
}

export async function listBatches(filter: { status?: string; page?: number; pageSize?: number }) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 20));
  const where = {
    lifecycleStatus: filter.status ? (filter.status as never) : { not: null },
  };
  const [rows, total] = await Promise.all([
    prisma.importBatch.findMany({ where, orderBy: { importedDate: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.importBatch.count({ where }),
  ]);
  // The list is a summary: drop the heavy JSON columns (dry-run entities, checkpoints, error blobs) and
  // surface the master-snapshot database name (R-3: which DB the batch was staged against).
  const batches = rows.map(({ metricsJson, errorsJson: _e, warningsJson: _w, failureJson, ...rest }) => {
    const metrics = (metricsJson && typeof metricsJson === 'object' ? metricsJson : {}) as Record<string, any>;
    return {
      ...rest,
      failureMessage: (failureJson as { message?: string } | null)?.message ?? null,
      masterDatabase: (metrics.masterSnapshot?.databaseName as string | undefined) ?? null,
      dryRunTotals: (metrics.dryRun?.totals as Record<string, number> | undefined) ?? null,
    };
  });
  return { batches, total };
}

export async function getBatchDetail(batchId: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  const files = await prisma.importSourceFile.findMany({ where: { batchId } });
  const sheets = await prisma.importSourceSheet.findMany({ where: { batchId }, orderBy: { sheetIndex: 'asc' } });
  const job = batch.queuedJobId ? await prisma.backgroundJob.findUnique({ where: { id: batch.queuedJobId } }) : null;
  const metrics = (batch.metricsJson && typeof batch.metricsJson === 'object' ? batch.metricsJson : {}) as Record<string, unknown>;
  return { batch, files, sheets, counts: batch.countsJson, job, masterSnapshot: metrics.masterSnapshot ?? null };
}

function assertMutableBatch(batch: { lifecycleStatus: string | null }) {
  if (batch.lifecycleStatus !== 'DRAFT' && batch.lifecycleStatus !== 'VALIDATED') {
    throw issue('CONFLICT', `Batch is ${batch.lifecycleStatus}; only DRAFT or VALIDATED batches can be edited.`, {
      code: 'BATCH_NOT_EDITABLE',
    });
  }
}

export interface DuplicateFileMatch {
  batchId: string;
  batchNumber: string;
  lifecycleStatus: string | null;
  fileName: string;
}

/** Other Import Center batches that already hold a file with this exact sha256 (duplicate-fingerprint warning). */
export async function findDuplicateFiles(sha256: string, excludeBatchId: string): Promise<DuplicateFileMatch[]> {
  const prisma = getPrisma()!;
  const found = await prisma.importSourceFile.findMany({
    where: { sha256, batchId: { not: excludeBatchId }, batch: { lifecycleStatus: { not: null } } },
    select: { fileName: true, batch: { select: { id: true, batchNumber: true, lifecycleStatus: true } } },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  return found.map((f) => ({ batchId: f.batch.id, batchNumber: f.batch.batchNumber, lifecycleStatus: f.batch.lifecycleStatus, fileName: f.fileName }));
}

/** Streams an uploaded file's body straight to disk, inspects it, and attaches it to the batch.
 * Rejects (409 FILE_ALREADY_IN_BATCH) a file whose sha256 is already attached to this batch. */
export async function uploadFileToBatch(
  batchId: string,
  actor: RequestActor,
  body: Readable,
  fileName: string
): Promise<{ file: { id: string; fileName: string; sha256: string; sizeBytes: number }; discovery: SheetDiscovery[]; duplicates: DuplicateFileMatch[] }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertMutableBatch(batch);

  const { tempPath } = await receiveUpload(body);
  try {
    const inspected = await inspectUpload(tempPath, fileName);
    const existing = await prisma.importSourceFile.findUnique({ where: { batchId_sha256: { batchId, sha256: inspected.sha256 } } });
    if (existing) {
      throw issue('CONFLICT', 'This exact file is already attached to this batch.', { code: 'FILE_ALREADY_IN_BATCH' });
    }

    const { storedFileId, storageKey } = await persistSourceFile(tempPath, inspected, fileName, actor);
    const discovery = await discoverWorkbook({ path: safeStoragePath(storageKey), kind: inspected.kind });

    const fileRow = await prisma.importSourceFile.create({
      data: {
        batchId,
        storedFileId,
        fileName,
        sizeBytes: inspected.sizeBytes,
        sha256: inspected.sha256,
        fingerprintJson: discovery.fingerprint,
      },
    });

    for (const sheet of discovery.sheets) {
      // Detection is by column signature only (see sheetTypeDetector.ts). An ambiguous result
      // stores NO type (so nothing can promote on a silent guess) but keeps its low confidence,
      // which the Structure step shows as "needs a decision". D7: a raw-source type (All
      // Materials / Customer Groups) is kept as source data: action RAW_ONLY, no selectable
      // canonical data type.
      const detection = sheet.excludedReason || !sheet.header ? null : detectSheetType(sheet.columns);
      const detectedType = detection?.type ?? null;
      const rawSource = isRawSourceType(detectedType);
      const importable = detectedType !== null && !rawSource;
      await prisma.importSourceSheet.create({
        data: {
          fileId: fileRow.id,
          batchId,
          sheetName: sheet.sheetName,
          sheetIndex: sheet.sheetIndex,
          rowCount: sheet.rowCount,
          maxColumns: sheet.maxColumns,
          excludedReason: sheet.excludedReason,
          detectedDataType: detectedType,
          detectionConfidence: detection && (detectedType !== null || detection.ambiguous) ? detection.confidence : null,
          headerRowNumber: sheet.header?.rowNumber ?? null,
          headerConfidence: sheet.header?.confidence ?? null,
          selectedDataType: importable ? detectedType : null,
          action: sheet.excludedReason ? 'IGNORE' : rawSource ? 'RAW_ONLY' : importable ? 'IMPORT' : 'IGNORE',
          columnsJson: sheet.columns as unknown as object,
          sampleJson: sheet.sample as unknown as object,
        },
      });
    }

    if (batch.sourceFile === '(no file uploaded yet)') {
      await prisma.importBatch.update({ where: { id: batchId }, data: { sourceFile: fileName } });
    }

    const duplicates = await findDuplicateFiles(inspected.sha256, batchId);
    return { file: { id: fileRow.id, fileName, sha256: inspected.sha256, sizeBytes: inspected.sizeBytes }, discovery: discovery.sheets, duplicates };
  } finally {
    await fs.rm(tempPath, { force: true });
  }
}

export interface PatchSheetInput {
  action?: 'IMPORT' | 'RAW_ONLY' | 'IGNORE';
  selectedDataType?: string;
  headerRowNumber?: number;
  profileId?: string;
}

export async function patchSheet(batchId: string, sheetId: string, input: PatchSheetInput) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertMutableBatch(batch);
  if (batch.lifecycleStatus === 'VALIDATED') {
    assertTransition('VALIDATED', 'DRAFT');
    await prisma.importBatch.update({ where: { id: batchId }, data: { lifecycleStatus: 'DRAFT' } });
  }

  const sheet = await prisma.importSourceSheet.findUnique({ where: { id: sheetId }, include: { file: { include: { storedFile: true } } } });
  if (!sheet || sheet.batchId !== batchId) throw issue('NOT_FOUND', 'Import Center sheet not found.');

  // D7 guard: a raw-source sheet (All Materials / Customer Groups) is never promotable, however
  // it is mapped. Reject any attempt to import it or to give it a canonical data type, rather
  // than quietly accept and hold rows later.
  if (isRawSourceType(sheet.detectedDataType) && (input.action === 'IMPORT' || (input.selectedDataType && input.selectedDataType !== ''))) {
    throw issue(
      'VALIDATION_FAILED',
      `Sheet "${sheet.sheetName}" is raw source data (${sheet.detectedDataType}); it is kept for reference only and cannot be imported or mapped to a master (decision D7).`,
      { code: 'RAW_SOURCE_NOT_PROMOTABLE' }
    );
  }

  if (input.selectedDataType !== undefined && input.selectedDataType !== null && !isImportDataType(input.selectedDataType)) {
    throw issue('VALIDATION_FAILED', `Unknown data type "${input.selectedDataType}".`, { code: 'INVALID_DATA_TYPE' });
  }

  let columns = sheet.columnsJson as unknown as ColumnProfile[];
  let headerRowNumber = sheet.headerRowNumber;
  let headerConfidence = sheet.headerConfidence;
  let sample = sheet.sampleJson;

  if (input.headerRowNumber && input.headerRowNumber !== sheet.headerRowNumber) {
    const isCsv = sheet.file.storedFile.fileName.toLowerCase().endsWith('.csv');
    const filePath = safeStoragePath(sheet.file.storedFile.storageKey);
    const { readRows } = await import('./workbookReader');
    const rows: WorkbookRow[] = [];
    for await (const r of readRows({ path: filePath, kind: isCsv ? 'csv' : 'xlsx' }, sheet.sheetIndex, { fromRow: input.headerRowNumber, limit: 200 })) {
      rows.push(r);
    }
    const reprofiled = profileColumnsAtHeaderRow(rows, input.headerRowNumber);
    columns = reprofiled.columns;
    headerRowNumber = input.headerRowNumber;
    headerConfidence = 1; // a manually chosen header row is treated as fully confident.
    sample = reprofiled.sample as unknown as object;
  }

  const dataType = (input.selectedDataType as ImportDataType | undefined) ?? (sheet.selectedDataType as ImportDataType | null) ?? undefined;

  const updated = await prisma.importSourceSheet.update({
    where: { id: sheetId },
    data: {
      action: input.action ?? sheet.action,
      selectedDataType: dataType ?? null,
      headerRowNumber: headerRowNumber ?? undefined,
      headerConfidence: headerConfidence ?? undefined,
      columnsJson: columns as unknown as object,
      sampleJson: sample as unknown as object,
    },
  });

  let proposals: ProposedColumn[] = [];
  if (dataType) {
    const profile = input.profileId ? await getProfile(input.profileId) : undefined;
    proposals = proposeMapping(dataType, columns, profile ?? undefined);
  }

  return { sheet: updated, columns, proposals };
}

export interface MappingColumnInput {
  sourceColumnKey: string;
  targetField: string | null;
  confirm: boolean;
  valueMap?: Record<string, string>;
}

export async function putMapping(batchId: string, sheetId: string, actor: RequestActor, columns: MappingColumnInput[]) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const sheet = await prisma.importSourceSheet.findUnique({ where: { id: sheetId } });
  if (!sheet || sheet.batchId !== batchId) throw issue('NOT_FOUND', 'Import Center sheet not found.');
  const dataType = sheet.selectedDataType as ImportDataType | null;
  if (!dataType || !FIELD_CATALOG[dataType]) {
    throw issue('VALIDATION_FAILED', 'This sheet has no data type selected yet.', { code: 'MAPPING_INVALID' });
  }
  const catalog = FIELD_CATALOG[dataType];
  const sheetColumns = sheet.columnsJson as unknown as ColumnProfile[];
  const proposals = proposeMapping(dataType, sheetColumns);
  const proposalByKey = new Map(proposals.map((p) => [p.sourceColumnKey, p]));

  const seenTargets = new Map<string, string>();
  for (const col of columns) {
    if (col.targetField !== null) {
      // D1: a Material No. column is never itemCode/customerCode; those need an explicit admin-supplied source.
      const header = sheetColumns.find((c) => c.key === col.sourceColumnKey)?.header ?? '';
      if ((col.targetField === 'itemCode' || col.targetField === 'customerCode') && isMaterialNumberHeader(header)) {
        throw issue('VALIDATION_FAILED', `"${header}" is a Material No. column and cannot be mapped to "${col.targetField}" (decision D1).`, {
          code: 'MAPPING_INVALID',
        });
      }
      if (!catalog.fields.some((f) => f.key === col.targetField)) {
        throw issue('VALIDATION_FAILED', `Unknown target field "${col.targetField}" for ${dataType}.`, { code: 'MAPPING_INVALID' });
      }
      const previousKey = seenTargets.get(col.targetField);
      if (previousKey && previousKey !== col.sourceColumnKey) {
        throw issue('VALIDATION_FAILED', `Both "${previousKey}" and "${col.sourceColumnKey}" target "${col.targetField}"; a target field accepts only one source column.`, {
          code: 'MAPPING_INVALID',
        });
      }
      seenTargets.set(col.targetField, col.sourceColumnKey);

      const proposal = proposalByKey.get(col.sourceColumnKey);
      if (proposal?.ambiguous && !col.confirm) {
        throw issue('VALIDATION_FAILED', `"${col.sourceColumnKey}" is an ambiguous match; confirm it explicitly to map it to "${col.targetField}".`, {
          code: 'MAPPING_INVALID',
        });
      }
    }
  }

  for (const col of columns) {
    const proposal = proposalByKey.get(col.sourceColumnKey);
    await prisma.sourceColumnMapping.upsert({
      where: { sheetId_sourceColumnKey: { sheetId, sourceColumnKey: col.sourceColumnKey } },
      create: {
        batchId,
        sheetId,
        sourceColumnKey: col.sourceColumnKey,
        sourceHeader: sheetColumns.find((c) => c.key === col.sourceColumnKey)?.header ?? col.sourceColumnKey,
        sourceIndex: sheetColumns.find((c) => c.key === col.sourceColumnKey)?.index ?? 0,
        targetField: col.targetField,
        confidence: col.targetField ? (proposal?.confidence ?? 1) : 0,
        matchReason: col.targetField ? (proposal?.matchReason ?? 'PROFILE') : 'NONE',
        ambiguous: Boolean(proposal?.ambiguous),
        status: col.targetField ? 'CONFIRMED' : 'REJECTED',
        confirmedById: actor.id || actor.email || null,
        confirmedAt: new Date(),
        valueMapJson: col.valueMap ?? undefined,
      },
      update: {
        targetField: col.targetField,
        status: col.targetField ? 'CONFIRMED' : 'REJECTED',
        confirmedById: actor.id || actor.email || null,
        confirmedAt: new Date(),
        valueMapJson: col.valueMap ?? undefined,
      },
    });
  }

  const unresolved = await computeUnresolvedMapping(batchId, sheetId);
  const mapping = await prisma.sourceColumnMapping.findMany({ where: { sheetId } });
  return { mapping, unresolved };
}

export async function getMapping(sheetId: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma.sourceColumnMapping.findMany({ where: { sheetId } });
}

export async function computeUnresolvedMapping(batchId: string, sheetId: string) {
  const prisma = getPrisma()!;
  const sheet = await prisma.importSourceSheet.findUnique({ where: { id: sheetId } });
  if (!sheet) return { ambiguous: [], missingRequired: [] };
  const dataType = sheet.selectedDataType as ImportDataType | null;
  if (!dataType) return { ambiguous: [], missingRequired: [] };

  const columns = sheet.columnsJson as unknown as ColumnProfile[];
  const proposals = proposeMapping(dataType, columns);
  const existing = await prisma.sourceColumnMapping.findMany({ where: { sheetId } });
  const decidedKeys = new Set(existing.map((m) => m.sourceColumnKey));
  const confirmedTargets = new Set(existing.filter((m) => m.status === 'CONFIRMED' && m.targetField).map((m) => m.targetField as string));

  const ambiguous = proposals.filter((p) => p.ambiguous && !decidedKeys.has(p.sourceColumnKey)).map((p) => p.sourceColumnKey);
  const requiredFields = FIELD_CATALOG[dataType].fields.filter((f) => f.requiredFor.includes('stage') || f.primaryKeyPart);
  const missingRequired = requiredFields.filter((f) => !confirmedTargets.has(f.key)).map((f) => f.key);

  return { ambiguous, missingRequired };
}

export async function startValidate(batchId: string, actor: RequestActor): Promise<{ jobId: string }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId }, include: { sheets: true } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertMutableBatch(batch);

  const importSheets = batch.sheets.filter((s) => s.action === 'IMPORT');
  const rawImport = importSheets.find((s) => isRawSourceType(s.detectedDataType));
  if (rawImport) {
    throw issue('VALIDATION_FAILED', `Sheet "${rawImport.sheetName}" is raw source data and cannot be imported (decision D7); set its action to RAW_ONLY or IGNORE.`, {
      code: 'RAW_SOURCE_NOT_PROMOTABLE',
    });
  }
  for (const sheet of importSheets) {
    const unresolved = await computeUnresolvedMapping(batchId, sheet.id);
    if (unresolved.ambiguous.length > 0 || unresolved.missingRequired.length > 0) {
      throw issue('CONFLICT', `Sheet "${sheet.sheetName}" has an incomplete mapping (missing: ${unresolved.missingRequired.join(', ') || 'none'}; ambiguous: ${unresolved.ambiguous.join(', ') || 'none'}).`, {
        code: 'MAPPING_INCOMPLETE',
      });
    }
  }

  const mappingRows = await prisma.sourceColumnMapping.findMany({
    where: { batchId, status: 'CONFIRMED' },
    orderBy: [{ sheetId: 'asc' }, { sourceColumnKey: 'asc' }],
  });
  const mappingVersion = crypto
    .createHash('sha256')
    .update(JSON.stringify(mappingRows.map((m) => [m.sheetId, m.sourceColumnKey, m.targetField])))
    .digest('hex')
    .slice(0, 16);

  const job = await enqueueJob({
    type: 'IMPORT_STAGE_SHEETS',
    payload: { batchId },
    idempotencyKey: `stage:${batchId}:${mappingVersion}`,
  });

  // The batch itself stays DRAFT until runStageSheetsJob (Task 6) actually finishes staging and
  // moves it to VALIDATED; this call only records which job is now responsible for that.
  await prisma.importBatch.update({ where: { id: batchId }, data: { queuedJobId: job.id } });
  return { jobId: job.id };
}

export async function getPreview(batchId: string, filter: { sheetId?: string; status?: string; page?: number; pageSize?: number }) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, filter.pageSize ?? 50));
  const where = {
    batchId,
    ...(filter.sheetId ? { sheetId: filter.sheetId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.importSourceRow.findMany({ where, orderBy: { rowNumber: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.importSourceRow.count({ where }),
  ]);
  return {
    rows: rows.map((r) => ({ rowNumber: r.rowNumber, status: r.status, normalized: r.normalizedJson, raw: r.rawJson, issues: [] as unknown[] })),
    total,
  };
}

export async function getRelationsSummary(batchId: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const grouped = await prisma.importRelation.groupBy({
    by: ['relationType'],
    where: { batchId },
    _count: { _all: true },
  });
  const result: Record<string, { total: number; resolved: number; unresolvedSample: { fromKey: string; toKey: string }[] }> = {};
  for (const g of grouped) {
    const resolvedCount = await prisma.importRelation.count({ where: { batchId, relationType: g.relationType, resolved: true } });
    const unresolvedSample = await prisma.importRelation.findMany({
      where: { batchId, relationType: g.relationType, resolved: false },
      take: 20,
      select: { fromKey: true, toKey: true },
    });
    result[g.relationType] = { total: g._count._all, resolved: resolvedCount, unresolvedSample };
  }
  return result;
}

// --- Task 8: approval workflow ---------------------------------------------------------------

/** sha256 of this batch's attached files' own sha256 values, sorted -- the same fingerprint
 * `execute` later checks against, so it can refuse to run against a file set that changed after
 * approval. */
export async function computeStagedFingerprint(batchId: string): Promise<string> {
  const prisma = getPrisma()!;
  const files = await prisma.importSourceFile.findMany({ where: { batchId }, select: { sha256: true } });
  const sorted = files.map((f) => f.sha256).sort();
  return crypto.createHash('sha256').update(sorted.join('|')).digest('hex');
}

async function findActiveDuplicate(fingerprint: string, excludeBatchId: string) {
  const prisma = getPrisma()!;
  return prisma.importBatch.findFirst({
    where: {
      stagedFingerprint: fingerprint,
      id: { not: excludeBatchId },
      lifecycleStatus: { in: ['AWAITING_APPROVAL', 'APPROVED', 'QUEUED', 'PROCESSING', 'COMPLETED'] },
    },
    select: { batchNumber: true },
  });
}

/** Dry-run gate (P10): the batch must carry a dry run computed on the current fingerprint and staged row count. */
export async function assertDryRunCurrent(
  batch: { metricsJson: unknown; rowCount: number },
  fingerprint: string
): Promise<void> {
  const metrics = (batch.metricsJson && typeof batch.metricsJson === 'object' ? batch.metricsJson : {}) as Record<string, unknown>;
  const dryRun = metrics.dryRun as { fingerprint?: string; rowCount?: number } | undefined;
  if (!dryRun || !dryRun.fingerprint) {
    throw issue('CONFLICT', 'Run a dry run on this batch before submitting or executing it.', { code: 'DRY_RUN_REQUIRED' });
  }
  if (dryRun.fingerprint !== fingerprint) {
    throw issue('CONFLICT', 'The dry run was computed for a different file set than the batch now holds. Run it again.', {
      code: 'DRY_RUN_FINGERPRINT_MISMATCH',
    });
  }
  if (typeof dryRun.rowCount === 'number' && dryRun.rowCount !== batch.rowCount) {
    throw issue('CONFLICT', 'The staged rows changed after the dry run. Run it again.', { code: 'DRY_RUN_REQUIRED' });
  }
  // The dry run must also describe the masters as they are now (content hash, not just counts).
  await assertMastersMatchDryRun(dryRun as { masterSnapshot?: { contentHash?: string } });
}

/** Enqueues a dry run (the same planner as execution, no promotion writes). The result is stored on the batch. */
export async function startDryRun(batchId: string, actor: RequestActor): Promise<{ jobId: string }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  if (!['VALIDATED', 'AWAITING_APPROVAL', 'APPROVED'].includes(batch.lifecycleStatus)) {
    throw issue('CONFLICT', `A dry run needs a validated batch (current status: ${batch.lifecycleStatus}).`, { code: 'BATCH_NOT_EDITABLE' });
  }
  const job = await enqueueJob({
    type: 'IMPORT_DRY_RUN',
    payload: { batchId, actorId: actor.id || actor.email || null, actorName: actor.name || actor.email || null },
    idempotencyKey: `dryrun:${batchId}:${Date.now()}:${crypto.randomBytes(3).toString('hex')}`,
  });
  return { jobId: job.id };
}

export async function submitBatch(batchId: string, actor: RequestActor): Promise<{ batch: { id: string; lifecycleStatus: string } }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertTransition(batch.lifecycleStatus as never, 'AWAITING_APPROVAL');
  if (!batch.rowCount || batch.rowCount <= 0) {
    throw issue('CONFLICT', 'This batch has no staged rows to submit.', { code: 'EMPTY_BATCH' });
  }

  const fingerprint = await computeStagedFingerprint(batchId);
  await assertDryRunCurrent(batch, fingerprint);
  const duplicate = await findActiveDuplicate(fingerprint, batchId);
  if (duplicate) {
    throw issue('CONFLICT', `An identical file set is already active in batch "${duplicate.batchNumber}".`, {
      code: 'DUPLICATE_ACTIVE_IMPORT',
      batchNumber: duplicate.batchNumber,
    });
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.importBatch.update({
        where: { id: batchId },
        data: { lifecycleStatus: 'AWAITING_APPROVAL', stagedFingerprint: fingerprint, submittedAt: new Date(), submittedById: actor.id || actor.email || null },
      });
      await appendServerAuditTx(tx, {
        actorId: actor.id || actor.email || null,
        actorName: actor.name || actor.email || null,
        entity: 'ImportBatch',
        entityId: row.batchNumber,
        action: 'IMPORT_SUBMIT',
        newValue: { lifecycleStatus: row.lifecycleStatus, stagedFingerprint: row.stagedFingerprint },
      });
      return row;
    });
    return { batch: { id: updated.id, lifecycleStatus: updated.lifecycleStatus as string } };
  } catch (err) {
    if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
      const again = await findActiveDuplicate(fingerprint, batchId);
      throw issue('CONFLICT', `An identical file set is already active${again ? ` in batch "${again.batchNumber}"` : ''}.`, {
        code: 'DUPLICATE_ACTIVE_IMPORT',
        batchNumber: again?.batchNumber,
      });
    }
    throw err;
  }
}

export async function approveBatch(batchId: string, actor: RequestActor, reason?: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertTransition(batch.lifecycleStatus as never, 'APPROVED');

  // D6, locked and unconditional: the approver must differ from the uploader, for every role,
  // with no bypass.
  const approverId = actor.id || actor.email || null;
  if (approverId && batch.submittedById && approverId === batch.submittedById) {
    throw issue('UNAUTHORIZED', 'The approver must be a different person from whoever submitted this batch.', {
      code: 'APPROVER_MUST_DIFFER',
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.importBatch.update({
      where: { id: batchId },
      data: {
        lifecycleStatus: 'APPROVED',
        approvedById: approverId,
        approvedBy: actor.name || actor.email || approverId || undefined,
        approvedAt: new Date(),
        approvalReason: reason ?? null,
      },
    });
    await appendServerAuditTx(tx, {
      actorId: approverId,
      actorName: actor.name || actor.email || null,
      entity: 'ImportBatch',
      entityId: row.batchNumber,
      action: 'IMPORT_APPROVE',
      newValue: { lifecycleStatus: row.lifecycleStatus, reason: reason ?? null },
    });
    return row;
  });
  return { batch: updated };
}

export async function rejectBatch(batchId: string, actor: RequestActor, reason: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  if (!reason || !reason.trim()) {
    throw issue('VALIDATION_FAILED', 'A reason is required to reject an import batch.', { code: 'REASON_REQUIRED' });
  }
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertTransition(batch.lifecycleStatus as never, 'REJECTED');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.importBatch.update({
      where: { id: batchId },
      data: { lifecycleStatus: 'REJECTED', rejectedAt: new Date(), rejectedById: actor.id || actor.email || null, rejectionReason: reason },
    });
    await appendServerAuditTx(tx, {
      actorId: actor.id || actor.email || null,
      actorName: actor.name || actor.email || null,
      entity: 'ImportBatch',
      entityId: row.batchNumber,
      action: 'IMPORT_REJECT',
      newValue: { lifecycleStatus: row.lifecycleStatus, reason },
    });
    return row;
  });
  return { batch: updated };
}

export interface ExecuteInput {
  approvedBatchNumber: string;
  workbookSha256: string;
}

/**
 * Validates and queues an approved batch for execution (the actual promotion runs in Task 9's
 * IMPORT_EXECUTE_BATCH handler; until that is registered in the worker, this only enqueues the
 * job and transitions the batch to QUEUED -- nothing promotes yet).
 */
export async function executeBatch(batchId: string, actor: RequestActor, input: ExecuteInput): Promise<{ jobId: string }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');

  if (batch.batchNumber !== input.approvedBatchNumber) {
    throw issue('CONFLICT', 'The approved batch number does not match this batch.', { code: 'IMPORT_APPROVAL_REQUIRED' });
  }
  assertTransition(batch.lifecycleStatus as never, 'QUEUED');
  if (batch.stagedFingerprint !== input.workbookSha256) {
    throw issue('CONFLICT', 'The workbook fingerprint no longer matches what was approved.', {
      code: 'IMPORT_FINGERPRINT_MISMATCH',
    });
  }
  await assertDryRunCurrent(batch, batch.stagedFingerprint as string);

  const priorAttempts = await prisma.backgroundJob.count({ where: { idempotencyKey: { startsWith: `execute:${batchId}:` } } });
  const idempotencyKey = `execute:${batchId}:${batch.stagedFingerprint}:${priorAttempts + 1}`;
  const job = await enqueueJob({ type: 'IMPORT_EXECUTE_BATCH', payload: { batchId }, idempotencyKey });

  await prisma.$transaction(async (tx) => {
    await tx.importBatch.update({ where: { id: batchId }, data: { lifecycleStatus: 'QUEUED', queuedJobId: job.id } });
    await appendServerAuditTx(tx, {
      actorId: actor.id || actor.email || null,
      actorName: actor.name || actor.email || null,
      entity: 'ImportBatch',
      entityId: batch.batchNumber,
      action: 'IMPORT_EXECUTE',
      newValue: { lifecycleStatus: 'QUEUED', jobId: job.id },
    });
  });

  return { jobId: job.id };
}

export async function cancelBatch(batchId: string, actor: RequestActor) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertTransition(batch.lifecycleStatus as never, 'CANCELLED');

  if (batch.queuedJobId) {
    const { requestJobCancellation } = await import('../jobs/jobQueue');
    await requestJobCancellation(batch.queuedJobId);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.importBatch.update({ where: { id: batchId }, data: { lifecycleStatus: 'CANCELLED' } });
    await appendServerAuditTx(tx, {
      actorId: actor.id || actor.email || null,
      actorName: actor.name || actor.email || null,
      entity: 'ImportBatch',
      entityId: row.batchNumber,
      action: 'IMPORT_CANCEL',
      newValue: { lifecycleStatus: row.lifecycleStatus },
    });
    return row;
  });
  return { batch: updated };
}

export const ROLLING_BACK_LABEL = 'ROLLING_BACK';

/**
 * Queues IMPORT_ROLLBACK_BATCH. ROLLING_BACK is a stageLabel (not a lifecycle status): the label is
 * claimed with one conditional UPDATE, so two concurrent requests cannot both queue a rollback; the
 * loser gets 409 ROLLBACK_IN_PROGRESS. The worker's row lock plus assertTransition is the second guard.
 */
export async function startRollback(batchId: string, actor: RequestActor): Promise<{ jobId: string }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  assertTransition(batch.lifecycleStatus as never, 'ROLLED_BACK');
  const claimed = await prisma.$executeRaw`UPDATE "ImportBatch" SET "stageLabel" = ${ROLLING_BACK_LABEL}
    WHERE id = ${batchId} AND "lifecycleStatus" IN ('COMPLETED', 'FAILED') AND "stageLabel" IS DISTINCT FROM ${ROLLING_BACK_LABEL}`;
  if (claimed === 0) {
    throw issue('CONFLICT', 'A rollback of this batch is already in progress.', { code: 'ROLLBACK_IN_PROGRESS' });
  }
  try {
    const job = await enqueueJob({
      type: 'IMPORT_ROLLBACK_BATCH',
      payload: { batchId, actorId: actor.id || null, actorName: actor.name || null, actorEmail: actor.email || null },
      idempotencyKey: `rollback:${batchId}:${Date.now()}:${crypto.randomBytes(3).toString('hex')}`,
      maxAttempts: 1,
    });
    await prisma.importBatch.update({ where: { id: batchId }, data: { queuedJobId: job.id } });
    return { jobId: job.id };
  } catch (err) {
    await prisma.$executeRaw`UPDATE "ImportBatch" SET "stageLabel" = NULL WHERE id = ${batchId} AND "stageLabel" = ${ROLLING_BACK_LABEL}`;
    throw err;
  }
}


// --- Import wizard read endpoints (Task 11) ------------------------------------------------------

export function getCatalog() {
  return {
    dataTypes: IMPORT_DATA_TYPES.map((key) => ({ key, label: FIELD_CATALOG[key].label, target: FIELD_CATALOG[key].target })),
  };
}

/** Normalised header text, used to spot a "Material No." style column independent of its target mapping. */
export function isMaterialNumberHeader(header: string): boolean {
  return /^(material\s*(no|number|nr)\.?|mat\.?\s*(no|number)\.?|materialno)$/i.test(header.trim().replace(/\s+/g, ' '));
}

/**
 * Everything the Mapping step shows for one sheet: columns with sample values, the matcher's
 * proposals, the stored decisions, the unresolved summary and the target field catalog. D1: a
 * Material No. column is flagged `materialNumberColumn`, and the catalog marks itemCode/customerCode
 * as never auto-mapped from it.
 */
export async function getMappingView(batchId: string, sheetId: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const sheet = await prisma.importSourceSheet.findUnique({ where: { id: sheetId } });
  if (!sheet || sheet.batchId !== batchId) throw issue('NOT_FOUND', 'Import Center sheet not found.');
  const dataType = sheet.selectedDataType as ImportDataType | null;
  const columns = sheet.columnsJson as unknown as ColumnProfile[];
  const proposals = dataType && FIELD_CATALOG[dataType] ? proposeMapping(dataType, columns) : [];
  const decisions = await prisma.sourceColumnMapping.findMany({ where: { sheetId } });
  const unresolved = await computeUnresolvedMapping(batchId, sheetId);
  const fields =
    dataType && FIELD_CATALOG[dataType]
      ? FIELD_CATALOG[dataType].fields.map((f) => ({
          key: f.key,
          label: f.label,
          required: f.requiredFor.includes('stage') || Boolean(f.primaryKeyPart),
          requiredFor: f.requiredFor,
          valueType: f.valueType,
        }))
      : [];
  return {
    sheet: { id: sheet.id, sheetName: sheet.sheetName, selectedDataType: dataType, headerRowNumber: sheet.headerRowNumber },
    columns: columns.map((c) => ({ ...c, materialNumberColumn: isMaterialNumberHeader(c.header) })),
    proposals,
    decisions: decisions.map((d) => ({
      sourceColumnKey: d.sourceColumnKey,
      targetField: d.targetField,
      status: d.status,
      confidence: d.confidence,
      ambiguous: d.ambiguous,
    })),
    unresolved,
    fields,
  };
}

export interface IssueFilter {
  sheetId?: string;
  severity?: string;
  code?: string;
  page?: number;
  pageSize?: number;
}

/** Server-paged validation issues plus filter facets and per-status row counts for the Validate step. */
export async function getIssues(batchId: string, filter: IssueFilter) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const page = Math.max(1, Math.floor(filter.page ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Math.floor(filter.pageSize ?? 50) || 50));
  const where = {
    batchId,
    ...(filter.sheetId ? { sheetId: filter.sheetId } : {}),
    ...(filter.severity ? { severity: filter.severity } : {}),
    ...(filter.code ? { code: filter.code } : {}),
  };
  const facetWhere = { batchId, ...(filter.sheetId ? { sheetId: filter.sheetId } : {}) };
  const [rows, total, bySeverity, byCode, rowStatus] = await Promise.all([
    prisma.validationIssue.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { sheet: { select: { sheetName: true } } },
    }),
    prisma.validationIssue.count({ where }),
    prisma.validationIssue.groupBy({ by: ['severity'], where: facetWhere, _count: { _all: true } }),
    prisma.validationIssue.groupBy({ by: ['code'], where: facetWhere, _count: { _all: true }, orderBy: { _count: { code: 'desc' } }, take: 50 }),
    prisma.importSourceRow.groupBy({ by: ['sheetId', 'status'], where: { batchId }, _count: { _all: true } }),
  ]);
  const rowStatusCounts: Record<string, number> = {};
  const rowStatusBySheet: Record<string, Record<string, number>> = {};
  for (const r of rowStatus) {
    rowStatusCounts[r.status] = (rowStatusCounts[r.status] ?? 0) + r._count._all;
    (rowStatusBySheet[r.sheetId] ??= {})[r.status] = r._count._all;
  }
  return {
    issues: rows.map((i) => ({
      id: i.id.toString(),
      sheetId: i.sheetId,
      sheetName: i.sheet.sheetName,
      rowNumber: i.rowNumber,
      severity: i.severity,
      code: i.code,
      field: i.field,
      sourceColumn: i.sourceColumn,
      value: i.value,
      message: i.message,
    })),
    total,
    page,
    pageSize,
    bySeverity: Object.fromEntries(bySeverity.map((g) => [g.severity, g._count._all])),
    byCode: byCode.map((g) => ({ code: g.code, count: g._count._all })),
    rowStatusCounts,
    rowStatusBySheet,
  };
}

/** Status of one Import Center job (validate/dry-run/execute/rollback) that belongs to this batch. */
export async function getBatchJob(batchId: string, jobId: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const job = await prisma.backgroundJob.findUnique({ where: { id: jobId } });
  const payloadBatch = job && job.payload && typeof job.payload === 'object' ? (job.payload as { batchId?: string }).batchId : undefined;
  if (!job || !job.type.startsWith('IMPORT_') || payloadBatch !== batchId) throw issue('NOT_FOUND', 'Import job not found for this batch.');
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    lastError: job.lastError,
    progressJson: job.progressJson,
    createdAt: job.createdAt,
  };
}
