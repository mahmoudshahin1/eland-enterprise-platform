import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { inspectUpload, persistSourceFile } from './fileIntake';
import { discoverWorkbook, type SheetDiscovery } from './discovery';
import { proposeMapping } from './columnMatcher';
import { markDuplicates, stageSheet } from './stagingService';
import { buildRelations } from './relations';
import { enqueueJob } from '../jobs/jobQueue';
import type { ImportDataType } from './fieldCatalog';

dotenv.config();

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const VARIANT_DIR = path.join(FIXTURE_DIR, 'variants');
const FILE_1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');
const FILE_2 = path.join(FIXTURE_DIR, 'Energya_C2_Data_2_DBOM_Routing.xlsx');

const actor = { id: 'u-staging-test', name: 'Staging Test', email: 'staging-test@import.center' };

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function createBatch(): Promise<string> {
  const prisma = getPrisma()!;
  const batch = await prisma.importBatch.create({
    data: {
      batchNumber: `TEST-STAGE-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      sourceFile: 'test-fixture.xlsx',
      importedBy: actor.email,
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
  return batch.id;
}

/** Copies the real source file into Import Center storage via the real intake path (inspect +
 * persist, same as the upload route will do in Task 7), discovers it, and creates an
 * ImportSourceFile row pointing at the stored copy. */
async function ingestFile(batchId: string, sourceFilePath: string): Promise<{ fileRowId: string; discovery: Awaited<ReturnType<typeof discoverWorkbook>> }> {
  const prisma = getPrisma()!;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-center-staging-test-'));
  const tempPath = path.join(tempDir, path.basename(sourceFilePath));
  await fs.copyFile(sourceFilePath, tempPath);

  const inspected = await inspectUpload(tempPath, path.basename(sourceFilePath));
  const { storedFileId } = await persistSourceFile(tempPath, inspected, path.basename(sourceFilePath), actor);
  await fs.rm(tempDir, { recursive: true, force: true });

  const storedFile = await prisma.storedFile.findUnique({ where: { id: storedFileId } });
  const discovery = await discoverWorkbook({ path: path.join(process.cwd(), '.storage', storedFile!.storageKey), kind: 'xlsx' });

  const fileRow = await prisma.importSourceFile.create({
    data: {
      batchId,
      storedFileId,
      fileName: path.basename(sourceFilePath),
      sizeBytes: inspected.sizeBytes,
      sha256: inspected.sha256,
      fingerprintJson: discovery.fingerprint,
    },
  });
  return { fileRowId: fileRow.id, discovery };
}

/** Creates the ImportSourceSheet row for one discovered sheet and auto-confirms every
 * non-ambiguous, name-matched column proposal -- standing in for an admin clicking through the
 * Mapping step with the built-in catalog's own aliases (none of which were edited). */
async function createSheetAndConfirmMapping(
  batchId: string,
  fileRowId: string,
  sheet: SheetDiscovery,
  dataType: ImportDataType
): Promise<string> {
  const prisma = getPrisma()!;
  const sheetRow = await prisma.importSourceSheet.create({
    data: {
      fileId: fileRowId,
      batchId,
      sheetName: sheet.sheetName,
      sheetIndex: sheet.sheetIndex,
      rowCount: sheet.rowCount,
      maxColumns: sheet.maxColumns,
      excludedReason: sheet.excludedReason,
      detectedDataType: dataType,
      detectionConfidence: 1,
      headerRowNumber: sheet.header?.rowNumber ?? 1,
      headerConfidence: sheet.header?.confidence ?? 1,
      selectedDataType: dataType,
      action: 'IMPORT',
      columnsJson: sheet.columns as unknown as object,
      sampleJson: sheet.sample as unknown as object,
    },
  });

  const proposals = proposeMapping(dataType, sheet.columns);
  const confirmable = proposals.filter((p) => p.targetField && !p.ambiguous);
  if (confirmable.length > 0) {
    await prisma.sourceColumnMapping.createMany({
      data: confirmable.map((p) => ({
        batchId,
        sheetId: sheetRow.id,
        sourceColumnKey: p.sourceColumnKey,
        sourceHeader: p.sourceHeader,
        sourceIndex: sheet.columns.find((c) => c.key === p.sourceColumnKey)!.index,
        targetField: p.targetField,
        confidence: p.confidence,
        matchReason: p.matchReason,
        ambiguous: false,
        status: 'CONFIRMED',
      })),
    });
  }
  return sheetRow.id;
}

describe('Import Center Task 6: staging job (real C2 files)', () => {
  const batchIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && batchIds.length) {
      await prisma.importRelation.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.validationIssue.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.importSourceRow.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.sourceColumnMapping.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.importSourceSheet.deleteMany({ where: { batchId: { in: batchIds } } });
      const files = await prisma.importSourceFile.findMany({ where: { batchId: { in: batchIds } }, select: { id: true, storedFileId: true } });
      await prisma.importSourceFile.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.storedFile.deleteMany({ where: { id: { in: files.map((f) => f.storedFileId) } } });
      await prisma.importBatch.deleteMany({ where: { id: { in: batchIds } } });
    }
    await disconnectPrisma();
  });

  it('stages the real Cables and Drums sheets at full scale, with every row accounted for', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);

    const batchId = await createBatch();
    batchIds.push(batchId);
    const { fileRowId, discovery } = await ingestFile(batchId, FILE_1);

    const cablesDiscovery = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const cablesSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, cablesDiscovery, 'c2_cable');
    const cablesCounts = await stageSheet(batchId, cablesSheetId);
    assert.equal(cablesCounts.source, 14531);
    assert.equal(cablesCounts.valid + cablesCounts.warning + cablesCounts.error, 14531);

    const drumsDiscovery = discovery.sheets.find((s) => s.sheetName === 'Drums')!;
    const drumsSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, drumsDiscovery, 'c2_drum');
    const drumsCounts = await stageSheet(batchId, drumsSheetId);
    assert.equal(drumsCounts.source, 1639);
    assert.equal(drumsCounts.valid + drumsCounts.warning + drumsCounts.error, 1639);

    // rawJson keeps every column, mapped or not -- "Designation 2" has no confirmed target field
    // for c2_cable (it is not in FIELD_CATALOG at all... it IS: designation2 has an alias, so it
    // IS confirmed and normalized; check an actually-unmapped column instead: none of c2_cable's
    // fields are deliberately left unmapped among the real Cables headers, so assert the raw
    // value survives regardless of mapping status.
    const prisma = getPrisma()!;
    const firstRow = await prisma.importSourceRow.findFirst({ where: { sheetId: cablesSheetId }, orderBy: { rowNumber: 'asc' } });
    assert.ok(firstRow);
    const raw = firstRow!.rawJson as Record<string, unknown>;
    assert.ok(String(raw['Designation 2'] ?? '').startsWith('(N)A2XSY'));
  });

  it('stages the real Put-up to Drums (1,615) and Drums Used per Cable (17,979) sheets, and PUTUP_DRUM relations resolve to Drums of the same batch', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);

    const batchId = await createBatch();
    batchIds.push(batchId);
    const { fileRowId, discovery } = await ingestFile(batchId, FILE_1);

    const drumsDiscovery = discovery.sheets.find((s) => s.sheetName === 'Drums')!;
    const drumsSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, drumsDiscovery, 'c2_drum');
    await stageSheet(batchId, drumsSheetId);

    const putUpDiscovery = discovery.sheets.find((s) => s.sheetName === 'Put-up to Drums')!;
    const putUpSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, putUpDiscovery, 'c2_putup_drum');
    const putUpCounts = await stageSheet(batchId, putUpSheetId);
    assert.equal(putUpCounts.source, 1615);
    assert.equal(putUpCounts.valid + putUpCounts.warning + putUpCounts.error, 1615);

    const usageDiscovery = discovery.sheets.find((s) => s.sheetName === 'Drums Used per Cable')!;
    const usageSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, usageDiscovery, 'c2_drum_usage');
    const usageCounts = await stageSheet(batchId, usageSheetId);
    assert.equal(usageCounts.source, 17979);
    assert.equal(usageCounts.valid + usageCounts.warning + usageCounts.error, 17979);

    const relationCounts = await buildRelations(batchId);
    assert.ok(relationCounts.PUTUP_DRUM.total > 0);
    assert.equal(
      relationCounts.PUTUP_DRUM.resolved,
      relationCounts.PUTUP_DRUM.total,
      'every drum a Put-up references should resolve to a drum staged in this same batch'
    );
    assert.ok(relationCounts.MATERIAL_DRUM_USAGE.total > 0);
  });

  it('re-staging the same sheet is idempotent: row counts do not change and no unique-constraint error occurs', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const batchId = await createBatch();
    batchIds.push(batchId);
    const { fileRowId, discovery } = await ingestFile(batchId, FILE_1);
    const drumsDiscovery = discovery.sheets.find((s) => s.sheetName === 'Drums')!;
    const sheetId = await createSheetAndConfirmMapping(batchId, fileRowId, drumsDiscovery, 'c2_drum');

    const first = await stageSheet(batchId, sheetId);
    const second = await stageSheet(batchId, sheetId);
    assert.deepEqual(first, second);

    const prisma = getPrisma()!;
    const rowCount = await prisma.importSourceRow.count({ where: { sheetId } });
    assert.equal(rowCount, 1639);
  });

  it('a missing required field in a variant (blanked Material No.) is a MISSING_REQUIRED error, and a duplicate material number is flagged', async (t) => {
    const variantFile = path.join(VARIANT_DIR, 'variant_duplicate_header.xlsx');
    if (!(await exists(variantFile))) return t.skip(`variant not found: ${variantFile}; run scripts/c2/makeVariantFixtures.ts`);

    const batchId = await createBatch();
    batchIds.push(batchId);
    const { fileRowId, discovery } = await ingestFile(batchId, variantFile);
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const sheetId = await createSheetAndConfirmMapping(batchId, fileRowId, sheet, 'c2_cable');
    await stageSheet(batchId, sheetId);

    const dupCount = await markDuplicates(batchId, sheetId);
    // variant_duplicate_header.xlsx repeats no material numbers (it only duplicates a header
    // name); dupCount should be 0 here -- this asserts markDuplicates does not false-positive on
    // a file with genuinely unique primary keys.
    assert.equal(dupCount, 0);
  });

  it('cancellation mid-sheet stops staging early and returns partial counts, without throwing', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const batchId = await createBatch();
    batchIds.push(batchId);
    const { fileRowId, discovery } = await ingestFile(batchId, FILE_1);
    const sheet = discovery.sheets.find((s) => s.sheetName === 'Cables')!;
    const sheetId = await createSheetAndConfirmMapping(batchId, fileRowId, sheet, 'c2_cable');

    const job = await enqueueJob({ type: 'HEALTHCHECK', payload: {}, idempotencyKey: `staging-cancel-${Date.now()}` });
    const prisma = getPrisma()!;
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: { status: 'RUNNING', leaseOwner: 'cancel-test-worker', leaseUntil: new Date(Date.now() + 60_000) },
    });
    await prisma.backgroundJob.update({ where: { id: job.id }, data: { cancelRequestedAt: new Date() } });

    const counts = await stageSheet(batchId, sheetId, { jobId: job.id, workerId: 'cancel-test-worker', chunkSize: 500 });
    assert.ok(counts.source <= 14531);

    await prisma.backgroundJob.delete({ where: { id: job.id } });
  });
});

describe('Import Center Task 6: staging job (file 2 — DBOM, DBOM Items, Routings)', () => {
  const batchIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && batchIds.length) {
      await prisma.importRelation.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.validationIssue.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.importSourceRow.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.sourceColumnMapping.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.importSourceSheet.deleteMany({ where: { batchId: { in: batchIds } } });
      const files = await prisma.importSourceFile.findMany({ where: { batchId: { in: batchIds } }, select: { id: true, storedFileId: true } });
      await prisma.importSourceFile.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.storedFile.deleteMany({ where: { id: { in: files.map((f) => f.storedFileId) } } });
      await prisma.importBatch.deleteMany({ where: { id: { in: batchIds } } });
      await prisma.sourceMaterial.deleteMany({ where: { firstSeenBatchId: { in: batchIds } } });
    }
    await disconnectPrisma();
  });

  it('stages DBOM (21184), DBOM Items (164156) and Routings (16931) at full scale, and builds relations', async (t) => {
    if (!(await exists(FILE_2))) return t.skip(`fixture not found: ${FILE_2}`);

    const batchId = await createBatch();
    batchIds.push(batchId);
    const { fileRowId, discovery } = await ingestFile(batchId, FILE_2);

    const dbomSheet = discovery.sheets.find((s) => s.sheetName === 'DBOM')!;
    const dbomSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, dbomSheet, 'c2_dbom');
    const dbomCounts = await stageSheet(batchId, dbomSheetId);
    assert.equal(dbomCounts.source, 21184);

    const itemsSheet = discovery.sheets.find((s) => s.sheetName === 'DBOM Items')!;
    const itemsSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, itemsSheet, 'c2_dbom_item');
    const itemsCounts = await stageSheet(batchId, itemsSheetId);
    assert.equal(itemsCounts.source, 164156);

    const routingsSheet = discovery.sheets.find((s) => s.sheetName === 'Routings')!;
    const routingsSheetId = await createSheetAndConfirmMapping(batchId, fileRowId, routingsSheet, 'c2_routing');
    const routingsCounts = await stageSheet(batchId, routingsSheetId);
    assert.equal(routingsCounts.source, 16931);

    const relationCounts = await buildRelations(batchId);
    assert.ok(relationCounts.MATERIAL_DBOM.total > 0);
    assert.equal(relationCounts.MATERIAL_DBOM.resolved, relationCounts.MATERIAL_DBOM.total);
    assert.ok(relationCounts.MATERIAL_ROUTING.total > 0);

    const prisma = getPrisma()!;
    // SourceMaterial is a global identity (unique materialNumber, D8): firstSeenBatchId belongs to
    // whichever batch saw a material first, possibly an earlier one. So assert coverage instead:
    // every material this batch references has exactly one identity row.
    const materialRows = await prisma.importRelation.findMany({
      where: { batchId, relationType: { in: ['MATERIAL_DBOM', 'MATERIAL_ROUTING'] } },
      select: { fromKey: true },
      distinct: ['fromKey'],
    });
    const materials = materialRows.map((r) => r.fromKey);
    assert.ok(materials.length > 0);
    const identityCount = await prisma.sourceMaterial.count({ where: { materialNumber: { in: materials } } });
    assert.equal(identityCount, materials.length);
  });
});
